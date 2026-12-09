#pragma once

// Copy this file to secrets.h and fill it in. secrets.h is gitignored.

// The coordinator is the only device in the zone that needs campus Wi-Fi.
#define WIFI_SSID       ""
#define WIFI_PASSWORD   ""

// Every network this device may join. At boot, and whenever Wi-Fi drops, it
// scans and joins the strongest of these in range, so moving between networks
// needs no serial command. Add more at runtime with: wifi "SSID" password
// If omitted, WIFI_SSID / WIFI_PASSWORD above is the only built-in network.
// #define WIFI_NETWORKS { { "HomeWiFi", "secret" }, { "PhoneHotspot", "secret" } }

// Where the Silencio backend is reachable.
// Resolved by mDNS at runtime; must match MDNS_HOSTNAME in the backend .env.
#define SERVER_HOST     "silencio"

// Cloud backend (optional). When set, the coordinator posts here over HTTPS
// instead of looking for a server on the local network. Usually left out and
// set at runtime instead with:  host https://your-app.up.railway.app
// #define SERVER_URL      "https://your-app.up.railway.app"

// Only used if the name cannot be resolved and nothing is remembered.
#define API_HOST        "192.168.1.103"
#define API_PORT        4000

// Must match INGEST_API_KEY in the backend .env. Leave empty if unset.
#define INGEST_API_KEY  ""

// Identity of this coordinator. One per zone.
#define COORDINATOR_ID  "CO-B1-SILENT"
#define BUILDING_ID     "B1"
#define ZONE_NAME       "Silent Study"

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
