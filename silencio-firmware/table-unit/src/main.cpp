#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <espnow.h>
extern "C" {
#include <user_interface.h>   // wifi_set_channel, for following the coordinator
}
#include <EEPROM.h>
#include <ESP8266WebServer.h>   // phone setup page (cased units have no USB)
#include <DNSServer.h>
#include <WiFiUdp.h>     // coordinator heartbeats and LED verdicts over the zone Wi-Fi
#include <algorithm>

// Wi-Fi credentials, backend address, API key and node identity.
// Copy secrets.example.h to secrets.h and fill it in; secrets.h is gitignored.
#include "secrets.h"

// The coordinator's own Wi-Fi network. Joined in preference to any other: this
// node only hears the coordinator while joined to a network on its channel, and
// the coordinator's own network is always on it (see the coordinator's
// ZONE_AP_SSID). Must match the coordinator's name and password.
#ifndef ZONE_AP_SSID
#define ZONE_AP_SSID "Silencio-Zone"
#endif
#ifndef ZONE_AP_PASSWORD
#define ZONE_AP_PASSWORD "silencio-zone"   // 8+ characters; override in both secrets.h
#endif

// Whether this node should use Wi-Fi at all. Runtime, not compile-time:
// credentials can arrive over serial long after the build.
static bool networkEnabled();
static void connectBestKnown();
static void runSetupMode();

// Battery voltage, only in builds with -D BATTERY_ADS1115 (drafted 11 Dec 2026,
// before the cells arrived; untested on hardware).
//
// The ESP8266 has exactly one ADC and the microphone uses it (A0), so the
// battery is read through an ADS1115 on I2C: SDA = D6, SCL = D7 (D1, D2 and D5
// drive the LEDs), ADDR to G (address 0x48). The 18650 (up to 4.2 V) reaches
// the ADS1115's AIN0 through two 100 kOhm resistors, which halve it: the input
// must stay below the ADS1115's own 3.3 V supply. Without the module the
// server still measures run time from when the unit starts and stops
// reporting.

// The ESP8266 ADC is 10-bit: analogRead() returns 0..1023, never more.
static const int ADC_MAX = 1023;

// Target rate. analogRead() on the ESP8266 is not free — roughly 50-100us per
// call, and slower while the Wi-Fi stack is busy — so the real rate can fall
// short of this. readBurst() measures what it actually achieved and reports it
// on the serial console and via the `rate` command. That matters: zcr is
// crossings per sample, so the backend's 0.15 threshold only means what we
// think it means if the true rate is close to this one.
static const uint32_t SAMPLE_HZ = 4000;
static const uint32_t BURST_MS = 50;
static const uint16_t BURST_SAMPLES = (uint16_t)((SAMPLE_HZ * BURST_MS) / 1000);

// ---- Envelope: how the server tells talking from a dropped book ----
//
// Speech is syllables, and syllables arrive 3-8 times a second. So we record
// how loud each 20ms slice was, for a full second, and send that shape. The
// server looks for movement in the 3-8 Hz band; a conversation has it, a single
// impulse does not.
//
// 50 slices x 20ms = 1s, which gives the server 1 Hz frequency resolution --
// enough to resolve the syllable band properly. As uint16 that is 100 bytes,
// well inside ESP-NOW's 250-byte limit for when the coordinator tier lands.
static const uint16_t ENVELOPE_SLOTS = 50;
static const uint16_t ENVELOPE_SLOT_MS = 20;
static const uint16_t ENVELOPE_SLOT_SAMPLES = (uint16_t)((SAMPLE_HZ * ENVELOPE_SLOT_MS) / 1000);
static const uint32_t LOOP_PERIOD_MS = 200;
// The backend confirms a violation from the time span between qualifying
// readings, so the send rate sets how fast red can come on. Every 1s (was 2s,
// changed 4 Dec 2026): the 1.5s minimum activity duration then resolves in 3
// readings over 2s instead of 2 readings over 2-4s, and a reading the
// classifier scores as non-speech costs 1s of delay instead of 2s. The 1s
// envelope capture now fills most of each cycle, so it keeps the LEDs driven
// itself (see captureEnvelope).
static const uint32_t POST_INTERVAL_MS = 1000;
static const float DB_MIN = 30.0f;
static const float DB_MAX = 110.0f;

struct Calib {
  uint32_t magic;
  float offset;
  float gain;
};

// Per-burst acoustic shape. Speech swings around its own mean far more than a
// fan or an air-con hum does, so the backend uses these to tell "someone is
// talking" from "the room is just noisy".
struct BurstStats {
  float p2p;
  float mean;
  float zcr;
  float envelopeCv;
  float actualHz;   // what the sampling loop really managed
  int   lo;         // raw min/max, for spotting a clipped or mis-biased input
  int   hi;
};

static const uint32_t CALIB_MAGIC = 0x534C4E31u;

// ---- Where the server lives ----
//
// The server's address used to be compiled in. Its DHCP lease moved three
// times during development — once onto a different subnet entirely — and every
// move silently bricked every device until someone reflashed them. So the
// address is now resolved at runtime and the last working one is remembered.
//
// Order of preference, first that works wins:
//   1. mDNS lookup of SERVER_HOST (".local" resolved on the fly)
//   2. the last address that successfully accepted a reading, from EEPROM
//   3. API_HOST from secrets.h, as a compile-time backstop
//
// Stored after Calib with its own magic, so growing this never disturbs a
// calibration that someone spent an afternoon getting right.
struct HostCfg {
  uint32_t magic;
  uint32_t ip;        // last-known-good server address, 0 when unknown
};
static const uint32_t HOST_MAGIC = 0x534C4832u;
static const int HOST_EEPROM_ADDR = sizeof(Calib);

// Wi-Fi credentials, stored the same way and for the same reason: a node taped
// under a library table should not need a laptop and a reflash just because the
// network changed. Appended after HostCfg with its own magic, so an existing
// calibration and pinned host survive this struct appearing.
//
// 32 and 64 are the SSID and passphrase limits in 802.11; the extra byte is the
// terminator.
struct WifiCfg {
  uint32_t magic;
  char ssid[33];
  char pass[65];
};
static const uint32_t WIFI_MAGIC = 0x534C5749u;
static const int WIFI_EEPROM_ADDR = sizeof(Calib) + sizeof(HostCfg);

// Several networks, not one. The node joins the strongest known network in
// range, so moving the kit between home and the library hotspot needs no
// serial command. WifiCfg above held the single network older firmware knew;
// it stays in place only so that network can be folded into this list once.
static const uint8_t MAX_SAVED = 4;
struct WifiList {
  uint32_t magic;
  struct { char ssid[33]; char pass[65]; } net[MAX_SAVED];   // newest first
};
static const uint32_t WIFI_LIST_MAGIC = 0x534C574Cu;
static const int WIFI_LIST_EEPROM_ADDR = WIFI_EEPROM_ADDR + sizeof(WifiCfg);
// Quick power-cycle counter, for opening the phone setup page on a cased unit
// that has no button and no USB: switch it off and on three times, each within
// BOOT_WINDOW_MS of the last start. Kept in EEPROM because RTC memory does not
// survive a power switch.
struct BootCount {
  uint32_t magic;
  uint8_t count;
};
static const uint32_t BOOT_COUNT_MAGIC = 0x534C4243u;   // "SLBC"
static const int BOOT_COUNT_EEPROM_ADDR = WIFI_LIST_EEPROM_ADDR + sizeof(WifiList);
static const int EEPROM_SIZE = BOOT_COUNT_EEPROM_ADDR + sizeof(BootCount);

struct KnownNet { const char* ssid; const char* pass; };
#ifndef WIFI_NETWORKS
#define WIFI_NETWORKS { { WIFI_SSID, WIFI_PASSWORD } }
#endif
static const KnownNet BUILTIN_NETS[] = WIFI_NETWORKS;
static const uint8_t BUILTIN_COUNT = sizeof(BUILTIN_NETS) / sizeof(BUILTIN_NETS[0]);

static HostCfg hostCfg;
static WifiCfg wifiCfg;
static WifiList wifiList;
static IPAddress serverIp;          // resolved address in use right now
static bool serverIpKnown = false;
static uint32_t lastResolveAt = 0;
static uint32_t resolveFailures = 0;
static const uint32_t RESOLVE_RETRY_MS = 20000;

// Address handed to us by the coordinator's heartbeat. Written from the
// ESP-NOW callback, consumed in loop() — hence volatile, and hence the flag
// rather than doing the EEPROM write in the callback.
static volatile uint32_t announcedServerIp = 0;
static volatile bool announcedServerIsNew = false;

static Calib calib;
static uint16_t burst[BURST_SAMPLES];
static uint16_t envelope[ENVELOPE_SLOTS];
// `hptest` (11 Dec 2026): the same envelope with low frequencies removed, for
// comparison only - never sent. In the library's open areas the aircon keeps
// the room at 65-71 dB (phone), above normal talk, and most of that noise is
// expected below speech (~300 Hz up). One-pole high-pass at ~300 and ~800 Hz.
static uint16_t envelopeHp3[ENVELOPE_SLOTS];
static uint16_t envelopeHp8[ENVELOPE_SLOTS];
static bool hpTest = false;
static String cmdLine;

// ---- ESP-NOW uplink to the zone coordinator ----
//
// Wire format shared with zone-coordinator/src/main.cpp. Packed so both sides
// agree on layout regardless of compiler padding. If you change this struct,
// change it there too — a mismatch is silently dropped as a wrong-length packet.
typedef struct __attribute__((packed)) {
  char     node_id[16];
  char     table_name[8];
  uint16_t raw_adc;
  uint16_t envelope[ENVELOPE_SLOTS];
  uint16_t battery_mv;   // 0 = not measured; sent only by BATTERY_ADS1115 builds
} NoisePacket;

// Without a battery reading the old 126-byte packet is sent, so this firmware
// keeps working with a coordinator that predates the battery field (which
// rejects any other size). The coordinator accepts both.
#ifdef BATTERY_ADS1115
static const uint8_t NOISE_PACKET_LEN = sizeof(NoisePacket);
#else
static const uint8_t NOISE_PACKET_LEN = sizeof(NoisePacket) - sizeof(uint16_t);
#endif

// Heartbeat broadcast by the coordinator, mirrored from
// zone-coordinator/src/main.cpp.
typedef struct __attribute__((packed)) {
  uint32_t magic;
  char     coordinator_id[16];
  uint32_t server_ip;      // where the coordinator found the backend; 0 = unknown
} CoordHeartbeat;

static const uint32_t HEARTBEAT_MAGIC = 0x534C434FUL;  // "SLCO"

// ---- Table indicator ----
//
// The light shows what the SERVER decided, not what this sensor measured. That
// distinction matters: a sound-triggered lamp flashes at a dropped book, while
// this only lights once the backend has confirmed sustained conversational
// noise. The sensor measures; the server judges; the table is told.
//
// Uses the NodeMCU's built-in LED on GPIO2, so no extra hardware is needed. It
// is active LOW. Swap in an external RGB LED later by changing setLed().
typedef struct __attribute__((packed)) {
  uint32_t magic;
  char     node_id[16];
  uint8_t  led_state;
} LedCommand;

static const uint32_t LED_MAGIC = 0x534C4544UL;  // "SLED"
static const uint8_t LED_PIN = LED_BUILTIN;      // GPIO2 on the ESP-12E

// The table indicator proper: a 5 mm red LED through 150 ohms to GND, which a
// person in the room can actually see. The onboard LED above is a pinhead on
// the module itself and stays as a bench diagnostic.
//
// D1 rather than GPIO2 because GPIO2 must be HIGH while the ESP8266 boots —
// hang a load on it and a table unit can fail to start. D1 (GPIO5) has no boot
// role at all.
//
// Driven ACTIVE HIGH, unlike the onboard LED: the external one is wired from
// the pin through its resistor to ground, so the pin sources the current.
// At 3.3 V into a red LED (~2.0 V forward) that is about 9 mA, inside what a
// single ESP8266 pin can supply without a transistor.
static const uint8_t EXT_LED_PIN = D1;           // GPIO5 — red

// The table indicator is now one RGB LED, so the state is shown as colour:
// green quiet, yellow (red + green) warning, red violation, blue snoozed.
// D2 (GPIO4) and D5 (GPIO14) have no boot role, like D1.
static const uint8_t RGB_GREEN_PIN = D2;         // GPIO4
static const uint8_t RGB_BLUE_PIN = D5;          // GPIO14

