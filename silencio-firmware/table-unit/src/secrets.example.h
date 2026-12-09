#pragma once

// Copy this file to secrets.h and fill in the real values.
// secrets.h is gitignored — never commit credentials.

// Leave WIFI_SSID empty ("") to build a bench unit that runs without a network.
#define WIFI_SSID       ""
#define WIFI_PASSWORD   ""

// Every network this device may join. At boot, and whenever Wi-Fi drops, it
// scans and joins the strongest of these in range, so moving between networks
// needs no serial command. Add more at runtime with: wifi "SSID" password
// If omitted, WIFI_SSID / WIFI_PASSWORD above is the only built-in network.
// #define WIFI_NETWORKS { { "HomeWiFi", "secret" }, { "PhoneHotspot", "secret" } }

// Where the Silencio backend is reachable from the node.
// Resolved by mDNS at runtime; must match MDNS_HOSTNAME in the backend .env.
#define SERVER_HOST     "silencio"

// Only used if the name cannot be resolved and nothing is remembered.
#define API_HOST        "192.168.1.103"
#define API_PORT        4000

// Must match INGEST_API_KEY in the backend .env. Leave empty if the backend
// does not set one (bench setups only).
#define INGEST_API_KEY  ""

// Identity of this particular table unit. One build per node.
#ifndef NODE_ID
#define NODE_ID         "ND-B1-01"
#endif
#define BUILDING_ID     "B1"
#ifndef TABLE_NAME
#define TABLE_NAME      "T-01"
#endif

// MAC address of this zone's ESP32 coordinator. Run `mac` on the coordinator's
// serial console to get it. All zeros = no coordinator, post directly over Wi-Fi.
#define COORDINATOR_MAC { 0x00, 0x00, 0x00, 0x00, 0x00, 0x00 }

// Password for the unit's own setup Wi-Fi ("Silencio-<name>"), opened by three
// quick power cycles or the `setup` serial command. 8+ characters. Without this
// line the firmware uses "silencio-setup", which is public in this repo, so set
// your own before the units go into their casings.
// #define SETUP_AP_PASSWORD "choose-your-own"

// The coordinator's own Wi-Fi network, which the table units join (it is always
// on the coordinator's channel). Must be the same in BOTH secrets.h files.
// Without these lines the firmware uses "Silencio-Zone" / "silencio-zone",
// which is public in this repo, so set your own before deployment. 8+ characters.
// #define ZONE_AP_SSID     "Silencio-Zone"
// #define ZONE_AP_PASSWORD "choose-your-own"
