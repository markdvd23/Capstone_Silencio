# SILENCIO

**IoT conversational noise detection and location alert system for the T.I.P. QC Library**

## Overview

Noise in academic libraries is still managed by hand: librarians walk the floor,
react to complaints, and often cannot tell which table a conversation is coming
from. SILENCIO automates that work for group study tables.

A sensor node sits on each table and listens to how loud the table is. A local
server decides whether the sound is a sustained **conversation** (not a cough, a
dropped book, or music), and if so it lights the table's LED red and shows a
location-specific alert on the librarian's dashboard, naming the exact table.

SILENCIO does **not** record audio. Each node sends only loudness values; speech
cannot be reconstructed from them. The system detects *that* people are talking,
never *what* they say.

How it works:

1. **Table unit** (ESP8266 + MAX9814 microphone) samples sound and sends a
   loudness reading with a one-second loudness envelope every two seconds.
2. **Zone coordinator** (ESP32) collects readings from up to four table units
   over ESP-NOW and forwards them to the server in batches over HTTP.
3. **Backend** (Node.js/Express + PostgreSQL) calibrates each reading, classifies
   speech, confirms sustained conversation, and sends the LED state back.
4. **Dashboard** (React) shows every table live, raises alerts, and keeps
   analytics and reports for library staff.

## System architecture

```mermaid
flowchart LR
    subgraph FW["silencio-firmware"]
        TU["Table unit<br/>ESP8266 + MAX9814 + RGB LED"]
        ZC["Zone coordinator<br/>ESP32"]
    end
    subgraph BE["silencio-backend"]
        API["Node.js / Express<br/>REST API · noise pipeline"]
        DB[("PostgreSQL")]
    end
    DASH["silencio-dashboard<br/>React (Vite)"]
    SMTP["SMTP email<br/>(optional)"]

    TU -- "ESP-NOW: readings" --> ZC
    ZC -- "ESP-NOW: LED state" --> TU
    ZC -- "HTTP POST over Wi-Fi<br/>(server found via mDNS silencio.local)" --> API
    API -- "LED state in reply" --> ZC
    API <--> DB
    DASH -- "REST API, refreshed every 2 s<br/>(JWT sign-in)" --> API
    API -.-> SMTP
```

- The table unit and coordinator talk over **ESP-NOW**, so only the coordinator
  joins the Wi-Fi network. A table unit can also post directly to the server
  over HTTP when no coordinator is present.
- Devices find the server by name through **mDNS** (`silencio.local`), or by an
  address set over the serial console (`host <ip>`).
- Device uploads are authenticated with a shared `x-api-key`
  (`INGEST_API_KEY`); dashboard users sign in with JWT and optional TOTP
  two-factor authentication.

## Features

**Noise pipeline and classification** (`silencio-backend/noisePipeline.js`)
- Per-node calibration from raw ADC to dBA: `dBA = offset + 20·log10(raw / gain)`.
- Configurable moving-average filter.
- Speech classifier: checks each one-second loudness envelope for the rhythm of
  syllables (modulation depth and energy in the 3–8 Hz band), so steady noise,
  music, and single impacts are rejected.
- Room-adaptive limit: the 10th percentile of the table's last 10 minutes plus
  5 dB, kept between the floor set in Settings (37 dBA in the deployed
  configuration) and 49 dBA.
- Sustained-exceedance confirmation: at least two speech readings above the
  limit spanning 1.5 seconds before a violation is raised.
- Accuracy is measured with k-fold cross-validation on labelled samples
  (`silencio-backend/evaluation.js`).

**RGB LED alert states** (`silencio-firmware/table-unit`)