// Common-cathode RGB LEDs share a leg to GND and light on HIGH; common-anode
// ones share a leg to 3V and light on LOW. Which one a given part is cannot be
// told by looking at it — if the colours come out inverted, flip this.
// RED_LED_BAR=1: three plain red LEDs on D1, D2 and D5 (each with its own
// resistor to its pin, short leg to GND) instead of one RGB LED. Three because
// one 5 mm LED is hard to see across a lit room, and one pin per LED because a
// single ESP8266 pin should not source three LEDs' current (~27 mA). The table
// then only ever shows red, all three together: dark when quiet, all three on
// when the server confirms conversation, all three flickering when escalated.
// Set per board in platformio.ini.
#ifndef RED_LED_BAR
#define RED_LED_BAR 0
#endif

#ifndef RGB_COMMON_ANODE
#define RGB_COMMON_ANODE 0
#endif

enum LedState : uint8_t {
  LED_NORMAL = 0,
  LED_WARNING = 1,
  LED_VIOLATION = 2,
  LED_ESCALATION = 3,
  LED_SNOOZED = 4,
};

static volatile uint8_t ledState = LED_NORMAL;
static volatile uint32_t lastLedCommandAt = 0;

// Instant local feedback. The server's verdict takes a round trip (2-4 s) plus
// its conversation confirmation, so on its own the light lagged the room. The
// node now turns the LED yellow itself, within one 200 ms burst, the moment
// its own microphone is loud — while red still waits for the server to confirm
// an actual conversation, so a cough cannot turn the table red.
//
// The trigger follows the room, using the server's own rule for its live room
// limit (noisePipeline loadRoomFloor / resolveThreshold): the 10th percentile
// of the last 10 minutes, plus 5 dB, clamped to [37, 49] dBA. A fixed trigger
// kept the LED yellow all morning in a busy room, where the floor rose from 37
// to 43 dBA, and a light that is always on stops meaning anything.
//
// Worked in raw peak-to-peak, not dB: the node's local dB offset differs from
// the server's calibration (gain 403, offset 50.3), but p2p is the same number
// on both sides and the conversion is monotonic, so percentiles carry over.
//   37 dBA -> p2p 87      49 dBA -> p2p 347      +5 dB -> x1.778
// The hold stops it strobing in the gaps between syllables.
static const float P2P_AT_37_DBA = 87.0f;
static const float P2P_AT_49_DBA = 347.0f;
static const float ROOM_MARGIN_FACTOR = 1.778f;     // +5 dB
static const uint16_t ROOM_SAMPLES = 600;           // 10 min at one per second
static const uint16_t ROOM_MIN_SAMPLES = 60;        // server's minimum, too
static const uint32_t ROOM_RECALC_MS = 15000;       // server's cache period
static uint16_t roomP2p[ROOM_SAMPLES];
static uint16_t roomCount = 0, roomNext = 0;
static float localLoudP2p = P2P_AT_37_DBA;
static float roomFloorP2p = 0;                      // 0 = still learning
static const uint32_t LOCAL_LOUD_HOLD_MS = 1500;
static uint32_t lastLocalLoudAt = 0;
static uint32_t ledCommandsReceived = 0;

// If the uplink dies mid-violation the light would otherwise stay lit forever,
// showing a stale judgement no one is still making. Go dark instead: an unlit
// table honestly means "no current verdict".
static const uint32_t LED_STALE_MS = 30000;

static const char* ledStateName(uint8_t s) {
  switch (s) {
    case LED_WARNING: return "warning";
    case LED_VIOLATION: return "violation";
    case LED_ESCALATION: return "escalation";
    case LED_SNOOZED: return "snoozed";
    default: return "normal";
  }
}

// One RGB LED, five meanings — encoded as colour, with pattern kept only where
// it adds something: green quiet, yellow warning, red violation, red flicker
// escalation, blue heartbeat snoozed.
//
// "Too loud" is STEADY, not blinking. A blinking light exists to grab
// attention, which is the wrong register for a silent study room: the people it
// is aimed at are already sitting right beside it. Steady red reads calmly and
// unambiguously as "you are too loud". Blinking is kept for escalation alone,
// so the one state that really does need attention - loud AND unhandled - now
// stands apart from the ordinary one rather than being a faster copy of it.
static bool startupShowActive();
static void driveLed() {
  if (startupShowActive()) return;   // the start-up light owns the LEDs for a moment
  const uint32_t now = millis();
  uint8_t state = ledState;
  if (state != LED_NORMAL && lastLedCommandAt &&
      (now - lastLedCommandAt) > LED_STALE_MS) {
    state = LED_NORMAL;
  }
  // Green only once the server has actually judged this table and that
  // judgement is fresh. Before the first command, or after the uplink goes
  // quiet, the LED stays dark rather than claiming "quiet" on no evidence.
  const bool haveVerdict = lastLedCommandAt &&
                           (now - lastLedCommandAt) <= LED_STALE_MS;
  // Locally loud right now overrides only "quiet": red, flicker and snoozed
  // are the server's verdicts and always win.
  const bool locallyLoud = lastLocalLoudAt &&
                           (now - lastLocalLoudAt) < LOCAL_LOUD_HOLD_MS;
  if (state == LED_NORMAL && locallyLoud) state = LED_WARNING;
  bool r = false, g = false, b = false;
#if RED_LED_BAR
  bool redAll = false;
  switch (state) {
    // No early hint: the three LEDs always move together, and only on the
    // server's confirmation. One LED lit alone read as "something is wrong
    // with the unit" rather than "getting loud" (team decision, 4 Dec 2026).
    case LED_VIOLATION:  redAll = true; break;                // all three: talking
    case LED_ESCALATION: redAll = (now % 200) < 100; break;   // all three flicker
    default: break;                                           // quiet / snoozed: dark
  }
  if (redAll) { r = true; g = true; b = true; }
  (void)haveVerdict;
#else
  switch (state) {
    case LED_WARNING:    r = true; g = true; break;         // steady yellow
    case LED_VIOLATION:  r = true; break;                   // steady red
    case LED_ESCALATION: r = (now % 200) < 100; break;      // urgent red flicker
    case LED_SNOOZED:    b = (now % 4000) < 150; break;     // blue heartbeat
    default:             g = haveVerdict; break;            // green when quiet
  }
#endif
  const uint8_t ON = RGB_COMMON_ANODE ? LOW : HIGH;
  const uint8_t OFF = RGB_COMMON_ANODE ? HIGH : LOW;
  digitalWrite(EXT_LED_PIN, r ? ON : OFF);
  digitalWrite(RGB_GREEN_PIN, g ? ON : OFF);
  digitalWrite(RGB_BLUE_PIN, b ? ON : OFF);
  // The onboard LED stays a bench diagnostic for "too loud" (red states).
  digitalWrite(LED_PIN, r ? LOW : HIGH);        // onboard: active LOW
}

// Readings go out by BROADCAST, not unicast.
//
// Unicast from an ESP8266 to an ESP32 is never acknowledged — the frames are
// simply not received (measured: 23 sent, 0 delivered), while the identical
// payload broadcast arrives every time. It is a known interop quirk between the
// two SDKs. Broadcast is a fine fit here anyway: a node has exactly one
// coordinator, and the coordinator filters on node_id.
//
// The cost is losing delivery confirmation, which is what the coordinator's
// heartbeat replaces: hear it recently, the uplink works; go quiet, fall back
// to posting directly.
static uint8_t broadcastMac[6] = { 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF };
static uint8_t coordinatorMac[6] = COORDINATOR_MAC;
static bool espnowReady = false;
static uint8_t espnowChannel = 0;
static uint32_t espnowSent = 0;
static volatile uint32_t lastHeartbeatAt = 0;
static volatile uint32_t heartbeatsHeard = 0;

// No heartbeat for this long means the coordinator has gone quiet.
//
// Generous on purpose. Heartbeats are unacknowledged broadcasts on the same
// lossy link as the readings — measured here, only about one in five arrived —
// so a short timeout does not detect a dead coordinator, it detects a dropped
// packet. At 12 s this node decided the coordinator had died several times a
// minute while it was working perfectly, fell back to posting directly, and the
// coordinator forwarded the broadcast as well: the same measurement stored
// twice, seconds apart.
//
// The cost of waiting longer is a slower switch to the direct path when the
// coordinator really does die. Storing false duplicates is worse: violation
// confirmation counts consecutive readings over the threshold, so duplicates
// shorten the time to an alert that never actually happened.
static const uint32_t HEARTBEAT_TIMEOUT_MS = 40000;

// How many copies of each reading to broadcast, and the pause between them.
// See sendViaEspNow for why: unacknowledged broadcasts were arriving about one
// time in nine. The coordinator discards identical repeats, so the only cost is
// airtime.
static const uint8_t  ESPNOW_REPEATS = 3;
static const uint16_t ESPNOW_REPEAT_GAP_MS = 25;

// (A fixed-cycle keepalive used to live here. It posted the same reading the
// node had just broadcast, storing every fifteenth measurement twice. The node
// now falls back to a direct post only when the coordinator has actually gone
// quiet, which is what coordinatorAlive() below reports.)

// ---- Following the coordinator's channel ----
//
// ESP-NOW only works when this node and the coordinator are on the same radio
// channel. The node used to get that channel by joining the same Wi-Fi as the
// coordinator, which works on a phone hotspot (one access point, one channel)
// but not on campus Wi-Fi: T.I.P.ian Student has many access points on
// channels 1, 6, 11 and more, and on 4 Dec 2026 T-01 joined one on channel 1
// while the coordinator joined one on channel 6, so nothing got through.
//
// So the node still joins Wi-Fi first (on a hotspot that is instant and keeps
// the direct-post fallback), but if it hears no coordinator for a while it
// drops Wi-Fi and searches the channels itself, listening for the
// coordinator's heartbeat (sent twice every 3 s) or its LED broadcasts. Common
// campus channels first. Once found it stays there; if the coordinator goes
// quiet again (it may have roamed to another access point) it searches again.
enum ChanMode : uint8_t { CHAN_WIFI, CHAN_HUNTING, CHAN_LOCKED };
static ChanMode chanMode = CHAN_WIFI;
static const uint8_t HUNT_ORDER[] = { 1, 6, 11, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13 };
static const uint8_t HUNT_STEPS = sizeof(HUNT_ORDER) / sizeof(HUNT_ORDER[0]);
// Long enough for one heartbeat interval plus slack: heartbeats are lossy
// broadcasts (often only one in five arrives), so a channel can need more than
// one sweep. A full sweep is under a minute.
static const uint32_t HUNT_DWELL_MS = 4000;
// How long Wi-Fi gets to deliver a coordinator before we go looking ourselves.
static const uint32_t HUNT_START_AFTER_MS = 20000;
// After this many sweeps with nothing heard, go back to Wi-Fi for a minute:
// there may simply be no coordinator (bench use), and Wi-Fi keeps the direct
// post working.
static const uint8_t HUNT_MAX_SWEEPS = 3;
static const uint32_t HUNT_RETRY_AFTER_MS = 60000;
static uint8_t huntIdx = 0, huntSweeps = 0;
static uint32_t huntStepAt = 0, espnowReadyAt = 0, huntGaveUpAt = 0;
static uint8_t manualChannel = 0;   // set by `channel <n>`; not saved across reboots

static bool coordinatorAlive() {
  return heartbeatsHeard > 0 && (millis() - lastHeartbeatAt) < HEARTBEAT_TIMEOUT_MS;
}

static uint8_t ledStateFromName(const String& name) {
  if (name == "warning") return LED_WARNING;
  if (name == "violation") return LED_VIOLATION;
  if (name == "escalation") return LED_ESCALATION;
  if (name == "snoozed") return LED_SNOOZED;
  return LED_NORMAL;
}

// Reads led_state out of a direct-POST reply. Hand-parsed for the same reason
// the coordinator does it: one known field in a response we control.
static void applyLedFromJson(const String& reply) {
  int at = reply.indexOf("\"led_state\":\"");
  if (at < 0) return;
  at += 13;
  int end = reply.indexOf('"', at);
  if (end < 0) return;
  ledState = ledStateFromName(reply.substring(at, end));
  lastLedCommandAt = millis();
}

