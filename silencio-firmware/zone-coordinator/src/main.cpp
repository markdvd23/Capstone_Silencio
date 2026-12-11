// SILENCIO — zone coordinator (ESP32)
//
// Collects readings from up to four table nodes over ESP-NOW and forwards them
// to the backend in one batched HTTP request. It has NO microphone: it never
// listens to anything, it only relays.
//
// Why a coordinator at all: only this device needs campus Wi-Fi credentials.
// Table nodes talk to it directly over ESP-NOW, so adding tables does not add
// devices to the campus network.
//
// The speech classification runs on the SERVER, not here. That is deliberate —
// improving the algorithm then needs a server restart rather than physically
// reflashing every node mounted under a library table, and old recordings can
// be re-scored with the new logic.

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <WebServer.h>   // phone setup page (a cased coordinator has no USB)
#include <DNSServer.h>
#include <WiFiUdp.h>     // heartbeats and LED verdicts to tables on the zone Wi-Fi
#include "secrets.h"
#include "root_cas.h"

// The zone's own Wi-Fi network, which its table units join. A table unit only
// hears the coordinator's ESP-NOW (heartbeats, LED verdicts) while it is joined
// to a network on the coordinator's channel: off Wi-Fi it hears nothing (9 Dec
// 2026, both on channel 1). Campus Wi-Fi cannot provide that - in the library,
// T-01 and the coordinator joined "T.I.P.ian Student" through different access
// points, on channels 1 and 11. An ESP32's own access point always shares the
// channel of its station connection, so a table joined here is on the right
// channel wherever campus Wi-Fi puts the coordinator, and never joins the
// campus network itself. Both boards must use the same name and password.
#ifndef ZONE_AP_SSID
#define ZONE_AP_SSID "Silencio-Zone"
#endif
#ifndef ZONE_AP_PASSWORD
#define ZONE_AP_PASSWORD "silencio-zone"   // 8+ characters; override in both secrets.h
#endif
static const uint8_t ZONE_AP_MAX_TABLES = 8;

// Each table's LED verdict and a heartbeat also go over the zone network as
// UDP, same bytes as the ESP-NOW frames, to the table's own address, sent the
// moment its reading arrives (replyTask): the ESP8266 hears almost nothing
// while it samples its mic, so it listens briefly right after sending. ESP-NOW
// broadcasts back to a table arrived about 1 in 8 (9 Dec 2026, T-01: ~13 of
// ~100 heartbeats in 2.5 min), which delayed red and let it linger. A Wi-Fi
// *broadcast* did no better (10 Dec: 1 of ~60 a minute arrived) - broadcast
// frames are never acknowledged or retried, and an access point holds them
// for its power-save beacon. Unicast frames are acknowledged and retried.
// ESP-NOW stays as well, for a table not on this network. Same port in the
// table firmware.
#ifndef ZONE_UDP_PORT
#define ZONE_UDP_PORT 4211
#endif
static WiFiUDP zoneUdp;
static uint32_t zoneUdpOk = 0, zoneUdpFail = 0;
static uint32_t zoneTableIp[ZONE_AP_MAX_TABLES];
static uint8_t zoneTableCount = 0;

// The joined tables' addresses, from the access point's DHCP leases. Refreshed
// every 2 s: a lookup per packet is wasted work, and a table that has just
// joined only needs to wait that long.
static void refreshZoneTables() {
  static uint32_t lastAt = 0;
  if (lastAt && millis() - lastAt < 2000) return;
  lastAt = millis();
  zoneTableCount = 0;
  wifi_sta_list_t stations;
  esp_netif_sta_list_t withIp;
  if (esp_wifi_ap_get_sta_list(&stations) != ESP_OK) return;
  if (esp_netif_get_sta_list(&stations, &withIp) != ESP_OK) return;
  for (int i = 0; i < withIp.num && zoneTableCount < ZONE_AP_MAX_TABLES; i++) {
    if (withIp.sta[i].ip.addr) zoneTableIp[zoneTableCount++] = withIp.sta[i].ip.addr;
  }
}

static void sendToZone(const uint8_t* data, size_t len) {
  refreshZoneTables();
  for (uint8_t i = 0; i < zoneTableCount; i++) {
    bool ok = zoneUdp.beginPacket(IPAddress(zoneTableIp[i]), ZONE_UDP_PORT);
    ok = ok && zoneUdp.write(data, len) == len;
    ok = ok && zoneUdp.endPacket();
    if (ok) zoneUdpOk++; else zoneUdpFail++;
  }
}

static void runSetupMode(const char* why);

// Cloud backend base URL, e.g. "https://silencio.up.railway.app". Optional in
// secrets.h; normally set at runtime with `host https://...`. Empty = local mode.
#ifndef SERVER_URL
#define SERVER_URL ""
#endif

// ---- Where the server lives ----
//
// The address used to be compiled in. The backend PC's DHCP lease moved three
// times during development — once to a different subnet entirely — and each
// move silently broke the uplink until someone reflashed. Resolve at runtime,
// remember what worked, and let a human override it over serial.
static Preferences prefs;

// ---- Which network to join ----
//
// The coordinator knows several networks and joins the strongest one in range,
// so carrying the kit from home to the library hotspot needs no serial command.
// Storing a single network meant someone typed `wifi ...` at every move, and a
// device mounted in a ceiling cannot be typed at.
//
// Two sources: the list compiled in from secrets.h, and up to MAX_SAVED more
// added over serial and kept in flash. Saved entries win when an SSID appears in
// both, since they are the more recent decision.
struct KnownNet { const char* ssid; const char* pass; };
#ifndef WIFI_NETWORKS
#define WIFI_NETWORKS { { WIFI_SSID, WIFI_PASSWORD } }
#endif
static const KnownNet BUILTIN_NETS[] = WIFI_NETWORKS;
static const uint8_t BUILTIN_COUNT = sizeof(BUILTIN_NETS) / sizeof(BUILTIN_NETS[0]);
static const uint8_t MAX_SAVED = 4;

// Held in RAM, written through to flash.
//
// Not read from flash on demand: knownPassword() is called once per network per
// scan, and a getString on an empty slot both costs a flash read and prints an
// NVS "NOT_FOUND" error. A single scan produced hundreds of those lines, hiding
// the boot banner and the Wi-Fi result in the log — the very output someone
// opens the console to read.
static String savedSsids[MAX_SAVED];
static String savedPasses[MAX_SAVED];

static String savedSsid(uint8_t i) { return i < MAX_SAVED ? savedSsids[i] : String(); }
static String savedPass(uint8_t i) { return i < MAX_SAVED ? savedPasses[i] : String(); }

// Which slots flash actually holds, so empty ones are never asked for.
static void loadSaved() {
  uint8_t count = (uint8_t)prefs.getUInt("n", 0);
  if (count > MAX_SAVED) count = MAX_SAVED;
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    if (i < count) {
      char ks[4], kp[4];
      snprintf(ks, sizeof(ks), "s%u", i);
      snprintf(kp, sizeof(kp), "p%u", i);
      savedSsids[i] = prefs.getString(ks, "");
      savedPasses[i] = prefs.getString(kp, "");
    } else {
      savedSsids[i] = "";
      savedPasses[i] = "";
    }
  }
}

static void writeSaved(const String* ssids, const String* passes) {
  uint8_t count = 0;
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    char ks[4], kp[4];
    snprintf(ks, sizeof(ks), "s%u", i);
    snprintf(kp, sizeof(kp), "p%u", i);
    savedSsids[i] = ssids[i];
    savedPasses[i] = passes[i];
    if (ssids[i].length()) {
      prefs.putString(ks, ssids[i]);
      prefs.putString(kp, passes[i]);
      count = i + 1;          // entries are packed from slot 0 up
    } else {
      prefs.remove(ks);
      prefs.remove(kp);
    }
  }
  prefs.putUInt("n", count);
}