| Colour | Meaning |
|---|---|
| Green | Quiet (shown only while the server's verdict is fresh) |
| Yellow | Warning: louder than the room. Set by the table unit itself within a fraction of a second, using a trigger that mirrors the server's room-adaptive limit |
| Red | Violation: the server confirmed a sustained conversation. Clears about 10 seconds after talking stops (`LED_LIVE_SECONDS`) |
| Flashing red | Escalated alert |
| Blue pulse | Alerts for the table are snoozed by staff |

**Alerts and escalation**
- Location-specific alerts naming the building, zone, and table.
- One alert per continuous episode of conversation.
- Escalation to high priority when an alert is left unaddressed for five
  minutes, or when a table records a third violation while earlier alerts are
  still open.
- In-app notifications, plus email for new and escalated alerts when SMTP is
  configured.
- Staff record an outcome when resolving an alert, which feeds the false-alarm
  rate.

**Dashboard** (`silencio-dashboard/src/pages`)
- **Live Monitor**: every table's current reading, status, and quiet limit;
  acknowledge, resolve, snooze, or log an incident.
- **Floor Map**: colour-coded tables per floor with live readings.
- **Alerts**, **Analytics** (violations by hour, day, and table; detection and
  false-alarm rates), and **Reports** (PDF and CSV export).
- **Devices**, **Locations** (buildings and floors), **Users**, and **Settings**
  (threshold, sensitivity, email status, admin activity log).
- **Profile** with TOTP two-factor authentication.
- Two roles: Library Admin (all modules) and Staff (Live Monitor, Floor Map,
  Alerts, and Profile, limited to their assigned building).
- Devices that stop reporting are marked offline after 60 seconds.

## Hardware

| Part | Role |
|---|---|
| ESP8266 NodeMCU (ESP-12E) | Table unit processor |
| MAX9814 microphone amplifier | Sound sensor (40 dB gain) |
| Common-cathode RGB LED + resistors | Table status indicator |
| ESP32 DevKit | Zone coordinator (no microphone) |

The 18650 battery with a TP4056 charging module is the planned power supply;
the current prototype runs on USB power.

**MAX9814 wiring** (connect by the pin labels printed on the module)

| MAX9814 | ESP8266 |
|---|---|
| VDD | 3V |
| GND | G |
| OUT | A0 |
| GAIN | 3V (fixes the gain at 40 dB) |

**RGB LED wiring**

| RGB LED leg | Through | ESP8266 pin |
|---|---|---|
| Red | 220 Ω | D1 |
| Green | 100 Ω | D2 |
| Blue | 100 Ω | D5 |
| Common (longest leg) | — | G |

For a common-anode LED, set `RGB_COMMON_ANODE` to `1` in the table-unit
firmware and connect the common leg to 3V instead.

> Keep table units out of the airflow of fans and air-conditioning vents.
> Moving air across the microphone mimics the rhythm of speech and causes false
> detections.

## Tech stack

| Layer | Technologies |
|---|---|
| Backend | Node.js 18+ (ES modules), Express 5, PostgreSQL (`pg`), bcrypt, jsonwebtoken, otplib, qrcode, Nodemailer, cors, dotenv |
| Dashboard | React 18, React Router 6, Recharts, jsPDF with jspdf-autotable, react-google-recaptcha, Vite, ESLint |
| Firmware | PlatformIO with the Arduino framework: `espressif8266` (`esp12e`) for table units and `espressif32` (`esp32dev`) for the coordinator; ESP-NOW, Wi-Fi, HTTP, mDNS |
| Database | PostgreSQL 18 |

## Repository structure

```
Capstone_Silencio/
├── silencio-backend/     Express API, noise pipeline, classifier, alerts, email, auth
│   ├── tools/            Diagnostic and calibration scripts (device status, sensor checks, tuning)
│   ├── schema.sql        Database schema
│   └── .env.example      Template for the backend's environment settings
├── silencio-dashboard/   React dashboard for library admins and staff
├── silencio-firmware/
│   ├── table-unit/       ESP8266 table unit: microphone sampling, RGB LED, ESP-NOW
│   └── zone-coordinator/ ESP32 coordinator: ESP-NOW to HTTP relay
├── SETUP.md              Full setup guide for a new machine
├── DEMO-RUNBOOK.md       Demonstration script, checklist, and troubleshooting
├── docs/HANDOFF.md       Current status, open issues, next steps
├── eval-tools/           Generators for the Capstone 2 evaluation forms (.docx and Google Forms)
└── Start-Demo.bat        One-click start for the backend and dashboard
```

## Getting started

Full instructions are in **[SETUP.md](SETUP.md)**. In summary:

1. **Install** Node.js 18 or newer, PostgreSQL, and (to flash devices)
   VS Code with the PlatformIO extension.
2. **Create the database** and load `silencio-backend/schema.sql`. Database
   dumps are not stored in this repository because they contain personal data;
   ask the team for one if you need the recorded history.
3. **Configure the backend:** copy `silencio-backend/.env.example` to
   `silencio-backend/.env` and fill in your own values (`DATABASE_URL`,
   `JWT_SECRET`, `INGEST_API_KEY`, and optionally the SMTP settings).
4. **Configure the firmware:** in both `silencio-firmware/table-unit/src` and
   `silencio-firmware/zone-coordinator/src`, copy `secrets.example.h` to
   `secrets.h` and fill it in. `INGEST_API_KEY` must match the backend's value.
5. **Install and run:**
   ```
   cd silencio-backend   && npm install && node server.js
   cd silencio-dashboard && npm install && npm run dev
   ```
   The backend runs on port 4000 and the dashboard on http://localhost:5173.
   Run `node check-setup.mjs` in `silencio-backend` to verify the setup.
6. **Flash the devices** with one build target per table, for example
   `pio run -e table01 -t upload`, and set their network over the serial
   console (`wifi "SSID" password`, `host <ip>`).

`.env` and `secrets.h` are listed in `.gitignore`. Never commit real
credentials.

**Network:** the devices need a dedicated **2.4 GHz** network shared with the
server's laptop. Campus Wi-Fi that places devices on separate subnets blocks
their traffic. A phone hotspot works; on an iPhone, turn on *Maximize
Compatibility*.

## Running the demo

Follow **[DEMO-RUNBOOK.md](DEMO-RUNBOOK.md)** for the setup checklist, the
demonstration sequence, likely panel questions, and fixes for common problems.

On Windows, double-click **`Start-Demo.bat`**. It starts the backend and
dashboard (leaving any already-running copy alone), shows which devices are
reporting, and opens the dashboard in the browser.

## Working on this project with Claude Code

For teammates setting up on their own laptop. `CLAUDE.md` gives Claude the
project's context, and `docs/HANDOFF.md` says where the work stands.

### First-time setup

1. **Clone the repository**
   ```
   git clone https://github.com/markdvd23/Capstone_Silencio.git
   cd Capstone_Silencio
   ```
2. **Get the secrets from Mark directly**, in person or by private message,
   never through the repo, a group chat, or email to a shared list. They are
   gitignored, so the clone does not have them:

   | File | Where it goes | Needed for |
   |---|---|---|
   | `.env` | `silencio-backend/.env` | running the backend |
   | `secrets.h` (table unit) | `silencio-firmware/table-unit/src/secrets.h` | flashing table units |
   | `secrets.h` (coordinator) | `silencio-firmware/zone-coordinator/src/secrets.h` | flashing the coordinator |
   | database dump (`silencio-YYYYMMDD.sql`) | `silencio-backend/backup/` | recorded readings, calibrations, training samples, accounts |

   Also ask for the hotspot password, which you need to set the devices'
   Wi-Fi over serial. Afterwards, edit `DATABASE_URL` in `.env` to use
   *your* PostgreSQL password. Leave `INGEST_API_KEY` exactly as given.
3. **Install the prerequisites and dependencies.** You need Node.js 18+,
   PostgreSQL 18, and VS Code with PlatformIO if you will flash boards.
   Restore the database as described in [SETUP.md](SETUP.md), then:
   ```
   cd silencio-backend   && npm install
   cd ../silencio-dashboard && npm install
   ```
4. **Verify**, using the commands from [docs/HANDOFF.md](docs/HANDOFF.md):
   ```
   cd silencio-backend
   node check-setup.mjs                 # config, API-key match, database
   node server.js                       # in its own terminal
   curl http://127.0.0.1:4000/api/health
   node tools/device-status.mjs         # with the devices powered on
   node tools/sensor-check.mjs
   ```
   Then open the dashboard (`npm run dev` in `silencio-dashboard`,
   http://localhost:5173).

### Every session

1. Open Claude Code **in the `Capstone_Silencio` folder** (the slash commands
   only load from there).
2. Run `git pull` first. **`/start`** does this for you: it pulls, reads the
   handoff, gives a 5-line summary with the top next step, and waits for your
   go before changing anything.
3. Work.
4. Before leaving, run **`/end`**. It updates `docs/HANDOFF.md` with what was
   done, what is still open and the next step, scans the staged files for
   secrets, commits, pushes, and shows the commit hash.

The commands live in `.claude/commands/start.md` and `.claude/commands/end.md`.

### Rules

- **Never commit secrets.** That means `.env`, `secrets.h`, database dumps,
  passwords, API keys or real IP addresses. `.gitignore` covers the files,
  and `/end` scans before committing. If you ever commit one by accident, tell
  Mark at once: the key must be changed, because deleting the file does not
  remove it from git history.
- **Don't edit the manuscript `.docx` locally.** The master copy lives in
  Google Drive; edit it there. A local copy is for reading only.
- **Tell the other person before you work on the same file at the same
  time**, especially `server.js`, `noisePipeline.js`, the firmware
  `main.cpp` files and `docs/HANDOFF.md`. Pull before you start and push
  when you stop.

## Team

**Group No. 8, Technological Institute of the Philippines – Quezon City**

<!-- TODO: fill in member names and roles -->

| Member | Role |
|---|---|
| TODO | TODO |
| TODO | TODO |
| TODO | TODO |
| TODO | TODO |