// Two kinds of packet arrive on the same broadcast address, so dispatch on the
// magic word rather than on length alone — the structs are near enough in size
// that length is not a safe discriminator.
static void onEspNowRecv(uint8_t* mac, uint8_t* data, uint8_t len) {
  (void)mac;
  if (len < (uint8_t)sizeof(uint32_t)) return;

  uint32_t magic;
  memcpy(&magic, data, sizeof(magic));

  if (magic == HEARTBEAT_MAGIC && len == (uint8_t)sizeof(CoordHeartbeat)) {
    lastHeartbeatAt = millis();
    heartbeatsHeard++;
    CoordHeartbeat hb;
    memcpy(&hb, data, sizeof(hb));
    // The coordinator can resolve the server by name; this node cannot. Take
    // its answer. Flagged rather than acted on here — this runs in an ESP-NOW
    // callback, and writing EEPROM from an interrupt context is asking for a
    // crash.
    if (hb.server_ip && hb.server_ip != announcedServerIp) {
      announcedServerIp = hb.server_ip;
      announcedServerIsNew = true;
    }
    return;
  }

  if (magic == LED_MAGIC && len == (uint8_t)sizeof(LedCommand)) {
    // Any table's LED command comes from the coordinator, so it proves the
    // coordinator is on this channel just as a heartbeat does.
    lastHeartbeatAt = millis();
    heartbeatsHeard++;
    LedCommand cmd;
    memcpy(&cmd, data, sizeof(cmd));
    cmd.node_id[sizeof(cmd.node_id) - 1] = '\0';
    // The zone broadcasts every table's state; ignore the other tables'.
    if (strcmp(cmd.node_id, NODE_ID) != 0) return;
    if (cmd.led_state > LED_SNOOZED) return;
    ledState = cmd.led_state;
    lastLedCommandAt = millis();
    ledCommandsReceived++;
  }
}

// The coordinator also sends its heartbeats and LED verdicts as UDP to this
// node's address on its zone network, same bytes as the ESP-NOW frames, in
// reply to each reading (see listenForCoordinator). Wi-Fi frames to a joined
// station are acknowledged and retried. Both feed onEspNowRecv.
#ifndef ZONE_UDP_PORT
#define ZONE_UDP_PORT 4211
#endif
static WiFiUDP zoneUdp;
static bool zoneUdpOpen = false;
static uint32_t zoneUdpPackets = 0;

// Called between envelope slices too, so a verdict lands within ~20 ms.
static void pollZoneUdp() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (!zoneUdpOpen) zoneUdpOpen = zoneUdp.begin(ZONE_UDP_PORT);
  if (!zoneUdpOpen) return;
  uint8_t buf[64];
  for (uint8_t i = 0; i < 8; i++) {
    int size = zoneUdp.parsePacket();
    if (size <= 0) return;
    int len = zoneUdp.read(buf, sizeof(buf));
    if (size > (int)sizeof(buf) || len <= 0) continue;
    zoneUdpPackets++;
    onEspNowRecv(nullptr, buf, (uint8_t)len);
  }
}

// Listens, with the microphone idle, for the coordinator's answer to the
// reading just sent. The ESP8266 hears almost nothing while A0 is sampled at
// 4 kHz - the ADC and the radio share circuitry - and the 1 s envelope capture
// fills nearly the whole cycle. Measured 10 Dec 2026 on T-01: 3 of a few
// hundred ESP-NOW frames a minute, and UDP to its own address 6 of ~60,
// while the coordinator heard every reading T-01 sent. The coordinator now
// replies to each reading at once, so its answer lands in this window.
static const uint32_t LISTEN_AFTER_SEND_MS = 100;

static void listenForCoordinator() {
  if (WiFi.status() != WL_CONNECTED) return;
  uint32_t before = ledCommandsReceived;
  uint32_t started = millis();
  while (millis() - started < LISTEN_AFTER_SEND_MS) {
    pollZoneUdp();
    if (ledCommandsReceived != before) return;   // our verdict is in
    delay(5);
  }
}

static void espnowSetup() {
  if (esp_now_init() != 0) {
    Serial.println(F("ESP-NOW: init failed — using Wi-Fi only."));
    return;
  }
  // Self COMBO, peer SLAVE.
  //
  // An earlier attempt set BOTH to COMBO and the coordinator stopped receiving
  // anything; because two things changed at once it was never clear which was
  // at fault. Isolated: the peer role is what matters, so the node can be COMBO
  // (needed to receive LED state back) as long as the peer stays SLAVE.
  esp_now_set_self_role(ESP_NOW_ROLE_COMBO);
  esp_now_register_recv_cb(onEspNowRecv);

  // Explicit channel, not 0. On the ESP32 SDK a peer channel of 0 means
  // "current channel"; the ESP8266 SDK takes it literally.
  uint8_t channel = (uint8_t)WiFi.channel();
  if (esp_now_add_peer(broadcastMac, ESP_NOW_ROLE_SLAVE, channel, NULL, 0) != 0) {
    Serial.println(F("ESP-NOW: add_peer failed - using Wi-Fi only."));
    return;
  }

  espnowReady = true;
  espnowChannel = channel;
  espnowReadyAt = millis();
  Serial.printf("ESP-NOW ready (broadcast) on channel %u\n", (unsigned)channel);
}

// Moves the radio and the broadcast peer to one channel. Only meaningful while
// not associated: an associated station is held on its access point's channel.
static void tuneTo(uint8_t ch) {
  wifi_set_channel(ch);
  if (espnowReady) esp_now_set_peer_channel(broadcastMac, ch);
  espnowChannel = ch;
}

// Off Wi-Fi this node goes on broadcasting but hears nothing back: on 9 Dec
// 2026, T-01 and the coordinator both on channel 1, the coordinator kept
// hearing T-01 while T-01's verdicts froze from the moment it left Wi-Fi (last
// heartbeat 73 s old). Restarting ESP-NOW after leaving did not help. This is
// HANDOFF bug 7; until it is solved, a table must be joined to a network on the
// coordinator's channel to receive its LED verdicts.
static void leaveWifi() {
  WiFi.setAutoReconnect(false);
  WiFi.disconnect();
}

static void startHunt(const char* why) {
  Serial.printf("coordinator not heard (%s) - searching channels\n", why);
  leaveWifi();
  chanMode = CHAN_HUNTING;
  huntIdx = 0;
  huntSweeps = 0;
  tuneTo(HUNT_ORDER[0]);
  huntStepAt = millis();
}

// Called every loop pass; cheap unless it is time to change channel.
static void followCoordinator() {
  if (!espnowReady || manualChannel) return;
  uint32_t now = millis();
  switch (chanMode) {
    case CHAN_WIFI:
      if (coordinatorAlive()) return;
      // Joined to Wi-Fi means already on the access point's channel, which is
      // the coordinator's when both use the same network. A quiet coordinator
      // is then down or rebooting, not on another channel - and leaving Wi-Fi
      // to search made it worse: reflashing the coordinator (a minute offline)
      // sent T-01 searching, it could not hear the coordinator while searching,
      // and readings arrived in bursts with 10-30 s gaps (4 Dec 2026). Stay,
      // and let the direct-post fallback carry readings meanwhile.
      if (WiFi.status() == WL_CONNECTED) return;
      // Not joined: no longer searching channels. Off Wi-Fi this node hears
      // nothing from the coordinator on any channel (9 Dec 2026), so a search
      // could never succeed - and on 10 Dec it started 6 s into a join to the
      // coordinator's own network, dropped that join, and left T-01 deaf.
      // maintainWifi rejoins every 15 s instead, the zone network first.
      // (`channel <n>` still fixes a channel by hand.)
      (void)now;
      return;
    case CHAN_HUNTING:
      if (heartbeatsHeard && (int32_t)(lastHeartbeatAt - huntStepAt) >= 0) {
        chanMode = CHAN_LOCKED;
        Serial.printf("found the coordinator on channel %u - staying here\n", (unsigned)espnowChannel);
        return;
      }
      if (now - huntStepAt < HUNT_DWELL_MS) return;
      if (++huntIdx >= HUNT_STEPS) {
        huntIdx = 0;
        if (++huntSweeps >= HUNT_MAX_SWEEPS) {
          // Restart rather than rejoin in place: after the channel hopping,
          // rejoining failed every 15 s while a fresh boot joins at once.
          Serial.println(F("no coordinator on any channel - restarting to rejoin Wi-Fi"));
          delay(100);
          ESP.restart();
          return;
        }
      }
      tuneTo(HUNT_ORDER[huntIdx]);
      huntStepAt = now;
      return;
    case CHAN_LOCKED:
      if (!coordinatorAlive()) startHunt("went quiet");
      return;
  }
}

// Keeps Wi-Fi up without anyone at the serial port, and ESP-NOW on the same
// channel as the access point - which is the coordinator's channel too.
//
// Used to call WiFi.reconnect() every two seconds, which only ever retries the
// network the node already had: carried to a different one, it retried forever.
// On another network and not hearing the coordinator for this long, look for
// the coordinator's own network and move to it. On 10 Dec 2026 T-01 started
// before the coordinator, joined campus Wi-Fi (channel 11, coordinator on 1)
// and, being joined, never looked again: deaf until reset by hand. A joined
// node does not search channels (see followCoordinator), so this is its only
// way back. The scan blocks ~2 s, hence not more than once a minute, and only
// while the coordinator is not heard anyway.
static const uint32_t ZONE_LOOK_AFTER_MS = 60000;
static const uint32_t ZONE_LOOK_EVERY_MS = 60000;

static void maintainWifi() {
  static bool wasConnected = false;
  static uint32_t downSince = 0;
  static uint32_t lastScan = 0;
  static uint32_t joinedAt = 0;
  static uint32_t lastZoneLook = 0;
  uint32_t now = millis();

  if (WiFi.status() == WL_CONNECTED) {
    if (wasConnected && WiFi.SSID() != ZONE_AP_SSID && !coordinatorAlive() &&
        now - joinedAt >= ZONE_LOOK_AFTER_MS && now - lastZoneLook >= ZONE_LOOK_EVERY_MS) {
      lastZoneLook = now;
      // Up to two scans, as in connectBestKnown: on 10 Dec 2026 the zone
      // network at -23 dBm was missing from single scans here, twice in a row,
      // while the `scan` command saw it each time.
      bool zoneSeen = false;
      int n = 0;
      for (uint8_t attempt = 0; attempt < 2 && !zoneSeen; attempt++) {
        n = WiFi.scanNetworks();
        for (int i = 0; i < n && !zoneSeen; i++) zoneSeen = WiFi.SSID(i) == ZONE_AP_SSID;
        WiFi.scanDelete();
      }
      if (!zoneSeen)
        Serial.printf("coordinator not heard on \"%s\", and \"%s\" not in range (%d networks)\n",
                      WiFi.SSID().c_str(), ZONE_AP_SSID, n);
      if (zoneSeen) {
        Serial.printf("coordinator not heard on \"%s\" - moving to \"%s\"\n",
                      WiFi.SSID().c_str(), ZONE_AP_SSID);
        wasConnected = false;
        downSince = now;
        lastScan = now;
        connectBestKnown();   // prefers the zone network when it is in range
        return;
      }
    }
    if (!wasConnected) {
      wasConnected = true;
      joinedAt = now;
      Serial.printf("Wi-Fi joined \"%s\", IP=%s channel=%d\n",
                    WiFi.SSID().c_str(), WiFi.localIP().toString().c_str(), WiFi.channel());
      // A new network may mean a new server address.
      serverIpKnown = false;
    }
    // The ESP8266 SDK takes a peer's channel literally, so a broadcast peer
    // registered on the old network's channel would go on transmitting there.
    uint8_t ch = (uint8_t)WiFi.channel();
    if (espnowReady && ch && ch != espnowChannel) {
      esp_now_set_peer_channel(broadcastMac, ch);
      espnowChannel = ch;
      Serial.printf("ESP-NOW moved to channel %u\n", (unsigned)ch);
    }
    return;
  }

  if (wasConnected) {
    // Just dropped: let the SDK's auto-reconnect try the same network first,
    // which is faster than a scan when the access point comes straight back.
    wasConnected = false;
    downSince = now;
    Serial.println(F("Wi-Fi down, reconnecting..."));
    return;
  }
  if (now - downSince < 15000 || (lastScan && now - lastScan < 15000)) return;
  lastScan = now;
  connectBestKnown();
}

// Broadcasts one reading. There is no acknowledgement, so success here only
// means the frame was queued; whether the coordinator is actually listening is
// answered by its heartbeat.
// Last battery reading in millivolts, 0 when not measured.
static uint16_t batteryMv = 0;

#ifdef BATTERY_ADS1115
#include <Wire.h>
static const uint8_t ADS_ADDR = 0x48;
static const uint8_t ADS_SDA = 12;   // D6
static const uint8_t ADS_SCL = 13;   // D7
static const float BATTERY_DIVIDER = 2.0f;   // two equal resistors
static const uint32_t BATTERY_EVERY_MS = 30000;
static bool adsReady = false;