// Newest first. Re-adding a known SSID updates its password and moves it to
// the front; a fifth network pushes out the oldest.
static void addSaved(const String& ssid, const String& pass) {
  String ssids[MAX_SAVED], passes[MAX_SAVED];
  ssids[0] = ssid;
  passes[0] = pass;
  uint8_t n = 1;
  for (uint8_t i = 0; i < MAX_SAVED && n < MAX_SAVED; i++) {
    String s = savedSsid(i);
    if (!s.length() || s == ssid) continue;
    ssids[n] = s;
    passes[n] = savedPass(i);
    n++;
  }
  writeSaved(ssids, passes);
}

static bool forgetSaved(const String& ssid) {
  String ssids[MAX_SAVED], passes[MAX_SAVED];
  uint8_t n = 0;
  bool found = false;
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    String s = savedSsid(i);
    if (!s.length()) continue;
    if (s == ssid) { found = true; continue; }
    ssids[n] = s;
    passes[n] = savedPass(i);
    n++;
  }
  writeSaved(ssids, passes);
  return found;
}

// Firmware before the list stored one network under "ssid"/"pass". Fold it in
// once, so updating does not lose a network someone set by hand.
static void migrateSingleNetwork() {
  String old = prefs.getString("ssid", "");
  if (!old.length()) return;
  addSaved(old, prefs.getString("pass", ""));
  prefs.remove("ssid");
  prefs.remove("pass");
}

static bool knownPassword(const String& ssid, String& pass) {
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    if (savedSsid(i) == ssid) { pass = savedPass(i); return true; }
  }
  for (uint8_t i = 0; i < BUILTIN_COUNT; i++) {
    if (BUILTIN_NETS[i].ssid[0] && ssid == BUILTIN_NETS[i].ssid) {
      pass = BUILTIN_NETS[i].pass;
      return true;
    }
  }
  return false;
}

// The network being joined or last joined, for status lines.
static String currentNetwork;

// An open network takes no password at all. Passing an empty string rather than
// nullptr makes the ESP32 attempt a WPA handshake that can never complete, so
// the join fails on exactly the networks that should be easiest to join.
static void joinNetwork(const String& ssid, const String& pass,
                        int32_t channel = 0, const uint8_t* bssid = nullptr) {
  currentNetwork = ssid;
  WiFi.begin(ssid.c_str(), pass.length() ? pass.c_str() : nullptr, channel, bssid);
}