static bool adsWrite(uint8_t reg, uint16_t v) {
  Wire.beginTransmission(ADS_ADDR);
  Wire.write(reg);
  Wire.write((uint8_t)(v >> 8));
  Wire.write((uint8_t)v);
  return Wire.endTransmission() == 0;
}

static bool adsRead(uint8_t reg, int16_t& v) {
  Wire.beginTransmission(ADS_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission() != 0) return false;
  if (Wire.requestFrom(ADS_ADDR, (uint8_t)2) != 2) return false;
  v = (int16_t)((Wire.read() << 8) | Wire.read());
  return true;
}

// One single-shot conversion of AIN0 against GND, +/-4.096 V range, 128 SPS.
// Returns the voltage at the pin in millivolts, or -1.
static int32_t adsMillivolts() {
  const uint16_t cfg = 0x8000      // start a conversion
                     | (0x4 << 12) // AIN0 vs GND
                     | (0x1 << 9)  // +/-4.096 V: 0.125 mV per count
                     | (0x1 << 8)  // single-shot
                     | (0x4 << 5)  // 128 samples/s, ~8 ms
                     | 0x3;        // comparator off
  if (!adsWrite(0x01, cfg)) return -1;
  delay(10);
  int16_t raw;
  if (!adsRead(0x00, raw)) return -1;
  return raw < 0 ? 0 : (int32_t)raw / 8;
}

// Median of five, so a Wi-Fi burst dipping the supply mid-read is ignored.
static void readBattery() {
  static uint32_t lastAt = 0;
  if (lastAt && millis() - lastAt < BATTERY_EVERY_MS) return;
  lastAt = millis();
  if (!adsReady) {
    Wire.begin(ADS_SDA, ADS_SCL);
    Wire.beginTransmission(ADS_ADDR);
    adsReady = Wire.endTransmission() == 0;
    if (!adsReady) {
      Serial.println(F("battery: no ADS1115 at 0x48 (check SDA=D6, SCL=D7, ADDR=G)"));
      return;
    }
  }
  int32_t v[5];
  for (uint8_t i = 0; i < 5; i++) {
    v[i] = adsMillivolts();
    if (v[i] < 0) { adsReady = false; batteryMv = 0; return; }
  }
  std::sort(v, v + 5);
  int32_t mv = (int32_t)(v[2] * BATTERY_DIVIDER);
  // Outside what an 18650 can show means a wiring fault, not a battery level.
  batteryMv = (mv >= 2500 && mv <= 4500) ? (uint16_t)mv : 0;
}
#else
static void readBattery() {}
#endif

static bool sendViaEspNow(const BurstStats& stats) {
  if (!espnowReady) return false;

  NoisePacket pkt;
  memset(&pkt, 0, sizeof(pkt));
  strncpy(pkt.node_id, NODE_ID, sizeof(pkt.node_id) - 1);
  strncpy(pkt.table_name, TABLE_NAME, sizeof(pkt.table_name) - 1);
  pkt.raw_adc = (uint16_t)(stats.p2p < 0 ? 0 : stats.p2p);
  memcpy(pkt.envelope, envelope, sizeof(pkt.envelope));
  pkt.battery_mv = batteryMv;

  // Send the same reading a few times, spaced out.
  //
  // ESP-NOW broadcasts are not acknowledged and there is no retry: a frame that
  // collides with the coordinator's own Wi-Fi traffic is simply gone, and the
  // sender never learns. Measured on this pair, the coordinator heard about one
  // frame in nine — the link looked fine from here (97 sent, no errors) while
  // most readings never arrived. Repeating costs nothing on an unacknowledged
  // broadcast, and the coordinator discards byte-identical repeats, so this
  // raises delivery without storing a measurement twice.
  //
  // Deliberately not a tight loop: back-to-back frames tend to be lost to the
  // same interference that took the first.
  bool anySent = false;
  for (uint8_t attempt = 0; attempt < ESPNOW_REPEATS; attempt++) {
    if (attempt) delay(ESPNOW_REPEAT_GAP_MS);
    if (esp_now_send(broadcastMac, (uint8_t*)&pkt, NOISE_PACKET_LEN) == 0) anySent = true;
  }
  if (!anySent) return false;
  espnowSent++;
  return true;
}

// Records one second of loudness: for each 20ms slice, the peak-to-peak swing.
// Peak-to-peak rather than RMS because it is one subtraction, and the server
// only cares about the SHAPE of the rise and fall, not its absolute units.
static void captureEnvelope() {
  // High-pass state, carried across slots. y = a*(y + x - x_prev), a = RC/(RC+dt),
  // dt = 250 us: a = 0.68 at 300 Hz, 0.44 at 800 Hz (x256 fixed point).
  int prev = -1;
  int32_t y3 = 0, y8 = 0;
  for (uint16_t slot = 0; slot < ENVELOPE_SLOTS; slot++) {
    int lo = ADC_MAX;
    int hi = 0;
    int32_t lo3 = 100000, hi3 = -100000, lo8 = 100000, hi8 = -100000;
    uint32_t next = micros();
    for (uint16_t i = 0; i < ENVELOPE_SLOT_SAMPLES; i++) {
      while ((int32_t)(micros() - next) < 0) {
      }
      next += 1000000UL / SAMPLE_HZ;
      int v = analogRead(A0);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      if (hpTest) {
        if (prev < 0) prev = v;
        y3 = ((y3 + ((int32_t)(v - prev) << 4)) * 174) >> 8;   // x16 for resolution
        y8 = ((y8 + ((int32_t)(v - prev) << 4)) * 113) >> 8;
        prev = v;
        if (y3 < lo3) lo3 = y3;
        if (y3 > hi3) hi3 = y3;
        if (y8 < lo8) lo8 = y8;
        if (y8 > hi8) hi8 = y8;
      }
    }
    envelope[slot] = (uint16_t)(hi - lo);
    if (hpTest) {
      envelopeHp3[slot] = (uint16_t)((hi3 - lo3) >> 4);
      envelopeHp8[slot] = (uint16_t)((hi8 - lo8) >> 4);
    }
    // One second of tight ADC reads would otherwise starve the Wi-Fi stack.
    yield();
    pollZoneUdp();
    // With a capture every second, the loop spends most of its time in here;
    // without this the escalation flicker would freeze for a second at a time.
    driveLed();
  }
}

// One line per reading in `hptest`: mean and modulation (std/mean) of each
// envelope, so quiet and talk can be compared per version offline.
static String envelopeJson();
static void printHpTest() {
  const uint16_t* envs[3] = { envelope, envelopeHp3, envelopeHp8 };
  float m[3], cv[3];
  for (uint8_t k = 0; k < 3; k++) {
    float sum = 0, sq = 0;
    for (uint16_t i = 0; i < ENVELOPE_SLOTS; i++) { sum += envs[k][i]; sq += (float)envs[k][i] * envs[k][i]; }
    m[k] = sum / ENVELOPE_SLOTS;
    float var = sq / ENVELOPE_SLOTS - m[k] * m[k];
    cv[k] = m[k] > 0 ? sqrtf(var > 0 ? var : 0) / m[k] : 0;
  }
  Serial.printf("HP bb=%.1f/%.2f h3=%.1f/%.2f h8=%.1f/%.2f\n", m[0], cv[0], m[1], cv[1], m[2], cv[2]);
  // The envelope as sent, so stretches of a recording can be labelled afterwards
  // and stored as training samples (the server keeps only features per reading).
  Serial.print(F("ENV "));
  Serial.println(envelopeJson());
}

static String envelopeJson() {
  String out = "[";
  for (uint16_t i = 0; i < ENVELOPE_SLOTS; i++) {
    if (i) out += ',';
    out += envelope[i];
  }
  out += ']';
  return out;
}

static void saveCalib() {
  EEPROM.put(0, calib);
  EEPROM.commit();
}

static void loadCalib() {
  EEPROM.get(0, calib);
  if (calib.magic != CALIB_MAGIC) {
    calib.magic = CALIB_MAGIC;
    calib.offset = 40.0f;
    calib.gain = 1.0f;
    saveCalib();
  }
}

static void saveHostCfg() {
  EEPROM.put(HOST_EEPROM_ADDR, hostCfg);
  EEPROM.commit();
}

static void loadHostCfg() {
  EEPROM.get(HOST_EEPROM_ADDR, hostCfg);
  if (hostCfg.magic != HOST_MAGIC) {
    hostCfg.magic = HOST_MAGIC;
    hostCfg.ip = 0;
    saveHostCfg();
  }
}

static void saveWifiList() {
  EEPROM.put(WIFI_LIST_EEPROM_ADDR, wifiList);
  EEPROM.commit();
}

// Newest first. Re-adding a known SSID updates its password and moves it to
// the front; a fifth network pushes out the oldest.
static void addSaved(const char* ssid, const char* pass) {
  WifiList next;
  memset(&next, 0, sizeof(next));
  next.magic = WIFI_LIST_MAGIC;
  strncpy(next.net[0].ssid, ssid, sizeof(next.net[0].ssid) - 1);
  strncpy(next.net[0].pass, pass, sizeof(next.net[0].pass) - 1);
  uint8_t n = 1;
  for (uint8_t i = 0; i < MAX_SAVED && n < MAX_SAVED; i++) {
    if (!wifiList.net[i].ssid[0] || strcmp(wifiList.net[i].ssid, ssid) == 0) continue;
    next.net[n++] = wifiList.net[i];
  }
  wifiList = next;
  saveWifiList();
}

static bool forgetSaved(const char* ssid) {
  WifiList next;
  memset(&next, 0, sizeof(next));
  next.magic = WIFI_LIST_MAGIC;
  uint8_t n = 0;
  bool found = false;
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    if (!wifiList.net[i].ssid[0]) continue;
    if (strcmp(wifiList.net[i].ssid, ssid) == 0) { found = true; continue; }
    next.net[n++] = wifiList.net[i];
  }
  wifiList = next;
  saveWifiList();
  return found;
}

static void loadWifiCfg() {
  EEPROM.get(WIFI_LIST_EEPROM_ADDR, wifiList);
  if (wifiList.magic != WIFI_LIST_MAGIC) {
    memset(&wifiList, 0, sizeof(wifiList));
    wifiList.magic = WIFI_LIST_MAGIC;
    saveWifiList();
  }
  // A stored string that lost its terminator would run off the end of the
  // struct and into whatever follows it.
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    wifiList.net[i].ssid[sizeof(wifiList.net[i].ssid) - 1] = '\0';
    wifiList.net[i].pass[sizeof(wifiList.net[i].pass) - 1] = '\0';
  }

  // The single network older firmware stored: fold it into the list once, then
  // blank it so it is not re-added after someone forgets it.
  EEPROM.get(WIFI_EEPROM_ADDR, wifiCfg);
  if (wifiCfg.magic == WIFI_MAGIC && wifiCfg.ssid[0]) {
    wifiCfg.ssid[sizeof(wifiCfg.ssid) - 1] = '\0';
    wifiCfg.pass[sizeof(wifiCfg.pass) - 1] = '\0';
    addSaved(wifiCfg.ssid, wifiCfg.pass);
    wifiCfg.ssid[0] = '\0';
    wifiCfg.pass[0] = '\0';
    EEPROM.put(WIFI_EEPROM_ADDR, wifiCfg);
    EEPROM.commit();
  }
}

static bool knownPassword(const char* ssid, const char*& pass) {
  if (strcmp(ssid, ZONE_AP_SSID) == 0) {
    pass = ZONE_AP_PASSWORD;
    return true;
  }
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    if (wifiList.net[i].ssid[0] && strcmp(wifiList.net[i].ssid, ssid) == 0) {
      pass = wifiList.net[i].pass;
      return true;
    }
  }
  for (uint8_t i = 0; i < BUILTIN_COUNT; i++) {
    if (BUILTIN_NETS[i].ssid[0] && strcmp(BUILTIN_NETS[i].ssid, ssid) == 0) {
      pass = BUILTIN_NETS[i].pass;
      return true;
    }
  }
  return false;
}

// A node with no network at all is a bench unit: it samples and prints, and
// broadcasts to a coordinator if one is on its channel.
static bool networkEnabled() {
  if (wifiList.net[0].ssid[0]) return true;
  for (uint8_t i = 0; i < BUILTIN_COUNT; i++) {
    if (BUILTIN_NETS[i].ssid[0]) return true;
  }
  return false;
}

// An open network takes no passphrase. Handing the SDK an empty string instead
// of nullptr can start a WPA handshake that never completes, which matters here
// because the association is what sets the ESP-NOW channel.
static void joinNetwork(const char* ssid, const char* pass,
                        int32_t channel = 0, const uint8_t* bssid = nullptr) {
  WiFi.begin(ssid, pass[0] ? pass : nullptr, channel, bssid);
  // Wait here, with the microphone idle, until the join completes. The mic is
  // read ~4000 times a second, and that keeps the ESP8266's radio from
  // finishing a join: on 10 Dec 2026 T-01 joined in 3 s at boot (before
  // sampling starts) but failed every join while running, 12 tries in a row at
  // -24 dBm. The same SDK limit is widely reported for tight analogRead()
  // loops. Costs up to 10 s of readings, and only when the network changes.
  uint32_t started = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - started < 10000) delay(100);
}

// Scans, then joins the strongest network it knows. Blocks for the scan, about
// two seconds, which only happens at boot and while Wi-Fi is down.
//
// If no known network is visible it still tries one, rotating through the list
// on each attempt: a hidden network never shows in a scan, and a phone hotspot
// can drop out of one scan and be back for the next.
static void connectBestKnown() {
  WiFi.disconnect();
  int n = 0;
  int best = -1;
  int32_t bestRssi = -1000;
  const char* bestPass = "";
  // Twice if need be: a phone hotspot, sitting right next to this node at
  // -38 dBm, was missing from the first scan after boot and present in the
  // next one.
  for (uint8_t attempt = 0; attempt < 2 && best < 0; attempt++) {
    if (attempt) WiFi.scanDelete();
    n = WiFi.scanNetworks();
    for (int i = 0; i < n; i++) {
      const char* pass;
      if (!knownPassword(WiFi.SSID(i).c_str(), pass)) continue;
      // The coordinator's own network wins over any stronger one: a phone
      // hotspot or campus Wi-Fi may be on another channel than the coordinator.
      bool zone = WiFi.SSID(i) == ZONE_AP_SSID;
      bool bestIsZone = best >= 0 && WiFi.SSID(best) == ZONE_AP_SSID;
      if (bestIsZone && !zone) continue;
      if ((zone && !bestIsZone) || WiFi.RSSI(i) > bestRssi) {
        best = i;
        bestRssi = WiFi.RSSI(i);
        bestPass = pass;
      }
    }
  }

  if (best >= 0) {
    String ssid = WiFi.SSID(best);
    int32_t channel = WiFi.channel(best);
    WiFi.scanDelete();
    Serial.printf("joining \"%s\" (%d dBm, channel %d)\n", ssid.c_str(), (int)bestRssi, (int)channel);
    // Channel but NOT the BSSID from the scan — a phone hotspot changes its
    // BSSID, and a join pinned to the old one never associates. See the same
    // note in the coordinator.
    joinNetwork(ssid.c_str(), bestPass, channel);
    return;
  }
  WiFi.scanDelete();

  static uint8_t blind = 0;
  uint8_t total = MAX_SAVED + BUILTIN_COUNT;
  for (uint8_t tries = 0; tries < total; tries++) {
    uint8_t i = blind++ % total;
    const char* ssid = i < MAX_SAVED ? wifiList.net[i].ssid : BUILTIN_NETS[i - MAX_SAVED].ssid;
    const char* pass = i < MAX_SAVED ? wifiList.net[i].pass : BUILTIN_NETS[i - MAX_SAVED].pass;
    if (!ssid[0]) continue;
    Serial.printf("no known network in range (%d seen); trying \"%s\" anyway\n", n, ssid);
    joinNetwork(ssid, pass);
    return;
  }
}

static void printKnownNetworks() {
  Serial.println(F("known networks (the coordinator's is joined first, else the strongest):"));
  Serial.printf("  %-32s the coordinator's own (always preferred)\n", ZONE_AP_SSID);
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    if (wifiList.net[i].ssid[0]) Serial.printf("  %-32s saved on this device\n", wifiList.net[i].ssid);
  }
  for (uint8_t i = 0; i < BUILTIN_COUNT; i++) {
    if (BUILTIN_NETS[i].ssid[0]) Serial.printf("  %-32s built in\n", BUILTIN_NETS[i].ssid);
  }
}

// A remembered address is only worth trying on the network it came from.
static bool onOurSubnet(uint32_t raw) {
  if (!raw) return false;
  uint32_t mask = (uint32_t)WiFi.subnetMask();
  uint32_t me = (uint32_t)WiFi.localIP();
  return mask && (raw & mask) == (me & mask);
}

// Accepts:  wifi MySSID | wifi MySSID secret | wifi "Some SSID" [secret]
// Quoting is not decoration here: network names contain spaces.
static bool parseCredentials(const String& arg, String& ssid, String& pass) {
  int i = 0;
  auto token = [&](String& out) -> bool {
    while (i < (int)arg.length() && arg[i] == ' ') i++;
    if (i >= (int)arg.length()) return false;
    if (arg[i] == '"') {
      int end = arg.indexOf('"', ++i);
      if (end < 0) return false;
      out = arg.substring(i, end);
      i = end + 1;
    } else {
      int end = arg.indexOf(' ', i);
      if (end < 0) end = arg.length();
      out = arg.substring(i, end);
      i = end;
    }
    return true;
  };
  if (!token(ssid) || !ssid.length()) return false;
  pass = "";
  token(pass);
  return true;
}

// Remember an address only once it has actually carried a reading. Caching a
// merely-resolved address would happily persist a stale one.
static void rememberWorkingHost(const IPAddress& ip) {
  uint32_t raw = (uint32_t)ip;
  if (raw && hostCfg.ip != raw) {
    hostCfg.ip = raw;
    saveHostCfg();
    Serial.printf("server address remembered: %s\n", ip.toString().c_str());
  }
}

// Find the server. Cheap when it succeeds, and rate-limited when it does not,
// so a missing server cannot stall the sampling loop on every cycle.
static bool resolveServer(bool force = false) {
  if (serverIpKnown && !force) return true;
  if (WiFi.status() != WL_CONNECTED) return false;
  if (!force && lastResolveAt && (millis() - lastResolveAt) < RESOLVE_RETRY_MS) {
    return serverIpKnown;
  }
  lastResolveAt = millis();

  // 1. Whatever the coordinator most recently told us. It can resolve the name
  //    over mDNS; this chip cannot, so its answer is the freshest we can get.
  if (announcedServerIp) {
    serverIp = IPAddress(announcedServerIp);
    serverIpKnown = true;
    resolveFailures = 0;
    Serial.printf("server from coordinator: %s\n", serverIp.toString().c_str());
    return true;
  }

  // 2. The last address that actually accepted a reading, across reboots -
  //    provided it belongs to the network we are on now.
  if (onOurSubnet(hostCfg.ip)) {
    serverIp = IPAddress(hostCfg.ip);
    serverIpKnown = true;
    Serial.printf("no coordinator yet; using remembered %s\n", serverIp.toString().c_str());
    return true;
  }

  // 3. Compile-time backstop, likewise only on its own network.
  IPAddress fallback;
  if (fallback.fromString(API_HOST) && onOurSubnet((uint32_t)fallback)) {
    serverIp = fallback;
    serverIpKnown = true;
    Serial.printf("no coordinator yet; using built-in %s\n", serverIp.toString().c_str());
    return true;
  }

  resolveFailures++;
  Serial.println(F("Server not known yet - waiting for the coordinator to announce it."));
  return false;
}

// Called when a post fails: the cached address may simply be stale now.
static void invalidateServer() {
  serverIpKnown = false;
}

static String serverBase() {
  return String("http://") + serverIp.toString() + ":" + String(API_PORT);
}