// Scans, then joins the strongest network it knows. Blocks for the scan, about
// two seconds, which only happens at boot and while Wi-Fi is down - when there
// is nothing to forward anyway.
//
// If no known network is visible it still tries one, rotating through the list
// on each attempt: a hidden network never shows in a scan, and a phone hotspot
// can drop out of one scan and be back for the next.
static void connectBestKnown() {
  WiFi.disconnect();
  int n = 0;
  int best = -1;
  int32_t bestRssi = -1000;
  String bestPass;
  // Twice if need be: a phone hotspot right next to a table node was missing
  // from the first scan after boot and present in the next one.
  for (uint8_t attempt = 0; attempt < 2 && best < 0; attempt++) {
    if (attempt) WiFi.scanDelete();
    n = WiFi.scanNetworks();
    for (int i = 0; i < n; i++) {
      String pass;
      if (!knownPassword(WiFi.SSID(i), pass)) continue;
      if (WiFi.RSSI(i) > bestRssi) {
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
    // Channel but NOT the BSSID from the scan. Pinning the BSSID left this
    // coordinator scanning and "joining" the hotspot every 15 s forever without
    // ever associating: a phone hotspot changes its BSSID between sessions, and
    // a join pinned to the old one can never complete. The channel is worth
    // keeping — it speeds the join and is what ESP-NOW inherits.
    joinNetwork(ssid, bestPass, channel);
    return;
  }
  WiFi.scanDelete();

  static uint8_t blind = 0;
  uint8_t total = MAX_SAVED + BUILTIN_COUNT;
  for (uint8_t tries = 0; tries < total; tries++) {
    uint8_t i = blind++ % total;
    String ssid, pass;
    if (i < MAX_SAVED) {
      ssid = savedSsid(i);
      pass = savedPass(i);
    } else {
      ssid = BUILTIN_NETS[i - MAX_SAVED].ssid;
      pass = BUILTIN_NETS[i - MAX_SAVED].pass;
    }
    if (!ssid.length()) continue;
    Serial.printf("no known network in range (%d seen); trying \"%s\" anyway\n", n, ssid.c_str());
    joinNetwork(ssid, pass);
    return;
  }
  Serial.println(F("No networks known. Add one with: wifi \"SSID\" password"));
}

static void printKnownNetworks() {
  Serial.println(F("known networks (strongest in range is joined):"));
  for (uint8_t i = 0; i < MAX_SAVED; i++) {
    String s = savedSsid(i);
    if (s.length()) Serial.printf("  %-32s saved on this device\n", s.c_str());
  }
  for (uint8_t i = 0; i < BUILTIN_COUNT; i++) {
    if (BUILTIN_NETS[i].ssid[0]) Serial.printf("  %-32s built in\n", BUILTIN_NETS[i].ssid);
  }
}

// Accepts:  wifi MySSID | wifi MySSID secret | wifi "Some SSID" [secret]
// Quoting is not decoration here: campus SSIDs contain spaces.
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
// ---- Cloud mode ----
//
// With a server URL set, the coordinator posts over the internet (HTTPS) to a
// hosted backend instead of looking for one on the local network. mDNS and the
// subnet checks below are for local mode only: they cannot reach a cloud host.
//
// Stored under "url". A missing key means nobody has chosen yet and SERVER_URL
// from secrets.h applies; an empty string means local mode was chosen on
// purpose (`host auto` / `host <ip>`), so a compiled-in URL cannot override it.
static String cloudUrl;
// `tls insecure`: skip the certificate check. An emergency switch for when the
// host changes certificate authority right before a demo; off by default and
// announced at every boot while on.
static bool tlsInsecure = false;

static bool cloudMode() { return cloudUrl.length() > 0; }

static void loadCloudSettings() {
  cloudUrl = prefs.isKey("url") ? prefs.getString("url", "") : String(SERVER_URL);
  tlsInsecure = prefs.getBool("tlsoff", false);
}

// Accepts "https://x.up.railway.app", with or without a trailing slash or the
// full endpoint path, and keeps only the base.
static String normaliseUrl(String u) {
  u.trim();
  while (u.endsWith("/")) u.remove(u.length() - 1);
  const char* endpoint = "/api/noise/readings/batch";
  if (u.endsWith(endpoint)) u.remove(u.length() - strlen(endpoint));
  return u;
}

// A certificate is valid only between two dates, so checking one needs today's
// date. A fresh boot believes it is 1970, every certificate looks "not yet
// valid", and the handshake fails exactly as if the server were down. Time comes
// from NTP once Wi-Fi is up; HTTPS waits for it rather than skip the check.
static bool clockStarted = false;
static void startClock() {
  configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
  clockStarted = true;
}
static bool clockValid() { return time(nullptr) > 1700000000; }  // after Nov 2023

static IPAddress serverIp;
static bool serverIpKnown = false;
// True when the address came from `host <ip>` rather than from discovery.
static bool serverPinned = false;
static uint32_t lastResolveAt = 0;
static const uint32_t RESOLVE_RETRY_MS = 20000;

// Two stored addresses, deliberately kept apart:
//   "pin"  - typed by a person with `host <ip>`; a decision, kept through errors
//   "host" - the last address that accepted a batch; a guess, tried after mDNS
// They used to share one key, so every address that ever worked became a pin.
// Carried to another network, the coordinator went on posting to the old one's
// server and never asked for the name again, which is why each move needed a
// `host` command.
//
// Neither is used on a network it cannot belong to: 192.168.0.100 means
// nothing on a 172.20.10.x hotspot.
static bool onOurSubnet(uint32_t raw) {
  if (!raw) return false;
  uint32_t mask = (uint32_t)WiFi.subnetMask();
  uint32_t me = (uint32_t)WiFi.localIP();
  return mask && (raw & mask) == (me & mask);
}

static void rememberWorkingHost(const IPAddress& ip) {
  uint32_t raw = (uint32_t)ip;
  if (!raw) return;
  if (prefs.getUInt("host", 0) != raw) {
    prefs.putUInt("host", raw);
    Serial.printf("server address remembered: %s\n", ip.toString().c_str());
  }
}

static bool resolveServer(bool force = false) {
  if (serverIpKnown && !force) return true;
  if (WiFi.status() != WL_CONNECTED) return false;
  if (!force && lastResolveAt && (millis() - lastResolveAt) < RESOLVE_RETRY_MS) {
    return serverIpKnown;
  }
  lastResolveAt = millis();

  // MDNS.begin() runs once, in setup and on reconnect. An attempt to restart it
  // here on every lookup — to shake off a stale interface binding after DHCP
  // moved this board — made things worse: after MDNS.end() the querier stopped
  // transmitting altogether. A packet log on the server showed zero queries
  // arriving, where before there had been intermittent ones. Left alone.
  // A pin on this network wins before mDNS is tried at all: a person chose it,
  // and on a campus network, where the server sits on another subnet, the name
  // lookup cannot succeed anyway.
  uint32_t pin = prefs.getUInt("pin", 0);
  if (onOurSubnet(pin)) {
    serverIp = IPAddress(pin);
    serverIpKnown = true;
    serverPinned = true;
    Serial.printf("using pinned server %s\n", serverIp.toString().c_str());
    return true;
  }
  serverPinned = false;
  if (pin && force) {
    Serial.printf("pinned %s is not on this network - looking the server up instead\n",
                  IPAddress(pin).toString().c_str());
  }

  IPAddress found = MDNS.queryHost(SERVER_HOST, 2500);
  if ((uint32_t)found != 0) {
    serverIp = found;
    serverIpKnown = true;
    Serial.printf("mDNS: %s.local -> %s\n", SERVER_HOST, serverIp.toString().c_str());
    return true;
  }

  uint32_t remembered = prefs.getUInt("host", 0);
  if (onOurSubnet(remembered)) {
    serverIp = IPAddress(remembered);
    serverIpKnown = true;
    Serial.printf("mDNS failed; using last working %s\n", serverIp.toString().c_str());
    return true;
  }

  IPAddress fallback;
  if (fallback.fromString(API_HOST) && onOurSubnet((uint32_t)fallback)) {
    serverIp = fallback;
    serverIpKnown = true;
    Serial.printf("mDNS failed; using built-in %s\n", serverIp.toString().c_str());
    return true;
  }

  Serial.println(F("Cannot find the server. Is it running on this network? Or set one with: host <ip>"));
  return false;
}

// A failed POST used to discard the server address unconditionally, which then
// forced a fresh lookup on the next attempt - and MDNS.queryHost blocks for 2.5
// seconds. On a campus network that is doubly wasteful: mDNS is link-local, so
// a coordinator on 10.201.22.x can never resolve a server on 10.201.37.x, and
// the lookup falls back to the very address it just threw away. Each failure
// therefore cost 2.5 blocking seconds and changed nothing, starving the next
// forward and causing the failure to repeat.
//
// An address a person typed with `host <ip>` is a decision, not a guess. Keep
// it through transient errors; only a discovered address is worth re-checking.
static void invalidateServer() {
  if (serverPinned) return;
  serverIpKnown = false;
}

static const uint8_t MAX_NODES = 4;
static const uint16_t ENVELOPE_SLOTS = 50;
// Matches the table units' 1s send rate (was 2s, changed 4 Dec 2026). Each
// slot holds only the newest reading, so forwarding slower than the tables
// send would silently drop every other reading. The server's reply carries the
// LED states, so this is also how often a table's light can change.
static const uint32_t FORWARD_INTERVAL_MS = 1000;
// A node that has said nothing for this long is dropped from the batch, so a
// dead table stops being reported as if it were still sending.
static const uint32_t NODE_STALE_MS = 15000;

// Wire format shared with the table node. Packed so both sides agree on layout
// regardless of compiler padding. 16 + 8 + 2 + 100 = 126 bytes, inside
// ESP-NOW's 250-byte limit.
typedef struct __attribute__((packed)) {
  char     node_id[16];
  char     table_name[8];
  uint16_t raw_adc;
  uint16_t envelope[ENVELOPE_SLOTS];
  // Added 11 Dec 2026. Only tables built with BATTERY_ADS1115 send it (128
  // bytes); the others still send the original 126, read with this as 0.
  uint16_t battery_mv;
} NoisePacket;

// Broadcast back to the zone so nodes know the coordinator is alive. Nodes send
// by broadcast (ESP8266 unicast to an ESP32 is not acknowledged — a known
// interop quirk), so there is no delivery confirmation in that direction; this
// heartbeat is what tells a node its uplink is working.
//
// It also carries the server address. The ESP8266's lwIP resolver does not
// answer ".local" names — verified on core 3.1.2, where hostByName simply
// fails — so a table node cannot do the mDNS lookup itself. This one can, and
// it is already talking to every node in the zone three times a second, so it
// passes the answer along. Nodes then reach the server directly, on their
// fallback path, without any name resolution of their own.
typedef struct __attribute__((packed)) {
  uint32_t magic;
  char     coordinator_id[16];
  uint32_t server_ip;      // network order, 0 when the coordinator has not resolved yet
} CoordHeartbeat;

static const uint32_t HEARTBEAT_MAGIC = 0x534C434FUL;  // "SLCO"

// Tells one table what its indicator should show. Broadcast back to the zone
// after each batch, so the light on a table reflects a decision the server
// made rather than a raw sound level the sensor measured locally.
typedef struct __attribute__((packed)) {
  uint32_t magic;
  char     node_id[16];
  uint8_t  led_state;   // see LedState below
} LedCommand;

static const uint32_t LED_MAGIC = 0x534C4544UL;  // "SLED"

// Kept in sync with the strings the backend stores in devices.led_state.
enum LedState : uint8_t {
  LED_NORMAL = 0,
  LED_WARNING = 1,
  LED_VIOLATION = 2,
  LED_ESCALATION = 3,
  LED_SNOOZED = 4,
};

static uint8_t ledStateFromName(const String& name) {
  if (name == "warning") return LED_WARNING;
  if (name == "violation") return LED_VIOLATION;
  if (name == "escalation") return LED_ESCALATION;
  if (name == "snoozed") return LED_SNOOZED;
  return LED_NORMAL;
}
static const uint32_t HEARTBEAT_INTERVAL_MS = 3000;
static uint8_t broadcastMac[6] = { 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF };
static uint32_t lastHeartbeat = 0;

struct Slot {
  bool        used;
  // A reading arrived and has not been accepted by the server yet. Without
  // this the slot simply held the last packet, and every forward re-sent it:
  // nodes broadcast about every 3 s while this forwards every 2 s, so the same
  // measurement was recorded several times with different timestamps. That is
  // not just duplicate rows — sustained-exceedance confirmation counts
  // consecutive readings over the threshold, so one loud moment repeated a few
  // times looked like continuous noise and could raise a violation that never
  // happened.
  bool        pending;
  uint32_t    receivedAt;
  uint32_t    packets;
  NoisePacket packet;
  // Last LED state the server gave for this table, answered back to the table
  // with each reading it sends (replyTask). Set from loop(), read by the task.
  volatile bool    hasLed;
  volatile uint8_t ledState;
  volatile bool    replyDue;
};

static Slot slots[MAX_NODES];
static String cmdLine;
// Every ESP-NOW frame accepted, including repeats the dedupe discards. Compared
// against a node's own broadcast count, the gap is the packet loss on the link —
// which is not otherwise observable, because a broadcast is unacknowledged.
static uint32_t espnowReceived = 0;
static uint32_t espnowDuplicates = 0;
static uint32_t lastForward = 0;
static uint32_t forwardsOk = 0;
static uint32_t forwardsFailed = 0;

// Answers each table the moment its reading arrives. A task of its own because
// loop() can be busy for most of a second in the HTTPS upload, and by then the
// table has gone back to sampling and cannot hear. Reply over UDP to the
// table's address (acknowledged, retried) and over ESP-NOW as well.
static TaskHandle_t replyTaskHandle = nullptr;

static void wakeReplyTask(int slot) {
  slots[slot].replyDue = true;
  if (replyTaskHandle) xTaskNotifyGive(replyTaskHandle);
}

static void replyTask(void*) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    CoordHeartbeat hb;
    memset(&hb, 0, sizeof(hb));
    hb.magic = HEARTBEAT_MAGIC;
    strncpy(hb.coordinator_id, COORDINATOR_ID, sizeof(hb.coordinator_id) - 1);
    hb.server_ip = (!cloudMode() && serverIpKnown) ? (uint32_t)serverIp : 0;
    for (int i = 0; i < MAX_NODES; i++) {
      if (!slots[i].used || !slots[i].replyDue) continue;
      slots[i].replyDue = false;
      if (slots[i].hasLed) {
        LedCommand cmd;
        memset(&cmd, 0, sizeof(cmd));
        cmd.magic = LED_MAGIC;
        strncpy(cmd.node_id, slots[i].packet.node_id, sizeof(cmd.node_id) - 1);
        cmd.led_state = slots[i].ledState;
        sendToZone((uint8_t*)&cmd, sizeof(cmd));
        esp_now_send(broadcastMac, (uint8_t*)&cmd, sizeof(cmd));
      } else {
        sendToZone((uint8_t*)&hb, sizeof(hb));
      }
    }
  }
}