static BurstStats readBurst() {
  BurstStats stats = { 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, ADC_MAX, 0 };

  int32_t lo = ADC_MAX;
  int32_t hi = 0;
  int32_t sum = 0;
  uint32_t started = micros();
  uint32_t next = started;
  for (uint16_t i = 0; i < BURST_SAMPLES; i++) {
    // If analogRead overruns the sample period this wait falls through and the
    // loop free-runs — which is why the achieved rate is measured, not assumed.
    while ((int32_t)(micros() - next) < 0) {
    }
    next += 1000000UL / SAMPLE_HZ;
    // Sampling a burst blocks for about a second. Without this the indicator
    // would freeze mid-blink every cycle, which reads as a fault rather than a
    // pattern. Once every 64 samples is far below the sample period's cost.
    if ((i & 0x3F) == 0) driveLed();
    int v = analogRead(A0);
    burst[i] = (uint16_t)v;
    sum += v;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  uint32_t elapsed = micros() - started;

  stats.actualHz = elapsed ? (1000000.0f * (float)BURST_SAMPLES / (float)elapsed) : 0.0f;
  stats.lo = (int)lo;
  stats.hi = (int)hi;
  stats.mean = (float)sum / (float)BURST_SAMPLES;
  stats.p2p = (float)(hi - lo);

  // Zero-crossing rate around the burst mean.
  uint16_t crossings = 0;
  for (uint16_t i = 1; i < BURST_SAMPLES; i++) {
    bool beforeBelow = (float)burst[i - 1] < stats.mean;
    bool afterBelow = (float)burst[i] < stats.mean;
    if (beforeBelow != afterBelow) crossings++;
  }
  stats.zcr = (BURST_SAMPLES > 1)
    ? (float)crossings / (float)(BURST_SAMPLES - 1)
    : 0.0f;

  // Coefficient of variation of the amplitude envelope.
  float envelopeSum = 0.0f;
  for (uint16_t i = 0; i < BURST_SAMPLES; i++) {
    envelopeSum += fabsf((float)burst[i] - stats.mean);
  }
  float envelopeMean = envelopeSum / (float)BURST_SAMPLES;

  if (envelopeMean > 0.0f) {
    float varianceSum = 0.0f;
    for (uint16_t i = 0; i < BURST_SAMPLES; i++) {
      float d = fabsf((float)burst[i] - stats.mean) - envelopeMean;
      varianceSum += d * d;
    }
    stats.envelopeCv = sqrtf(varianceSum / (float)BURST_SAMPLES) / envelopeMean;
  }

  return stats;
}

static float toDb(float p2p) {
  if (p2p < 1.0f) p2p = 1.0f;
  if (calib.gain <= 0.0f) calib.gain = 1.0f;
  float db = calib.offset + 20.0f * log10f(p2p / calib.gain);
  if (db < DB_MIN) db = DB_MIN;
  if (db > DB_MAX) db = DB_MAX;
  return db;
}

static void postReading(const BurstStats& stats) {
  if (!networkEnabled() || WiFi.status() != WL_CONNECTED) return;
  if (!resolveServer()) return;

  WiFiClient client;
  HTTPClient http;
  String url = serverBase() + "/api/noise/readings";
  if (!http.begin(client, url)) {
    Serial.println(F("HTTP begin failed"));
    return;
  }
  // Default is 5s. We post every 2s, so an unreachable server would otherwise
  // stall the sampling loop for longer than the interval between posts.
  http.setTimeout(1500);
  http.addHeader(F("Content-Type"), F("application/json"));
  if (sizeof(INGEST_API_KEY) > 1) {
    http.addHeader(F("x-api-key"), INGEST_API_KEY);
  }

  // zcr / envelope_cv are still sent as a fallback: if the envelope is ever
  // unusable the server drops back to the older heuristic rather than to a bare
  // loudness threshold.
  String body = String("{\"node_id\":\"") + NODE_ID +
                "\",\"building_id\":\"" + BUILDING_ID +
                "\",\"table_name\":\"" + TABLE_NAME +
                "\",\"raw_adc\":" + String(stats.p2p, 1) +
                ",\"zcr\":" + String(stats.zcr, 4) +
                ",\"envelope_cv\":" + String(stats.envelopeCv, 4) +
                ",\"envelope\":" + envelopeJson() +
                (batteryMv ? String(",\"battery_mv\":") + batteryMv : String()) + "}";
  int code = http.POST(body);
  String reply = (code == 200) ? http.getString() : String();
  http.end();

  if (code > 0) {
    Serial.printf("POST -> %d\n", code);
    if (code == 200) rememberWorkingHost(serverIp);
    // On this path the node hears the verdict directly, so the indicator keeps
    // working even with the coordinator down.
    applyLedFromJson(reply);
  } else {
    Serial.printf("POST error: %s\n", HTTPClient::errorToString(code).c_str());
    // Most likely the server moved. Force a fresh lookup rather than retrying
    // the same dead address forever.
    invalidateServer();
  }
}

// Sends a labelled recording for threshold fitting. The person holding the node
// says what the sound was; the server scores it with the live classifier and
// records both, so accuracy becomes measurable instead of assumed.
static void postLabelled(const char* label) {
  if (!networkEnabled() || WiFi.status() != WL_CONNECTED) {
    Serial.println(F("No Wi-Fi — sample not sent."));
    return;
  }
  if (!resolveServer()) {
    Serial.println(F("Server not found — sample not sent."));
    return;
  }

  WiFiClient client;
  HTTPClient http;
  String url = serverBase() + "/api/training-samples";
  if (!http.begin(client, url)) {
    Serial.println(F("HTTP begin failed"));
    return;
  }
  http.setTimeout(3000);
  http.addHeader(F("Content-Type"), F("application/json"));
  if (sizeof(INGEST_API_KEY) > 1) {
    http.addHeader(F("x-api-key"), INGEST_API_KEY);
  }

  String body = String("{\"node_id\":\"") + NODE_ID +
                "\",\"label\":\"" + label +
                "\",\"envelope\":" + envelopeJson() + "}";
  int code = http.POST(body);
  String reply = code > 0 ? http.getString() : String();
  http.end();

  if (code == 200) {
    Serial.print(F("saved: "));
    Serial.println(reply);
  } else {
    Serial.printf("save failed (%d) %s\n", code, reply.c_str());
  }
}

static void applyCommand(String line) {
  line.trim();
  if (!line.length()) return;
  String lower = line;
  lower.toLowerCase();

  if (lower == F("help")) {
    Serial.println(F("commands: check | speech | label <class> | rate | show"));
    Serial.println(F("          offset <v> | gain <v> | save | reset | post"));
    Serial.println(F("          wifi [\"SSID\" [password]|clear]   which network"));
    Serial.println(F("          led <normal|warning|violation|escalation|snoozed>"));
    Serial.println(F("          host [<ip>|auto]   where the server is"));
    Serial.println(F("          channel [<1-13>|auto]   ESP-NOW channel (normally automatic)"));
    Serial.println(F("          setup   phone setup page (also: power-cycle 3x quickly)"));
    Serial.println(F("label classes: speech impact repeated_impact quiet equipment other"));
  } else if (lower == F("setup")) {
    runSetupMode();   // never returns
  } else if (lower == F("channel") || lower.startsWith(F("channel "))) {
    String arg = lower.substring(7);
    arg.trim();
    if (!arg.length()) {
      const char* mode = manualChannel ? "fixed by hand"
                       : chanMode == CHAN_LOCKED ? "following the coordinator"
                       : chanMode == CHAN_HUNTING ? "searching for the coordinator"
                       : "from Wi-Fi";
      Serial.printf("ESP-NOW channel %u (%s), coordinator %s\n", (unsigned)espnowChannel, mode,
                    coordinatorAlive() ? "heard" : "not heard");
      Serial.println(F("usage: channel <1-13> to fix it | channel auto"));
    } else if (arg == F("auto")) {
      manualChannel = 0;
      chanMode = CHAN_WIFI;
      huntGaveUpAt = 0;
      espnowReadyAt = millis();
      WiFi.setAutoReconnect(true);
      connectBestKnown();
      Serial.println(F("channel: automatic (Wi-Fi first, then search)"));
    } else {
      int ch = arg.toInt();
      if (ch < 1 || ch > 13 || !espnowReady) {
        Serial.println(F("usage: channel <1-13> | channel auto   (ESP-NOW must be running)"));
      } else {
        manualChannel = (uint8_t)ch;
        leaveWifi();
        tuneTo((uint8_t)ch);
        Serial.printf("channel fixed at %d until reboot or 'channel auto'\n", ch);
      }
    }
  } else if (lower.startsWith(F("host"))) {
    String arg = lower.substring(4);
    arg.trim();
    if (!arg.length()) {
      Serial.printf("using now      : %s\n",
                    serverIpKnown ? serverIp.toString().c_str() : "(not resolved)");
      Serial.printf("from coordinator: %s\n",
                    announcedServerIp ? IPAddress(announcedServerIp).toString().c_str() : "(none heard)");
      Serial.printf("remembered      : %s\n",
                    hostCfg.ip ? IPAddress(hostCfg.ip).toString().c_str() : "(none)");
      Serial.printf("built-in        : %s:%d\n", API_HOST, API_PORT);
      Serial.println(F("-- resolving now --"));
      resolveServer(true);
    } else if (arg == F("auto")) {
      // Forget the pin and go back to asking the network.
      hostCfg.ip = 0;
      saveHostCfg();
      serverIpKnown = false;
      Serial.println(F("cleared — will resolve by name again"));
      resolveServer(true);
    } else {
      IPAddress manual;
      if (manual.fromString(arg)) {
        serverIp = manual;
        serverIpKnown = true;
        hostCfg.ip = (uint32_t)manual;
        saveHostCfg();
        Serial.printf("server pinned to %s (survives reboot; 'host auto' to undo)\n",
                      manual.toString().c_str());
      } else {
        Serial.println(F("usage: host 192.168.1.50   |   host auto"));
      }
    }
  } else if (lower.startsWith(F("led"))) {
    // Forces a pattern locally so the indicator can be shown without waiting for
    // the room to get loud. The next real verdict overwrites it.
    String want = lower.substring(3);
    want.trim();
    if (!want.length()) {
      Serial.printf("led=%s  commands received=%lu\n",
                    ledStateName(ledState), (unsigned long)ledCommandsReceived);
    } else {
      ledState = ledStateFromName(want);
      lastLedCommandAt = millis();
      Serial.printf("led forced to %s (until the next server verdict)\n",
                    ledStateName(ledState));
    }
  } else if (lower.startsWith(F("label "))) {
    String cls = line.substring(6);
    cls.trim();
    if (!cls.length()) {
      Serial.println(F("usage: label speech|impact|repeated_impact|quiet|equipment|other"));
    } else {
      Serial.print(F("Recording 1s for '"));
      Serial.print(cls);
      Serial.println(F("' — make the sound NOW."));
      captureEnvelope();
      postLabelled(cls.c_str());
    }
  } else if (lower == F("speech")) {
    // Bench test for the syllable rhythm, with no server involved. Talk for a
    // second, then run it again while dropping a book. If the MAX9814's AGC is
    // flattening the syllables, the two will look the same here.
    Serial.println(F("Recording 1s... make noise now."));
    captureEnvelope();

    uint32_t sum = 0;
    uint16_t lo = 0xFFFF, hi = 0;
    for (uint16_t i = 0; i < ENVELOPE_SLOTS; i++) {
      sum += envelope[i];
      if (envelope[i] < lo) lo = envelope[i];
      if (envelope[i] > hi) hi = envelope[i];
    }
    float mean = (float)sum / ENVELOPE_SLOTS;
    float depth = mean > 0 ? (float)(hi - lo) / mean : 0.0f;

    Serial.print(F("envelope: "));
    for (uint16_t i = 0; i < ENVELOPE_SLOTS; i++) {
      Serial.print(envelope[i]);
      Serial.print(i + 1 < ENVELOPE_SLOTS ? ',' : '\n');
    }
    Serial.printf("mean=%.1f min=%u max=%u depth=%.2f\n", mean, lo, hi, depth);
    if (depth < 0.08f) {
      Serial.println(F("Depth very low — looks steady, not speech."));
      Serial.println(F("If you were talking, the AGC may be flattening it."));
    } else {
      Serial.println(F("Envelope is moving. Copy the numbers above and the"));
      Serial.println(F("server will score whether the rhythm is speech-like."));
    }
  } else if (lower == F("check")) {
    // Wiring self-test. The MAX9814 idles at about 1.25V DC, so on a board
    // whose A0 accepts 0-3.3V the mean should land near a third of full scale.
    // A mean pinned at either rail means the input range is wrong.
    BurstStats s = readBurst();
    Serial.println(F("--- input check ---"));
    Serial.printf("min=%d max=%d mean=%.0f (ADC full scale = %d)\n", s.lo, s.hi, s.mean, ADC_MAX);
    Serial.printf("sample rate: %.0f Hz achieved of %lu Hz target\n", s.actualHz, (unsigned long)SAMPLE_HZ);
    if (s.mean >= ADC_MAX - 8) {
      Serial.println(F("FAIL: pinned at maximum."));
      Serial.println(F("  The mic's 1.25V idle voltage is above this pin's range."));
      Serial.println(F("  You are on a bare ESP-12E (0-1.0V ADC). Add a divider:"));
      Serial.println(F("  MAX9814 OUT --[220k]--+--[100k]-- GND, tap the junction to ADC."));
    } else if (s.mean <= 8) {
      Serial.println(F("FAIL: pinned at zero. Check OUT is wired to A0, and VDD/GND."));
    } else if (s.mean < 300 || s.mean > 600) {
      // Was 150-870, which passed node 1's MAX9814 at a mean of ~805 (OUT wired
      // by position, not label - 6 Nov 2026). 300-600 still covers a working
      // MAX9814 (~400) and a MAX4466 (~512).
      // This used to fall through to "OK: biased mid-range" for any mean above
      // 8, so a MAX4466 with GND and OUT crossed - reading 18-26 and drifting,
      // plainly unconnected - was reported healthy. A real microphone sits
      // near its own mid-supply bias: ~400 for a MAX9814, ~512 for a MAX4466.
      Serial.println(F("WARN: not biased mid-range - the input is floating or miswired."));
      Serial.println(F("  Expected ~400 (MAX9814) or ~512 (MAX4466). Check OUT -> A0,"));
      Serial.println(F("  that GND and OUT are not swapped, and that jumpers actually grip."));
    } else if (s.p2p < 2.0f) {
      Serial.println(F("WARN: bias looks right but the signal is flat."));
      Serial.println(F("  Speak near the mic and run `check` again. If still flat,"));
      Serial.println(F("  check the GAIN pin and that VDD is 2.7-5.5V."));
    } else {
      Serial.println(F("OK: input is biased mid-range and responding."));
    }
  } else if (lower == F("rate")) {
    BurstStats s = readBurst();
    Serial.printf("achieved %.0f Hz (target %lu Hz)\n", s.actualHz, (unsigned long)SAMPLE_HZ);
    if (s.actualHz < SAMPLE_HZ * 0.8f) {
      Serial.println(F("Below 80% of target — lower SAMPLE_HZ so zcr stays meaningful."));
    }
  } else if (lower == F("show")) {
    Serial.printf("offset=%.3f gain=%.3f node=%s\n", calib.offset, calib.gain, NODE_ID);
    // dBA here is on the server's scale (gain 403, offset 50.3), not calib's.
    Serial.printf("yellow trigger p2p=%.0f (~%.1f dBA)  room floor p2p=%.0f  samples=%u/%u%s\n",
                  localLoudP2p, 50.3f + 20.0f * log10f(localLoudP2p / 403.0f),
                  roomFloorP2p, roomCount, ROOM_SAMPLES,
                  roomCount < ROOM_MIN_SAMPLES ? " (learning: fixed 37 dBA)" : "");
  } else if (lower.startsWith(F("offset "))) {
    calib.offset = line.substring(7).toFloat();
    Serial.printf("offset=%.3f unsaved\n", calib.offset);
  } else if (lower.startsWith(F("gain "))) {
    float g = line.substring(5).toFloat();
    if (g <= 0.0f) g = 1.0f;
    calib.gain = g;
    Serial.printf("gain=%.3f unsaved\n", calib.gain);
  } else if (lower == F("save")) {
    saveCalib();
    Serial.println(F("calibration saved"));
  } else if (lower == F("reset")) {
    calib.magic = CALIB_MAGIC;
    calib.offset = 40.0f;
    calib.gain = 1.0f;
    saveCalib();
    Serial.println(F("defaults restored"));
  } else if (lower == F("bcast")) {
    // Diagnostic: broadcast needs no acknowledgement and no peer registration
    // on the receiver. If the coordinator sees this but not our unicast, the
    // radio and channel are fine and the problem is unicast/ACK handling.
    static uint8_t bcastMac[6] = { 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF };
    esp_now_add_peer(bcastMac, ESP_NOW_ROLE_SLAVE, (uint8_t)WiFi.channel(), NULL, 0);

    NoisePacket pkt;
    memset(&pkt, 0, sizeof(pkt));
    strncpy(pkt.node_id, NODE_ID, sizeof(pkt.node_id) - 1);
    strncpy(pkt.table_name, TABLE_NAME, sizeof(pkt.table_name) - 1);
    pkt.raw_adc = 1234;
    for (uint16_t i = 0; i < ENVELOPE_SLOTS; i++) pkt.envelope[i] = 100 + i;

    int rc = esp_now_send(bcastMac, (uint8_t*)&pkt, sizeof(pkt));
    Serial.printf("broadcast on channel %d, esp_now_send rc=%d, %u bytes\n",
                  WiFi.channel(), rc, (unsigned)sizeof(pkt));
    Serial.println(F("Check the coordinator console for a 'new node' line."));
  } else if (lower == F("battery")) {
#ifdef BATTERY_ADS1115
    adsReady = false;          // re-detect, in case it was just wired
    Wire.begin(ADS_SDA, ADS_SCL);
    Wire.beginTransmission(ADS_ADDR);
    adsReady = Wire.endTransmission() == 0;
    int32_t pin = adsReady ? adsMillivolts() : -1;
    if (pin < 0) {
      Serial.println(F("battery: no ADS1115 at 0x48 (check SDA=D6, SCL=D7, ADDR=G, VDD=3V)"));
    } else {
      Serial.printf("battery: ADS1115 pin %ld mV -> battery %ld mV (divider x%.1f)\n",
                    (long)pin, (long)(pin * BATTERY_DIVIDER), BATTERY_DIVIDER);
    }
#else
    Serial.println(F("battery: not in this build (add -D BATTERY_ADS1115 in platformio.ini)"));
#endif
  } else if (lower == F("espnow")) {
    Serial.println(F("--- ESP-NOW (broadcast) ---"));
    Serial.printf("ready=%s  readings broadcast=%lu\n",
                  espnowReady ? "yes" : "no", (unsigned long)espnowSent);
    Serial.printf("coordinator heartbeats=%lu  alive=%s\n",
                  (unsigned long)heartbeatsHeard, coordinatorAlive() ? "yes" : "no");
    Serial.printf("led=%s  verdicts received=%lu\n",
                  ledStateName(ledState), (unsigned long)ledCommandsReceived);
    Serial.printf("of those packets, over the zone Wi-Fi (UDP)=%lu\n", (unsigned long)zoneUdpPackets);
    if (heartbeatsHeard) {
      Serial.printf("last heartbeat %lums ago\n", (unsigned long)(millis() - lastHeartbeatAt));
    }
    Serial.printf("this node MAC  : %s   channel: %d\n",
                  WiFi.macAddress().c_str(), WiFi.channel());
    if (!coordinatorAlive()) {
      Serial.println(F("No coordinator heard — readings go directly to the backend."));
      Serial.println(F("Check the ESP32 is powered and on the same channel."));
    }
  } else if (lower.startsWith(F("wifi"))) {
    // Parsed from `line`, never from `lower`: an SSID and a passphrase are
    // case-sensitive, and lowercasing them here would store credentials that
    // can never authenticate.
    String arg = line.substring(4);
    arg.trim();
    String argLower = arg;
    argLower.toLowerCase();
    if (!arg.length()) {
      if (WiFi.status() == WL_CONNECTED) {
        Serial.printf("connected to \"%s\", IP=%s RSSI=%d dBm ch=%d\n",
                      WiFi.SSID().c_str(), WiFi.localIP().toString().c_str(),
                      WiFi.RSSI(), WiFi.channel());
      } else {
        Serial.println(F("not connected"));
      }
      printKnownNetworks();
      Serial.println(F("usage: wifi \"Some SSID\" [password] | wifi forget \"SSID\" | wifi clear"));
    } else if (argLower == F("clear")) {
      memset(&wifiList, 0, sizeof(wifiList));
      wifiList.magic = WIFI_LIST_MAGIC;
      saveWifiList();
      Serial.println(F("saved networks cleared - built-in ones remain"));
      connectBestKnown();
    } else if (argLower.startsWith(F("forget"))) {
      String ssid, unused;
      if (!parseCredentials(arg.substring(6), ssid, unused)) {
        Serial.println(F("usage: wifi forget \"SSID\""));
      } else if (forgetSaved(ssid.c_str())) {
        Serial.printf("forgot \"%s\"\n", ssid.c_str());
      } else {
        Serial.printf("\"%s\" is not saved on this device (built-in networks cannot be forgotten)\n",
                      ssid.c_str());
      }
    } else {
      String ssid, pass;
      if (!parseCredentials(arg, ssid, pass)) {
        Serial.println(F("usage: wifi \"Some SSID\" [password]"));
      } else if (ssid.length() >= (int)sizeof(wifiList.net[0].ssid) ||
                 pass.length() >= (int)sizeof(wifiList.net[0].pass)) {
        Serial.println(F("too long: SSID max 32 chars, password max 64"));
      } else {
        addSaved(ssid.c_str(), pass.c_str());
        Serial.printf("saved \"%s\" (%s), joining it now...\n",
                      ssid.c_str(), pass.length() ? "with password" : "open network");
        WiFi.disconnect();
        joinNetwork(wifiList.net[0].ssid, wifiList.net[0].pass);
      }
    }
  } else if (lower == F("hptest")) {
    hpTest = !hpTest;
    Serial.printf("hptest %s: each reading also prints 'HP bb=mean/cv h3=... h8=...'\n", hpTest ? "on" : "off");
  } else if (lower == F("scan")) {
    // What this node can actually hear, marked where it is a known network.
    // Does not disconnect: an associated station can still scan.
    int n = WiFi.scanNetworks();
    Serial.printf("%d networks:\n", n);
    for (int i = 0; i < n; i++) {
      const char* pass;
      String ssid = WiFi.SSID(i);
      Serial.printf("  %4d dBm  ch %2d  %s%s%s\n", WiFi.RSSI(i), WiFi.channel(i),
                    ssid.length() ? ssid.c_str() : "(hidden)",
                    WiFi.isHidden(i) ? " [hidden]" : "",
                    knownPassword(ssid.c_str(), pass) ? "  <- known" : "");
    }
    WiFi.scanDelete();
  } else if (lower == F("post")) {
    postReading(readBurst());
  } else {
    Serial.println(F("unknown command, type help"));
  }
}

static void handleSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (cmdLine.length()) {
        applyCommand(cmdLine);
        cmdLine = "";
      }
    } else if (isprint(c)) {
      if (cmdLine.length() < 64) cmdLine += c;
    }
  }
}

// ---- Setup mode: Wi-Fi from a phone ----
//
// A unit in its casing runs on battery with no USB, so the `wifi` serial
// command is out of reach. Setup mode makes the unit its own Wi-Fi network,
// "Silencio-<table>". Join it from a phone and the page opens by itself (any
// address leads to it): pick the network, type the password, save. It also
// shows the microphone's resting level, the wiring check the `check` command
// gives on the bench. Sensing stops while it runs; it ends by restarting, after
// a save or after SETUP_TIMEOUT_MS.
//
// Opened by three quick power cycles, or the `setup` serial command.
#ifndef SETUP_AP_PASSWORD
#define SETUP_AP_PASSWORD "silencio-setup"   // override in secrets.h; 8+ characters
#endif
static const uint32_t BOOT_WINDOW_MS = 10000;
static const uint8_t BOOTS_FOR_SETUP = 3;
static const uint32_t SETUP_TIMEOUT_MS = 10UL * 60UL * 1000UL;

static String htmlEscape(const String& in) {
  String out;
  out.reserve(in.length() + 8);
  for (size_t i = 0; i < in.length(); i++) {
    char c = in[i];
    if (c == '<') out += F("&lt;");
    else if (c == '>') out += F("&gt;");
    else if (c == '&') out += F("&amp;");
    else if (c == '"') out += F("&quot;");
    else out += c;
  }
  return out;
}

// Plain-language verdict on the resting level, as in `check`, but with the
// range that actually separates a good MAX9814 (~400) from the faults seen on
// the bench: ~805 OUT wired by position, ~2 unpowered, 8-16 loose A0.
static const char* micVerdict(float mean) {
  if (mean < 30) return "NOT OK - mic has no power or OUT is not on A0";
  if (mean > 700) return "NOT OK - OUT is on the wrong pin";
  if (mean < 300 || mean > 500) return "CHECK - unusual level, look at the A0 and 3V wires";
  return "OK";
}

static void runSetupMode() {
  Serial.println(F("SETUP MODE: join Wi-Fi \"Silencio-" TABLE_NAME "\" from a phone"));
  WiFi.disconnect();
  WiFi.mode(WIFI_AP_STA);
  String apName = String(F("Silencio-")) + TABLE_NAME;
  WiFi.softAP(apName.c_str(), SETUP_AP_PASSWORD);
  IPAddress apIp = WiFi.softAPIP();

  DNSServer dns;
  dns.start(53, "*", apIp);
  ESP8266WebServer web(80);
  bool saved = false;
  String savedSsid;

  web.on("/", HTTP_GET, [&]() {
    BurstStats st = readBurst();
    int n = WiFi.scanNetworks();
    String page;
    page.reserve(3000);
    page += F("<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
              "<title>Silencio setup</title><style>body{font-family:sans-serif;margin:20px;max-width:420px}"
              "input,select,button{font-size:17px;width:100%;padding:9px;margin:6px 0 14px;box-sizing:border-box}"
              "button{background:#1d4ed8;color:#fff;border:0;border-radius:8px}.k{color:#666;font-size:14px}</style>");
    page += F("<h2>Silencio ");
    page += TABLE_NAME;
    page += F("</h2><p class=k>Node ");
    page += NODE_ID;
    page += F(" &middot; firmware built " __DATE__ "</p><p><b>Microphone:</b> resting level ");
    page += String(st.mean, 0);
    page += F(" &rarr; ");
    page += micVerdict(st.mean);
    page += F("<br><span class=k>Good is about 400. Reload to measure again.</span></p>");
    page += F("<h3>Wi-Fi network</h3><form method=post action=/save><label>Network (2.4 GHz only)</label><select name=pick>");
    for (int i = 0; i < n; i++) {
      String e = htmlEscape(WiFi.SSID(i));
      if (!e.length()) continue;
      page += F("<option value=\"");
      page += e;
      page += F("\">");
      page += e;
      page += F(" (");
      page += WiFi.RSSI(i);
      page += F(" dBm)</option>");
    }
    page += F("<option value=''>Other (type below)</option></select>"
              "<label>Or type the name</label><input name=ssid maxlength=32 autocomplete=off>"
              "<label>Password</label><input name=pass type=password maxlength=64>"
              "<button>Save and restart</button></form><p class=k>Saved networks: ");
    for (uint8_t i = 0; i < MAX_SAVED; i++) {
      if (!wifiList.net[i].ssid[0]) continue;
      page += htmlEscape(wifiList.net[i].ssid);
      page += F("; ");
    }
    page += F("</p>");
    WiFi.scanDelete();
    web.send(200, F("text/html"), page);
  });

  web.on("/save", HTTP_POST, [&]() {
    String ssid = web.arg("ssid");
    ssid.trim();
    if (!ssid.length()) ssid = web.arg("pick");
    String pass = web.arg("pass");
    if (!ssid.length() || ssid.length() > 32 || pass.length() > 64 ||
        (pass.length() > 0 && pass.length() < 8)) {
      web.send(400, F("text/html"), F("<meta name=viewport content='width=device-width'>"
               "<p>Check the network name, and that the password is 8 to 64 characters "
               "(or empty for an open network). <a href=/>Back</a></p>"));
      return;
    }
    addSaved(ssid.c_str(), pass.c_str());
    saved = true;
    savedSsid = ssid;
    web.send(200, F("text/html"), String(F("<meta name=viewport content='width=device-width'>"
             "<h3>Saved</h3><p>The unit restarts now and joins ")) + htmlEscape(ssid) +
             F(". Its three LEDs sweep once when it has found the coordinator.</p>"));
  });

  // Phones probe fixed addresses to detect a sign-in page; send them all here.
  web.onNotFound([&]() {
    web.sendHeader(F("Location"), String(F("http://")) + apIp.toString() + "/");
    web.send(302, F("text/plain"), "");
  });
  web.begin();

  uint32_t started = millis();
  uint32_t savedAt = 0;
  uint32_t lastNote = millis();
  while (millis() - started < SETUP_TIMEOUT_MS) {
    dns.processNextRequest();
    web.handleClient();
    // Say so now and then, so a unit found "silent" on the bench explains itself.
    if (millis() - lastNote > 15000) {
      lastNote = millis();
      Serial.printf("setup mode: waiting for a phone on \"Silencio-%s\" (%lus left)\n", TABLE_NAME,
                    (unsigned long)((SETUP_TIMEOUT_MS - (millis() - started)) / 1000));
    }
    // Chase across the LEDs: unmistakably "not monitoring right now".
    uint8_t step = (millis() / 250) % 3;
    const uint8_t ON = RGB_COMMON_ANODE ? LOW : HIGH, OFF = RGB_COMMON_ANODE ? HIGH : LOW;
    digitalWrite(EXT_LED_PIN, step == 0 ? ON : OFF);
    digitalWrite(RGB_GREEN_PIN, step == 1 ? ON : OFF);
    digitalWrite(RGB_BLUE_PIN, step == 2 ? ON : OFF);
    if (saved && !savedAt) {
      savedAt = millis();
      Serial.printf("setup: saved \"%s\", restarting\n", savedSsid.c_str());
    }
    if (savedAt && millis() - savedAt > 2500) break;   // let the reply reach the phone
    delay(5);
  }
  if (!saved) Serial.println(F("setup: timed out, restarting"));
  ESP.restart();
}