// Called from the ESP-NOW driver task. Keep it short: copy and return, do all
// real work in loop().
//
// Signature note: ESP32 Arduino core 3.x changed this to take an
// esp_now_recv_info_t*. This project builds against core 2.x, which passes the
// sender MAC directly. If you upgrade the platform and this stops compiling,
// that is why.
static void onReceive(const uint8_t* mac, const uint8_t* data, int len) {
  (void)mac;
  if (len != (int)sizeof(NoisePacket) && len != (int)sizeof(NoisePacket) - (int)sizeof(uint16_t)) {
    Serial.printf("ESP-NOW: ignoring %d byte packet (expected %u)\n", len, (unsigned)sizeof(NoisePacket));
    return;
  }

  espnowReceived++;

  NoisePacket pkt;
  memset(&pkt, 0, sizeof(pkt));   // battery_mv stays 0 for the short packet
  memcpy(&pkt, data, len);
  pkt.node_id[sizeof(pkt.node_id) - 1] = '\0';
  pkt.table_name[sizeof(pkt.table_name) - 1] = '\0';

  // One slot per node: a newer reading replaces the pending one rather than
  // queueing, so a slow uplink cannot make us forward stale data.
  int free_slot = -1;
  for (int i = 0; i < MAX_NODES; i++) {
    if (slots[i].used && strcmp(slots[i].packet.node_id, pkt.node_id) == 0) {
      // Ignore a repeat of the packet already held. ESP-NOW broadcasts are not
      // acknowledged, so the radio retransmits, and the same frame reaches us
      // more than once — every measurement was being stored twice, seconds
      // apart, as though the room had produced the identical reading twice in
      // a row. Comparing the payload is enough: a real second reading differs
      // in at least one envelope slot, because a live microphone never repeats
      // 50 samples exactly.
      if (memcmp(&slots[i].packet.raw_adc, &pkt.raw_adc,
                 sizeof(pkt.raw_adc) + sizeof(pkt.envelope)) == 0) {
        espnowDuplicates++;
        slots[i].receivedAt = millis();   // still proof the node is alive
        return;
      }
      slots[i].packet = pkt;
      slots[i].receivedAt = millis();
      slots[i].pending = true;
      slots[i].packets++;
      wakeReplyTask(i);
      return;
    }
    if (!slots[i].used && free_slot < 0) free_slot = i;
  }

  if (free_slot < 0) {
    Serial.printf("ESP-NOW: no free slot for %s (max %u nodes)\n", pkt.node_id, MAX_NODES);
    return;
  }
  slots[free_slot].used = true;
  slots[free_slot].packet = pkt;
  slots[free_slot].receivedAt = millis();
  slots[free_slot].pending = true;
  slots[free_slot].packets = 1;
  slots[free_slot].hasLed = false;
  wakeReplyTask(free_slot);
  Serial.printf("ESP-NOW: new node %s (%s) in slot %d\n", pkt.node_id, pkt.table_name, free_slot);
}

static void relayLedStates(const String& reply);

static String envelopeJson(const uint16_t* env) {
  String out = "[";
  for (uint16_t i = 0; i < ENVELOPE_SLOTS; i++) {
    if (i) out += ',';
    out += env[i];
  }
  out += ']';
  return out;
}

static void forwardBatch() {
  if (WiFi.status() != WL_CONNECTED) {
    // Say it once, then stay quiet until something changes. Printing on every
    // attempt buried the boot banner and the reason for the failure under tens
    // of thousands of identical lines, which is how a wrong SSID went from a
    // ten-second diagnosis to a long one.
    static uint32_t lastComplaint = 0;
    static bool complained = false;
    uint32_t now = millis();
    if (!complained || now - lastComplaint >= 30000) {
      lastComplaint = now;
      complained = true;
      Serial.printf("Wi-Fi down — batch held (last network \"%s\"). Looking for a known network.\n",
                    currentNetwork.c_str());
    }
    return;
  }

  uint32_t now = millis();
  String readings = "[";
  uint8_t count = 0;

  // Which slots went into this batch, so they can be cleared once the server
  // confirms it stored them.
  int sent[MAX_NODES];
  uint8_t sentCount = 0;

  for (int i = 0; i < MAX_NODES; i++) {
    if (!slots[i].used) continue;
    if (now - slots[i].receivedAt > NODE_STALE_MS) {
      Serial.printf("node %s stale — dropping from batch\n", slots[i].packet.node_id);
      slots[i].used = false;
      slots[i].pending = false;
      continue;
    }
    // Already delivered; wait for the node to send something new rather than
    // reporting the same measurement again under a fresh timestamp.
    if (!slots[i].pending) continue;
    sent[sentCount++] = i;
    if (count) readings += ',';
    readings += String("{\"node_id\":\"") + slots[i].packet.node_id +
                "\",\"table_name\":\"" + slots[i].packet.table_name +
                "\",\"raw_adc\":" + slots[i].packet.raw_adc +
                ",\"envelope\":" + envelopeJson(slots[i].packet.envelope) +
                (slots[i].packet.battery_mv
                   ? String(",\"battery_mv\":") + slots[i].packet.battery_mv : String()) + "}";
    count++;
  }
  readings += ']';

  if (count == 0) return;

  String url;
  if (cloudMode()) {
    if (WiFi.status() != WL_CONNECTED) return;
    if (cloudUrl.startsWith("https://") && !tlsInsecure && !clockValid()) {
      if (!clockStarted) startClock();
      // Readings stay pending, so nothing is lost while the clock is set.
      static uint32_t lastClockNote = 0;
      if (!lastClockNote || millis() - lastClockNote > 10000) {
        lastClockNote = millis();
        Serial.println(F("waiting for the clock (NTP) before HTTPS - readings held"));
      }
      return;
    }
    url = cloudUrl + "/api/noise/readings/batch";
  } else {
    if (!resolveServer()) return;
    url = String("http://") + serverIp.toString() + ":" + String(API_PORT) + "/api/noise/readings/batch";
  }
  const bool useTls = url.startsWith("https://");

  // Static, not local: a fresh WiFiClient per call meant a complete TCP
  // handshake every two seconds. On a quiet home network that is invisible; on
  // a campus channel running at 76% utilisation most handshakes simply died,
  // and the POST came back -1 (connection failed) four times out of five. The
  // payload was never the problem - setting one up was. Keeping the socket
  // alive between forwards removes that per-batch handshake entirely. That
  // matters even more over HTTPS, where a TLS handshake costs about a second.
  static WiFiClient plainClient;
  static HTTPClient http;
  // Recreated, not reconfigured, when `tls` changes: in this framework
  // setInsecure() cannot be undone on the same object, so `tls verify` would
  // otherwise keep skipping the check.
  static WiFiClientSecure* secureClient = nullptr;
  static bool secureIsInsecure = false;
  static String lastUrl;
  if (useTls && (!secureClient || secureIsInsecure != tlsInsecure)) {
    delete secureClient;
    secureClient = new WiFiClientSecure();
    if (tlsInsecure) secureClient->setInsecure();
    else secureClient->setCACert(ROOT_CAS_PEM);
    secureClient->setHandshakeTimeout(10);  // seconds; the default is 120
    secureIsInsecure = tlsInsecure;
  }
  // A kept-alive socket belongs to the old server; never reuse it for a new one.
  if (url != lastUrl) {
    plainClient.stop();
    if (secureClient) secureClient->stop();
    lastUrl = url;
  }
  WiFiClient& client = useTls ? static_cast<WiFiClient&>(*secureClient) : plainClient;

  if (!http.begin(client, url)) {
    Serial.println(F("HTTP begin failed"));
    return;
  }
  http.setReuse(true);
  // Generous enough to ride out a congested channel without stacking up behind
  // the next forward, which comes around every FORWARD_INTERVAL_MS. The
  // internet path (mobile data, TLS) gets more room than the local one.
  http.setConnectTimeout(cloudMode() ? 8000 : 4000);
  http.setTimeout(cloudMode() ? 6000 : 4000);
  http.addHeader(F("Content-Type"), F("application/json"));
  if (sizeof(INGEST_API_KEY) > 1) {
    http.addHeader(F("x-api-key"), INGEST_API_KEY);
  }

  String body = String("{\"coordinator_id\":\"") + COORDINATOR_ID +
                "\",\"building_id\":\"" + BUILDING_ID +
                "\",\"zone\":\"" + ZONE_NAME +
                // Signal and build, so a cased coordinator's health shows on the
                // dashboard without a serial cable.
                "\",\"wifi_rssi\":" + String(WiFi.RSSI()) +
                ",\"firmware\":\"" __DATE__ " " __TIME__ "\"" +
                ",\"readings\":" + readings + "}";

  int code = http.POST(body);
  String reply = (code == 200) ? http.getString() : String();
  http.end();

  if (code == 200) {
    forwardsOk++;
    if (!cloudMode()) rememberWorkingHost(serverIp);
    // Cleared only now. If the POST failed the readings stay pending and go out
    // with the next attempt, so a brief network drop delays data rather than
    // losing it.
    for (uint8_t s = 0; s < sentCount; s++) slots[sent[s]].pending = false;
    Serial.printf("forwarded %u table(s) -> 200\n", count);
    relayLedStates(reply);
  } else {
    forwardsFailed++;
    Serial.printf("forward failed (%d) for %u table(s)\n", code, count);
    if (cloudMode()) {
      // A TLS failure and a dead server both come back as -1; the TLS layer's
      // own message is what tells them apart ("certificate verify failed").
      if (code < 0 && useTls && secureClient) {
        char err[100];
        if (secureClient->lastError(err, sizeof(err)) != 0) {
          Serial.printf("  TLS: %s\n", err);
        }
      }
      if (code == 401) Serial.println(F("  401: INGEST_API_KEY here differs from the server's"));
    } else if (code < 0) {
      // The server has most likely moved; look it up again rather than
      // hammering an address that is no longer answering.
      invalidateServer();
    }
  }
}

// Broadcasts each table's indicator state back to the zone.
//
// Reads only the response's "led" array — a flat list of {"n":id,"s":state}
// with no nesting — and ignores "results", which is rich diagnostic output
// meant for humans. Scanning that instead would mean matching a node to a
// field several objects deep, where one rejected table shifts the alignment
// and a light ends up showing another table's verdict.
static void relayLedStates(const String& reply) {
  int arrayAt = reply.indexOf("\"led\":[");
  if (arrayAt < 0) return;
  arrayAt += 7;
  int arrayEnd = reply.indexOf(']', arrayAt);
  if (arrayEnd < 0) return;

  int pos = arrayAt;
  while (pos < arrayEnd) {
    int nAt = reply.indexOf("\"n\":\"", pos);
    if (nAt < 0 || nAt >= arrayEnd) break;
    nAt += 5;
    int nEnd = reply.indexOf('"', nAt);
    if (nEnd < 0 || nEnd > arrayEnd) break;

    int sAt = reply.indexOf("\"s\":\"", nEnd);
    if (sAt < 0 || sAt >= arrayEnd) break;
    sAt += 5;
    int sEnd = reply.indexOf('"', sAt);
    if (sEnd < 0 || sEnd > arrayEnd) break;

    String nodeId = reply.substring(nAt, nEnd);
    String state = reply.substring(sAt, sEnd);

    LedCommand cmd;
    memset(&cmd, 0, sizeof(cmd));
    cmd.magic = LED_MAGIC;
    strncpy(cmd.node_id, nodeId.c_str(), sizeof(cmd.node_id) - 1);
    cmd.led_state = ledStateFromName(state);
    esp_now_send(broadcastMac, (uint8_t*)&cmd, sizeof(cmd));
    for (int i = 0; i < MAX_NODES; i++) {
      if (slots[i].used && nodeId == slots[i].packet.node_id) {
        slots[i].ledState = cmd.led_state;
        slots[i].hasLed = true;
      }
    }

    Serial.printf("  led %s -> %s\n", nodeId.c_str(), state.c_str());
    pos = sEnd;
  }
}