// Counts quick restarts; true when this boot completes the third in a row.
// Cleared once the unit has been up for BOOT_WINDOW_MS (see loop).
static bool quickBootsSaySetup() {
  BootCount bc;
  EEPROM.get(BOOT_COUNT_EEPROM_ADDR, bc);
  if (bc.magic != BOOT_COUNT_MAGIC) bc.count = 0;
  bc.magic = BOOT_COUNT_MAGIC;
  // Only a real power-on counts. A crash, watchdog or software restart, or the
  // reset a serial port or flasher gives, must not add up to setup mode: on 4
  // Dec 2026 T-01 went silent mid-test in what looked like setup mode, which
  // waits quietly for ten minutes - the worst way for a cased unit to fail.
  if (ESP.getResetInfoPtr()->reason != REASON_DEFAULT_RST) {
    if (bc.count) { bc.count = 0; EEPROM.put(BOOT_COUNT_EEPROM_ADDR, bc); EEPROM.commit(); }
    return false;
  }
  bc.count = bc.count + 1;
  bool enter = bc.count >= BOOTS_FOR_SETUP;
  if (enter) bc.count = 0;
  EEPROM.put(BOOT_COUNT_EEPROM_ADDR, bc);
  EEPROM.commit();
  return enter;
}

static void clearBootCountOnce() {
  static bool done = false;
  if (done || millis() < BOOT_WINDOW_MS) return;
  done = true;
  BootCount bc = { BOOT_COUNT_MAGIC, 0 };
  EEPROM.put(BOOT_COUNT_EEPROM_ADDR, bc);
  EEPROM.commit();
}

// ---- Start-up light: is it working, without a laptop ----
//
// Shown once after power-on so whoever switched the unit on can tell, with the
// casing closed, whether it reached the coordinator: a sweep across the LEDs
// (green blinks on an RGB unit) for yes, three slow blinks of all of them (red
// on RGB) for no. Over within seconds, before anyone is studying at the table.
static const uint32_t STARTUP_VERDICT_BY_MS = 60000;
static uint32_t showStartedAt = 0;
static uint8_t showKind = 0;          // 0 none, 1 ok, 2 problem

static void startupShow() {
  if (!showKind) {
    static bool decided = false;
    if (decided) return;
    if (coordinatorAlive()) { showKind = 1; }
    else if (millis() > STARTUP_VERDICT_BY_MS) { showKind = 2; }
    else return;
    decided = true;
    showStartedAt = millis();
    Serial.println(showKind == 1 ? F("start-up check: coordinator found (LEDs sweep)")
                                 : F("start-up check: coordinator NOT found (LEDs blink 3x slowly)"));
  }
  uint32_t t = millis() - showStartedAt;
  const uint32_t len = showKind == 1 ? 1800 : 2400;
  if (t >= len) { showKind = 0; showStartedAt = 0; return; }
  const uint8_t ON = RGB_COMMON_ANODE ? LOW : HIGH, OFF = RGB_COMMON_ANODE ? HIGH : LOW;
  bool a = false, b = false, c = false;
#if RED_LED_BAR
  if (showKind == 1) { uint8_t i = (t / 150) % 3; a = i == 0; b = i == 1; c = i == 2; }
  else { a = b = c = (t % 800) < 400; }
#else
  if (showKind == 1) b = (t % 600) < 300;     // green blinks
  else a = (t % 800) < 400;                   // red blinks
#endif
  digitalWrite(EXT_LED_PIN, a ? ON : OFF);
  digitalWrite(RGB_GREEN_PIN, b ? ON : OFF);
  digitalWrite(RGB_BLUE_PIN, c ? ON : OFF);
}

static bool startupShowActive() { return showKind != 0; }

void setup() {
  Serial.begin(115200);
  delay(100);
  EEPROM.begin(EEPROM_SIZE);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);  // active LOW, so start dark
  // Start the RGB indicator dark, whichever way its common leg is wired.
  for (uint8_t pin : {EXT_LED_PIN, RGB_GREEN_PIN, RGB_BLUE_PIN}) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, RGB_COMMON_ANODE ? HIGH : LOW);
  }

  loadCalib();
  loadHostCfg();
  loadWifiCfg();
  if (quickBootsSaySetup()) runSetupMode();   // never returns
  Serial.println();
  Serial.println(F("SILENCIO table unit"));
  Serial.printf("node=%s table=%s building=%s\n", NODE_ID, TABLE_NAME, BUILDING_ID);
  Serial.printf("offset=%.3f gain=%.3f\n", calib.offset, calib.gain);
  Serial.println(F("type help for calibration commands"));

  if (networkEnabled()) {
    WiFi.mode(WIFI_STA);
    // Radio stays awake so ESP-NOW is reliable. Associated stations otherwise
    // sleep between beacons and miss frames in both directions.
    WiFi.setSleepMode(WIFI_NONE_SLEEP);
    // A table unit is unattended for weeks. Without this, one dropped
    // connection takes the node offline until somebody power-cycles it.
    WiFi.setAutoReconnect(true);
    // Not persistent: the SDK would otherwise keep its own copy of the last
    // network in flash and rejoin it on boot, fighting the scan below. After a
    // `wifi` change that stale copy left this node failing to rejoin until it
    // was reset by hand.
    WiFi.persistent(false);
    printKnownNetworks();
    connectBestKnown();
    Serial.print(F("Connecting to Wi-Fi"));
    uint32_t started = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - started < 20000) {
      delay(250);
      Serial.print('.');
    }
    Serial.println();
    if (WiFi.status() == WL_CONNECTED) {
      Serial.print(F("Wi-Fi OK, IP: "));
      Serial.println(WiFi.localIP());
      Serial.printf("channel %d, MAC %s\n", WiFi.channel(), WiFi.macAddress().c_str());
    } else {
      Serial.println(F("Wi-Fi connection failed, running without network"));
    }

    // Not resolved here: the coordinator's first heartbeat carries the server
    // address and arrives within a few seconds. Until then the remembered
    // address covers the gap.
    if (WiFi.status() == WL_CONNECTED) resolveServer(true);

    // After the association, so ESP-NOW inherits the access point's channel and
    // automatically matches the coordinator's.
    espnowSetup();
  } else {
    WiFi.mode(WIFI_OFF);
    WiFi.forceSleepBegin();
    Serial.println(F("Bench mode: no networks known (add one with: wifi \"SSID\" password)"));
  }
}

// One sample per post (every 2 s) into a 10-minute ring, matching the
// readings the server builds its room floor from.
static void recordRoomSample(float p2p) {
  roomP2p[roomNext] = (uint16_t)(p2p < 0 ? 0 : (p2p > 65535 ? 65535 : p2p));
  roomNext = (roomNext + 1) % ROOM_SAMPLES;
  if (roomCount < ROOM_SAMPLES) roomCount++;
}

// Same rule as the server's live room limit, in p2p terms. Until there are
// enough samples it stays at the 37 dBA floor, as the server does.
static void recalcLocalTrigger() {
  if (roomCount < ROOM_MIN_SAMPLES) {
    roomFloorP2p = 0;
    localLoudP2p = P2P_AT_37_DBA;
    return;
  }
  static uint16_t sorted[ROOM_SAMPLES];
  memcpy(sorted, roomP2p, roomCount * sizeof(uint16_t));
  const uint16_t k = (uint16_t)(roomCount * 0.10f);
  std::nth_element(sorted, sorted + k, sorted + roomCount);
  roomFloorP2p = sorted[k];
  float t = roomFloorP2p * ROOM_MARGIN_FACTOR;
  if (t < P2P_AT_37_DBA) t = P2P_AT_37_DBA;
  if (t > P2P_AT_49_DBA) t = P2P_AT_49_DBA;
  localLoudP2p = t;
}

void loop() {
  handleSerial();
  pollZoneUdp();
  clearBootCountOnce();
  startupShow();
  driveLed();
  followCoordinator();

  readBattery();

  static uint32_t lastRoomCalc = 0;
  if (millis() - lastRoomCalc >= ROOM_RECALC_MS) {
    lastRoomCalc = millis();
    recalcLocalTrigger();
  }

  // The coordinator announced a server address we had not seen. Persist it out
  // here, in normal context, rather than inside the ESP-NOW callback.
  if (announcedServerIsNew) {
    announcedServerIsNew = false;
    uint32_t ip = announcedServerIp;
    Serial.printf("coordinator says the server is at %s\n", IPAddress(ip).toString().c_str());
    if (hostCfg.ip != ip) {
      hostCfg.ip = ip;
      saveHostCfg();
    }
    serverIp = IPAddress(ip);
    serverIpKnown = true;
  }

  static uint32_t lastBurst = 0;
  static uint32_t lastPost = 0;
  uint32_t now = millis();
  if (now - lastBurst < LOOP_PERIOD_MS) return;
  lastBurst = now;

  BurstStats stats = readBurst();
  float db = toDb(stats.p2p);
  if (stats.p2p >= localLoudP2p) {
    lastLocalLoudAt = now;
    driveLed();   // light it now, not on the next loop pass
  }

  Serial.print(F("mean="));
  Serial.print(stats.mean, 0);
  Serial.print(F(" p2p="));
  Serial.print(stats.p2p, 0);
  Serial.print(F(" zcr="));
  Serial.print(stats.zcr, 3);
  Serial.print(F(" cv="));
  Serial.print(stats.envelopeCv, 3);
  Serial.print(F(" db="));
  Serial.println(db, 1);

  // Loud once at startup rather than silently producing garbage forever.
  static bool warnedRange = false;
  if (!warnedRange && (stats.mean >= ADC_MAX - 8 || stats.mean <= 8)) {
    warnedRange = true;
    Serial.println(F("!! ADC input is pinned at a rail — readings are meaningless."));
    Serial.println(F("!! Type `check` for what to fix."));
  }

  if (now - lastPost >= POST_INTERVAL_MS) {
    lastPost = now;
    recordRoomSample(stats.p2p);
    // Off Wi-Fi on purpose while following the coordinator's channel:
    // rejoining would drag the radio back to the access point's channel.
    bool onWifiPath = chanMode == CHAN_WIFI && !manualChannel;
    if (networkEnabled() && onWifiPath) maintainWifi();
    // Readings keep going to the coordinator while Wi-Fi is down. This node
    // only joins Wi-Fi to learn the channel; the coordinator is what carries
    // the data, and it may be perfectly reachable while this node's own link to
    // the access point is not. Skipping the broadcast here used to silence the
    // table for as long as its Wi-Fi was down.
    {
      // One second of loudness shape, captured immediately before sending so
      // the envelope describes the moment being reported.
      captureEnvelope();
      if (hpTest) printHpTest();

      // Broadcast to the coordinator. There is no acknowledgement, so the node
      // cannot tell whether anyone is listening — which is why it still posts
      // directly every so often. That keepalive means a dead coordinator
      // degrades the table to a slower update rate instead of silencing it,
      // and the backend can still tell the two apart because coordinator-
      // forwarded readings carry a coordinator_id.
      // Exactly one path per reading.
      //
      // This used to broadcast AND, every fifteenth cycle, also post the same
      // measurement directly — so that reading was stored twice, seconds apart,
      // as if the room had produced it twice. Duplicated readings are not just
      // untidy: sustained-exceedance confirmation counts consecutive readings
      // over the threshold, so doubling them shortens the time to a violation.
      //
      // The keepalive existed because a broadcast is unacknowledged and the node
      // cannot tell whether anyone heard it. But it can tell whether the
      // coordinator is alive — that is what the heartbeat is for — so ask that
      // instead of posting on a fixed cycle regardless.
      bool sent = sendViaEspNow(stats);
      if (sent) listenForCoordinator();
      if (!onWifiPath) {
        // No Wi-Fi here, so no direct post: the coordinator is the only path.
        Serial.println(coordinatorAlive() ? F("-> coordinator") : F("-> coordinator (searching)"));
      } else if (!sent || !coordinatorAlive()) {
        postReading(stats);
      } else {
        Serial.println(F("-> coordinator"));
      }
    }
  }
}