static void printStatus() {
  Serial.println(F("--- coordinator status ---"));
  Serial.printf("id=%s building=%s zone=%s\n", COORDINATOR_ID, BUILDING_ID, ZONE_NAME);
  Serial.printf("wifi=%s ip=%s channel=%d\n",
                WiFi.status() == WL_CONNECTED ? "connected" : "down",
                WiFi.localIP().toString().c_str(), WiFi.channel());
  Serial.print(F("MAC (give this to the table nodes): "));
  Serial.println(WiFi.macAddress());
  Serial.printf("zone Wi-Fi \"%s\": %u table unit(s) joined\n",
                ZONE_AP_SSID, (unsigned)WiFi.softAPgetStationNum());
  Serial.printf("zone UDP sent ok=%lu failed=%lu\n", (unsigned long)zoneUdpOk, (unsigned long)zoneUdpFail);
  if (cloudMode()) {
    Serial.printf("server: cloud %s  certificate=%s  clock=%s\n", cloudUrl.c_str(),
                  tlsInsecure ? "NOT CHECKED" : "checked",
                  clockValid() ? "set" : "not set");
  } else {
    Serial.printf("server: local %s\n",
                  serverIpKnown ? serverIp.toString().c_str() : "(not resolved)");
  }
  Serial.printf("forwards ok=%lu failed=%lu\n",
                (unsigned long)forwardsOk, (unsigned long)forwardsFailed);
  // Compare "frames heard" against a node's own "readings broadcast" (its
  // `espnow` command) to see how much of the link is being lost.
  Serial.printf("esp-now frames heard=%lu  of those repeats=%lu\n",
                (unsigned long)espnowReceived, (unsigned long)espnowDuplicates);

  uint8_t active = 0;
  for (int i = 0; i < MAX_NODES; i++) {
    if (!slots[i].used) continue;
    active++;
    Serial.printf("  slot %d: %-14s table=%-6s raw=%u packets=%lu last=%lums ago\n",
                  i, slots[i].packet.node_id, slots[i].packet.table_name,
                  slots[i].packet.raw_adc, (unsigned long)slots[i].packets,
                  (unsigned long)(millis() - slots[i].receivedAt));
  }
  if (!active) {
    Serial.println(F("  no nodes heard from yet."));
    Serial.println(F("  Check the node has this MAC and is on the same channel."));
  }
}

static void applyCommand(String raw) {
  raw.trim();
  if (!raw.length()) return;
  // Commands are matched case-insensitively, but arguments are not folded:
  // an SSID and a passphrase are case-sensitive, and lowercasing them here
  // stored credentials ("ers" for a network called "Ers") that could never
  // authenticate. Match on `line`, read arguments from `raw`.
  String line = raw;
  line.toLowerCase();

  if (line == "setup") {
    runSetupMode("serial command");   // never returns
  } else if (line == "help") {
    Serial.println(F("commands: status | mac | channel | wifi | host | tls | send | setup"));
  } else if (line == "status") {
    printStatus();
  } else if (line == "mac") {
    Serial.print(F("coordinator MAC: "));
    Serial.println(WiFi.macAddress());
    Serial.println(F("Put this in the table node's secrets.h as COORDINATOR_MAC."));
  } else if (line == "channel") {
    Serial.printf("Wi-Fi channel: %d\n", WiFi.channel());
    Serial.println(F("Table nodes must transmit ESP-NOW on this channel."));
  } else if (line.startsWith("wifi")) {
    String arg = raw.substring(4);   // raw, so the SSID keeps its capitals
    arg.trim();
    String argLower = arg;
    argLower.toLowerCase();
    if (!arg.length()) {
      if (WiFi.status() == WL_CONNECTED) {
        Serial.printf("connected to \"%s\", IP=%s RSSI=%d dBm ch=%d\n",
                      WiFi.SSID().c_str(), WiFi.localIP().toString().c_str(),
                      WiFi.RSSI(), WiFi.channel());
        Serial.println(F("Table nodes must send ESP-NOW on that channel."));
      } else {
        Serial.println(F("not connected"));
      }
      printKnownNetworks();
      Serial.println(F("usage: wifi \"Some SSID\" [password] | wifi forget \"SSID\" | wifi clear"));
    } else if (argLower == "clear") {
      String none[MAX_SAVED], nopass[MAX_SAVED];
      writeSaved(none, nopass);
      Serial.println(F("saved networks cleared - built-in ones remain"));
      connectBestKnown();
    } else if (argLower.startsWith("forget")) {
      String ssid, unused;
      if (!parseCredentials(arg.substring(6), ssid, unused)) {
        Serial.println(F("usage: wifi forget \"SSID\""));
      } else if (forgetSaved(ssid)) {
        Serial.printf("forgot \"%s\"\n", ssid.c_str());
      } else {
        Serial.printf("\"%s\" is not saved on this device (built-in networks cannot be forgotten)\n",
                      ssid.c_str());
      }
    } else {
      String ssid, pass;
      if (!parseCredentials(arg, ssid, pass)) {
        Serial.println(F("usage: wifi \"Some SSID\" [password]"));
      } else {
        addSaved(ssid, pass);
        Serial.printf("saved \"%s\" (%s), joining it now...\n",
                      ssid.c_str(), pass.length() ? "with password" : "open network");
        WiFi.disconnect();
        joinNetwork(ssid, pass);
      }
    }
  } else if (line == "send") {
    forwardBatch();
  } else if (line.startsWith("tls")) {
    String arg = line.substring(3);
    arg.trim();
    if (arg == "insecure") {
      tlsInsecure = true;
      prefs.putBool("tlsoff", true);
      Serial.println(F("WARNING: certificate checking is OFF. Emergency use only -"));
      Serial.println(F("the coordinator no longer verifies who it is talking to. 'tls verify' to undo."));
    } else if (arg == "verify") {
      tlsInsecure = false;
      prefs.putBool("tlsoff", false);
      Serial.println(F("certificate checking ON (built-in root certificates)"));
    } else {
      Serial.printf("certificate checking: %s\n", tlsInsecure ? "OFF (tls insecure)" : "on");
      Serial.println(F("usage: tls verify | tls insecure"));
    }
  } else if (line.startsWith("host")) {
    // From raw, not line: a URL is kept as typed.
    String arg = raw.substring(4);
    arg.trim();
    String argLower = arg;
    argLower.toLowerCase();
    if (!arg.length()) {
      Serial.printf("mode        : %s\n", cloudMode() ? "CLOUD" : "local network");
      if (cloudMode()) {
        Serial.printf("cloud server: %s\n", cloudUrl.c_str());
        Serial.printf("certificate : %s\n",
                      tlsInsecure ? "NOT CHECKED (tls insecure)" : "checked against built-in roots");
        Serial.printf("clock       : %s\n", clockValid() ? "set" : "not set yet (HTTPS waits for it)");
        Serial.println(F("('host auto' or 'host <ip>' returns to local mode)"));
        return;
      }
      Serial.printf("looking for : %s.local\n", SERVER_HOST);
      Serial.printf("using now   : %s\n",
                    serverIpKnown ? serverIp.toString().c_str() : "(not resolved)");
      uint32_t p = prefs.getUInt("pin", 0);
      Serial.printf("pinned      : %s%s\n", p ? IPAddress(p).toString().c_str() : "(none)",
                    p && !onOurSubnet(p) ? "  (not this network - ignored)" : "");
      uint32_t r = prefs.getUInt("host", 0);
      Serial.printf("last working: %s\n", r ? IPAddress(r).toString().c_str() : "(none)");
      Serial.printf("built-in    : %s:%d\n", API_HOST, API_PORT);
    } else if (argLower.startsWith("https://") || argLower.startsWith("http://")) {
      cloudUrl = normaliseUrl(arg);
      prefs.putString("url", cloudUrl);
      Serial.printf("CLOUD mode: posting to %s/api/noise/readings/batch\n", cloudUrl.c_str());
      Serial.println(F("(survives reboot; 'host auto' returns to local mode)"));
      if (argLower.startsWith("http://")) {
        Serial.println(F("warning: http:// is not encrypted - the API key crosses the internet in clear text"));
      }
      if (!clockValid()) startClock();
    } else if (argLower == "auto") {
      cloudUrl = "";
      prefs.putString("url", "");   // local chosen on purpose
      prefs.remove("pin");
      prefs.remove("host");
      serverIpKnown = false;
      serverPinned = false;
      Serial.println(F("local mode - will resolve by name again"));
      resolveServer(true);
    } else {
      IPAddress manual;
      if (manual.fromString(arg)) {
        cloudUrl = "";
        prefs.putString("url", "");   // pinning a local server means local mode
        serverIp = manual;
        serverIpKnown = true;
        serverPinned = true;
        prefs.putUInt("pin", (uint32_t)manual);
        Serial.printf("server pinned to %s on this network (survives reboot; 'host auto' to undo)\n",
                      manual.toString().c_str());
      } else {
        Serial.println(F("usage: host https://your-app.up.railway.app | host 192.168.1.50 | host auto"));
      }
    }
  } else {
    Serial.println(F("unknown command, type help"));
  }
}

static void handleSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (cmdLine.length()) { applyCommand(cmdLine); cmdLine = ""; }
    // 160, not 64: `host https://<project>-production.up.railway.app` alone
    // runs past 64 characters, and a truncated URL fails like a dead server.
    } else if (isprint((int)c) && cmdLine.length() < 160) {
      cmdLine += c;
    }
  }
}

// ---- Setup mode: Wi-Fi from a phone ----
//
// Same idea as the table unit's: the coordinator becomes its own Wi-Fi network,
// "Silencio-<coordinator id>", and any page a phone opens on it is the setup
// page - choose the network, type the password, save. Opened by three quick
// power cycles, the `setup` serial command, or on its own when no network has
// joined for SETUP_AUTO_AFTER_MS (a coordinator without Wi-Fi does nothing
// useful, and a cased one cannot be reached any other way). Ends by restarting.
#ifndef SETUP_AP_PASSWORD
#define SETUP_AP_PASSWORD "silencio-setup"   // override in secrets.h; 8+ characters
#endif
#ifndef STATUS_LED_PIN
#define STATUS_LED_PIN 2                     // the DevKit's on-board blue LED
#endif
static const uint32_t BOOT_WINDOW_MS = 10000;
static const uint8_t BOOTS_FOR_SETUP = 3;
static const uint32_t SETUP_TIMEOUT_MS = 10UL * 60UL * 1000UL;
static const uint32_t SETUP_AUTO_AFTER_MS = 3UL * 60UL * 1000UL;

static String htmlEscape(const String& in) {
  String out;
  for (size_t i = 0; i < in.length(); i++) {
    char c = in[i];
    if (c == '<') out += "&lt;";
    else if (c == '>') out += "&gt;";
    else if (c == '&') out += "&amp;";
    else if (c == '"') out += "&quot;";
    else out += c;
  }
  return out;
}

static void runSetupMode(const char* why) {
  Serial.printf("SETUP MODE (%s): join Wi-Fi \"Silencio-%s\" from a phone\n", why, COORDINATOR_ID);
  WiFi.disconnect();
  WiFi.mode(WIFI_AP_STA);
  String apName = String("Silencio-") + COORDINATOR_ID;
  WiFi.softAP(apName.c_str(), SETUP_AP_PASSWORD);
  IPAddress apIp = WiFi.softAPIP();
  pinMode(STATUS_LED_PIN, OUTPUT);

  DNSServer dns;
  dns.start(53, "*", apIp);
  WebServer web(80);
  bool saved = false;
  String savedName;

  web.on("/", HTTP_GET, [&]() {
    int n = WiFi.scanNetworks();
    String page;
    page.reserve(3500);
    page += "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
            "<title>Silencio setup</title><style>body{font-family:sans-serif;margin:20px;max-width:420px}"
            "input,select,button{font-size:17px;width:100%;padding:9px;margin:6px 0 14px;box-sizing:border-box}"
            "button{background:#1d4ed8;color:#fff;border:0;border-radius:8px}.k{color:#666;font-size:14px}</style>";
    page += "<h2>Silencio coordinator</h2><p class=k>";
    page += COORDINATOR_ID;
    page += " &middot; firmware built " __DATE__ "<br>Server: ";
    page += htmlEscape(cloudMode() ? cloudUrl : String("local network"));
    page += "</p><p><b>Tables heard in the last minute:</b> ";
    bool any = false;
    for (int i = 0; i < MAX_NODES; i++) {
      if (!slots[i].used || millis() - slots[i].receivedAt > 60000) continue;
      page += htmlEscape(slots[i].packet.table_name);
      page += " ";
      any = true;
    }
    if (!any) page += "none yet";
    page += "</p><h3>Wi-Fi network (needs internet)</h3><form method=post action=/save>"
            "<label>Network (2.4 GHz only)</label><select name=pick>";
    for (int i = 0; i < n; i++) {
      String e = htmlEscape(WiFi.SSID(i));
      if (!e.length()) continue;
      page += "<option value=\"" + e + "\">" + e + " (" + String(WiFi.RSSI(i)) + " dBm, ch " +
              String(WiFi.channel(i)) + ")</option>";
    }
    page += "<option value=''>Other (type below)</option></select>"
            "<label>Or type the name</label><input name=ssid maxlength=32 autocomplete=off>"
            "<label>Password</label><input name=pass type=password maxlength=64>"
            "<button>Save and restart</button></form>"
            "<p class=k>Table units find the coordinator by itself on the new channel; "
            "give them the same network too (their own setup page) so they rejoin quickly.</p>"
            "<p class=k>Saved networks: ";
    for (uint8_t i = 0; i < MAX_SAVED; i++) {
      if (!savedSsid(i).length()) continue;
      page += htmlEscape(savedSsid(i)) + "; ";
    }
    page += "</p>";
    WiFi.scanDelete();
    web.send(200, "text/html", page);
  });

  web.on("/save", HTTP_POST, [&]() {
    String ssid = web.arg("ssid");
    ssid.trim();
    if (!ssid.length()) ssid = web.arg("pick");
    String pass = web.arg("pass");
    if (!ssid.length() || ssid.length() > 32 || pass.length() > 64 ||
        (pass.length() > 0 && pass.length() < 8)) {
      web.send(400, "text/html", "<meta name=viewport content='width=device-width'>"
               "<p>Check the network name, and that the password is 8 to 64 characters "
               "(or empty for an open network). <a href=/>Back</a></p>");
      return;
    }
    addSaved(ssid, pass);
    saved = true;
    savedName = ssid;
    web.send(200, "text/html", "<meta name=viewport content='width=device-width'><h3>Saved</h3>"
             "<p>The coordinator restarts now and joins " + htmlEscape(ssid) + ".</p>");
  });

  web.onNotFound([&]() {
    web.sendHeader("Location", String("http://") + apIp.toString() + "/");
    web.send(302, "text/plain", "");
  });
  web.begin();

  uint32_t started = millis();
  uint32_t savedAt = 0;
  uint32_t lastNote = millis();
  while (millis() - started < SETUP_TIMEOUT_MS) {
    dns.processNextRequest();
    web.handleClient();
    if (millis() - lastNote > 15000) {
      lastNote = millis();
      Serial.printf("setup mode: waiting for a phone on \"Silencio-%s\" (%lus left)\n", COORDINATOR_ID,
                    (unsigned long)((SETUP_TIMEOUT_MS - (millis() - started)) / 1000));
    }
    digitalWrite(STATUS_LED_PIN, (millis() % 500) < 250 ? HIGH : LOW);   // fast blink = setup
    if (saved && !savedAt) {
      savedAt = millis();
      Serial.printf("setup: saved \"%s\", restarting\n", savedName.c_str());
    }
    if (savedAt && millis() - savedAt > 2500) break;
    delay(5);
  }
  if (!saved) Serial.println(F("setup: timed out, restarting"));
  ESP.restart();
}

static bool quickBootsSaySetup() {
  // Only a real power-on counts, not a crash, brown-out, watchdog, software
  // restart or the reset a serial port or flasher gives (see the table unit).
  if (esp_reset_reason() != ESP_RST_POWERON) {
    if (prefs.getUChar("boots", 0)) prefs.putUChar("boots", 0);
    return false;
  }
  uint8_t count = prefs.getUChar("boots", 0) + 1;
  bool enter = count >= BOOTS_FOR_SETUP;
  prefs.putUChar("boots", enter ? 0 : count);
  return enter;
}

// Clears the quick-boot count once up for BOOT_WINDOW_MS, and opens setup mode
// if Wi-Fi has not joined for SETUP_AUTO_AFTER_MS since start.
static void setupModeWatch() {
  static bool cleared = false;
  if (!cleared && millis() >= BOOT_WINDOW_MS) {
    cleared = true;
    prefs.putUChar("boots", 0);
  }
  static bool everJoined = false;
  if (WiFi.status() == WL_CONNECTED) everJoined = true;
  if (!everJoined && millis() > SETUP_AUTO_AFTER_MS) runSetupMode("no Wi-Fi for 3 min");
}

void setup() {
  Serial.begin(115200);
  delay(200);
  prefs.begin("silencio", false);
  loadSaved();
  if (quickBootsSaySetup()) runSetupMode("3 quick power cycles");   // never returns
  Serial.println();
  Serial.println(F("SILENCIO zone coordinator"));
  Serial.printf("id=%s building=%s zone=%s\n", COORDINATOR_ID, BUILDING_ID, ZONE_NAME);

  // Station (to reach the server) plus the zone's own access point (for the
  // table units, see ZONE_AP_SSID). ESP-NOW rides on the same radio, so the
  // channel is dictated by the access point the station joins; the zone
  // network moves to that channel with it, and its tables follow.
  WiFi.mode(WIFI_AP_STA);
  if (WiFi.softAP(ZONE_AP_SSID, ZONE_AP_PASSWORD, 1, 0, ZONE_AP_MAX_TABLES)) {
    Serial.printf("zone Wi-Fi \"%s\" open for table units\n", ZONE_AP_SSID);
  } else {
    Serial.println(F("zone Wi-Fi failed to start - tables must share another network"));
  }
  // Modem sleep must be off. A station associated with an access point powers
  // the radio down between beacons; ESP-NOW frames arriving in those gaps are
  // never heard, so the sender gets no acknowledgement and every send "fails".
  // This is the usual reason ESP-NOW appears broken alongside Wi-Fi.
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  loadCloudSettings();
  if (cloudMode()) {
    Serial.printf("server: CLOUD %s\n", cloudUrl.c_str());
    if (tlsInsecure) {
      Serial.println(F("WARNING: certificate checking is OFF (tls insecure). 'tls verify' to turn it on."));
    }
  } else {
    Serial.println(F("server: local network (mDNS / pinned address)"));
  }
  loadSaved();
  migrateSingleNetwork();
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
    Serial.printf("Wi-Fi OK, IP=%s channel=%d\n",
                  WiFi.localIP().toString().c_str(), WiFi.channel());
    startClock();   // cheap, and ready before the first HTTPS forward
    if (MDNS.begin(COORDINATOR_ID)) {
      Serial.printf("mDNS started, looking for %s.local\n", SERVER_HOST);
    } else {
      Serial.println(F("mDNS failed to start — falling back to stored/built-in address."));
    }
    if (!cloudMode()) resolveServer(true);
  } else {
    Serial.println(F("Wi-Fi failed — will keep retrying. ESP-NOW still active."));
  }

  if (esp_now_init() != ESP_OK) {
    Serial.println(F("ESP-NOW init FAILED — restarting"));
    delay(2000);
    ESP.restart();
  }
  // Before the receive callback, so the first reading already gets an answer.
  // Core 0 with the Wi-Fi stack; loop() runs on core 1.
  if (!replyTaskHandle) xTaskCreatePinnedToCore(replyTask, "zoneReply", 4096, nullptr, 5, &replyTaskHandle, 0);
  esp_now_register_recv_cb(onReceive);

  // Needed before broadcasting the heartbeat.
  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, broadcastMac, 6);
  peer.channel = 0;      // follow the current channel
  peer.encrypt = false;
  if (esp_now_add_peer(&peer) != ESP_OK) {
    Serial.println(F("ESP-NOW: could not add broadcast peer — heartbeat disabled"));
  }

  Serial.println(F("--------------------------------------------------"));
  Serial.print(F("Coordinator MAC : "));
  Serial.println(WiFi.macAddress());
  Serial.printf("Wi-Fi channel   : %d\n", WiFi.channel());
  Serial.println(F("Put that MAC in the table node's secrets.h, and make sure"));
  Serial.println(F("the node transmits on the same channel."));
  Serial.println(F("--------------------------------------------------"));
  Serial.println(F("type help for commands"));
}

static void sendHeartbeat() {
  CoordHeartbeat hb;
  memset(&hb, 0, sizeof(hb));
  hb.magic = HEARTBEAT_MAGIC;
  strncpy(hb.coordinator_id, COORDINATOR_ID, sizeof(hb.coordinator_id) - 1);
  // Share whatever address we resolved, so nodes can reach the server on their
  // own if this coordinator later goes down. Not in cloud mode: nodes post
  // plain HTTP to an IP, which a cloud host cannot take, and 0 tells them to
  // keep what they had.
  hb.server_ip = (!cloudMode() && serverIpKnown) ? (uint32_t)serverIp : 0;
  // Sent twice, for the same reason readings are sent three times: an
  // unacknowledged broadcast on this link arrives roughly one time in five.
  // A node that misses too many of these concludes the coordinator has died
  // and starts posting readings directly as well, storing each one twice.
  // Nodes ignore the repeat — a heartbeat only refreshes a timestamp.
  esp_now_send(broadcastMac, (uint8_t*)&hb, sizeof(hb));
  delay(20);
  esp_now_send(broadcastMac, (uint8_t*)&hb, sizeof(hb));
}

// Setup says "will keep retrying" — this is what makes that true.
//
// It was not true before: setup() gave Wi-Fi 20 seconds and, if that failed,
// dropped into the loop and never tried again. WiFi.setAutoReconnect only
// re-establishes a connection that once existed, so a coordinator that boots
// before the router is ready, or with a stale SSID, stays dead until somebody
// notices and power-cycles it. That is a bad failure for a device mounted in a
// ceiling, and a worse one during a demo.
static void retryWifiIfDown() {
  static uint32_t lastAttempt = 0;
  static bool wasConnected = false;

  if (WiFi.status() == WL_CONNECTED) {
    if (!wasConnected) {
      wasConnected = true;
      Serial.printf("Wi-Fi reconnected to \"%s\", IP=%s channel=%d\n",
                    WiFi.SSID().c_str(), WiFi.localIP().toString().c_str(), WiFi.channel());
      // A new association may mean a new network, so re-resolve rather than
      // trusting an address learned on the previous one.
      MDNS.begin(COORDINATOR_ID);
      startClock();
      if (!cloudMode()) resolveServer(true);
    }
    return;
  }

  uint32_t now = millis();
  // Just dropped: give the driver's own auto-reconnect a turn first. It is
  // quicker than a scan when the same network comes straight back.
  if (wasConnected) {
    wasConnected = false;
    lastAttempt = now;
    return;
  }
  if (lastAttempt && now - lastAttempt < 15000) return;
  lastAttempt = now;
  // Rescan rather than retrying the same network: if the kit has been carried
  // somewhere else, the network that used to be here is not coming back.
  connectBestKnown();
}

void loop() {
  handleSerial();
  setupModeWatch();

  uint32_t now = millis();

  retryWifiIfDown();

  if (now - lastHeartbeat >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeat = now;
    sendHeartbeat();
  }

  if (now - lastForward >= FORWARD_INTERVAL_MS) {
    lastForward = now;
    forwardBatch();
  }
}
