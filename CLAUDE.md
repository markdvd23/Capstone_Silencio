# CLAUDE.md — SILENCIO

IoT **conversational-noise** detection and location alert system for the T.I.P. QC
Library (Capstone, Group No. 8, T.I.P. Quezon City). A sensor on each study table
measures loudness; a local server decides whether it is a *sustained conversation*
(not a cough, dropped book or music), lights that table's LED red, and alerts the
librarian's dashboard with the exact table. **No audio is ever recorded** — nodes
send only loudness values (a 50-point, one-second envelope), from which speech
cannot be reconstructed. Keep it that way; it is a core claim of the paper.

Current status and next steps live in [docs/HANDOFF.md](docs/HANDOFF.md).

## Where things are

The live copy is `C:\Users\Mark David\OneDrive\Desktop\Capstone_Silencio2\Capstone_Silencio`
(this folder, a git repo → `github.com/markdvd23/Capstone_Silencio`, branch `master`).
An identical **stale** copy exists under `Downloads\Capstone_Silencio2\` — never edit
or flash from it.

```
Capstone_Silencio2/                       (session root, not a repo)
├── Capstone_Silencio/                    ← the code repo (this file)
│   ├── silencio-backend/                 Node/Express API, noise pipeline, classifier, alerts, auth
│   │   ├── server.js                     ~3.3k lines: all routes, ingest, violations, LED verdicts, escalation, email
│   │   ├── noisePipeline.js              calibration → moving average → speech classifier → room-adaptive limit
│   │   ├── evaluation.js                 k-fold cross-validation of the classifier on training_samples
│   │   ├── dashboardData.js              per-building dashboard payload (GET /api/dashboard/:buildingId)
│   │   ├── auth.js  db.js  mdns.js       JWT/roles, pg pool, mDNS advertiser (silencio.local)
│   │   ├── schema.sql                    base tables; noise tables are created at boot by server.js
│   │   ├── check-setup.mjs               checks .env keys, both secrets.h API keys, DB connection; prints IPs + firewall command
│   │   ├── report-classifier.mjs         held-out classifier accuracy
│   │   ├── tools/                        diagnostics (see tools/README.md)
│   │   └── backup/                       DB dumps — gitignored, contain personal data
│   ├── silencio-dashboard/               React 18 + Vite SPA (pages/, components/, context/, lib/api.js)
│   ├── silencio-firmware/
│   │   ├── table-unit/                   ESP8266 (esp12e): mic sampling, RGB LED, ESP-NOW; envs table01/table02
│   │   └── zone-coordinator/             ESP32 (esp32dev): ESP-NOW ⇄ HTTP relay, no microphone
│   ├── eval-tools/                       Capstone 2 survey generators: build.js holds the statement data and
│   │                                     builds the .docx; gen_gs.js builds the Google Forms script; output → out/ (ignored)
│   ├── docs/HANDOFF.md                   current status and next steps
│   ├── docs/Evaluation_Form_Statements_DRAFT.md   the 87 form statements in readable form
│   ├── README.md  SETUP.md  DEMO-RUNBOOK.md
│   └── Start-Demo.bat → start-demo.ps1   one-click start of backend + dashboard + device check
├── Capstone2_SurveyEvaluationForm_Silencio.docx   generated evaluation forms (A staff, B IT pros, C students)
└── Silencio_GoogleForms.gs                        generated Apps Script: 3 Google Forms + response Sheet
```

The manuscript is **not** in the repo. Its master copy lives in **Google Drive**:
edit it there, and treat local `.docx` copies (such as
`Downloads\Capstone1_FinalManuscript_Updated_Nov6.docx`) as read-only (see
"Manuscript rules" below).

## Architecture

```
Table unit (ESP8266 + MAX9814 + RGB LED)
   │  ESP-NOW, every ~1.1 s (each sent 3×): node_id, raw ADC level, 50-value loudness envelope
   ▼
Zone coordinator (ESP32, ≤4 tables)  ── the ONLY device on campus/hotspot Wi-Fi;
   │  runs its own network "Silencio-Zone" that its tables join (same channel, always)
   │  HTTPS POST /api/noise/readings/batch every 1 s (x-api-key = INGEST_API_KEY)
   │  server found via mDNS silencio.local, or `host <ip>` pinned over serial
   ▼
Backend (Node 18+/Express 5, port 4000) ⇄ PostgreSQL 18 (db "silencio")
   │  reply carries each table's led_state → coordinator → ESP-NOW → table LED
   ▼
Dashboard (React/Vite, port 5173) polls REST every 2 s, JWT auth (+ optional TOTP)
```

- A table unit can post straight to `/api/noise/readings` over Wi-Fi when
  `COORDINATOR_MAC` is all zeros (bench mode).
- **Detection pipeline** (`noisePipeline.js`): raw ADC → dBA via per-node
  calibration from `noise_sensor_calibrations` (`dBA = offset + 20·log10(raw/gain)`;
  deployed 403 / 50.3) → moving average (window **1**) → speech classifier
  (envelope modulation depth + energy in the 3–8 Hz syllable band) → room-adaptive
  limit (10th percentile of that node's last 10 min, ≥60 samples, **+5 dB**,
  clamped to [Settings threshold **37**, **49**] dBA; warm-up with <60 samples: 49
  until 15 readings, then floor+5 of those) → violation needs ≥2 speech readings
  above the limit within 5 s (`sample_interval_ms` 1000).
- **LED states**: green = quiet (only with a fresh server verdict) · yellow = node's
  own instant trigger (mirrors the server's room limit, ~0.3 s) · red = server
  confirmed conversation, held `LED_LIVE_SECONDS` (**15** in `.env` and Railway; code default 20)
  · flashing red = escalated · blue pulse = snoozed.
- **Escalation**: unaddressed 5 min, or 3rd violation while earlier alerts are open →
  high priority, flashing red, email (if SMTP set).
- **Roles**: Library Admin (all pages) and Staff (Live Monitor, Floor Map, Alerts,
  Profile — server-enforced to their assigned building). Self-signup always creates Staff.

## Tech stack

| Layer | Stack |
|---|---|
| Backend | Node.js 18+ (dev machine runs 24), **ES modules**, Express 5, `pg`, bcrypt, jsonwebtoken, otplib, qrcode, nodemailer, dotenv. No test suite (`npm test` is a stub). |
| Dashboard | React 18, react-router-dom 6, Recharts 2, jsPDF + jspdf-autotable, react-google-recaptcha, Vite 8, ESLint 10 (flat config). |
| Firmware | PlatformIO, Arduino framework: `espressif8266`/`esp12e` (table unit), `espressif32`/`esp32dev` (coordinator). Serial 115200. |
| Database | PostgreSQL 18 (`C:\Program Files\PostgreSQL\18\bin\` — not on PATH). |
| Hardware | ESP8266 NodeMCU ×2 (CH340), ESP32 DevKit (CP2102), MAX9814 mic, common-cathode RGB LED. 18650 + TP4056 planned; prototype runs on USB/power bank. |

## Commands

```bash
# backend (from silencio-backend/)
npm install
node server.js                       # port 4000; health: GET http://127.0.0.1:4000/api/health
node check-setup.mjs                 # run first on any new machine
node tools/device-status.mjs         # what is online + calibration
node tools/sensor-check.mjs          # stuck mics, duplicated readings
node tools/clear-test-data.mjs --yes # clear bench violations before a demo (review without --yes first)
node report-classifier.mjs           # held-out classifier accuracy

# dashboard (from silencio-dashboard/)
npm install
npm run dev                          # http://localhost:5173 (listens on ::1)
npm run lint
npm run build

# firmware (from silencio-firmware/table-unit or zone-coordinator)
pio run -e table01 -t upload --upload-port COM4   # ND-B1-01 / T-01
pio run -e table02 -t upload --upload-port COM5   # ND-B1-02 / T-02
pio run -t upload --upload-port COMx              # coordinator (single env esp32dev)
pio device monitor -b 115200
```

Windows one-click: double-click `Start-Demo.bat`. It never starts a second copy.

Device serial commands (no reflash needed): `wifi "SSID" password`, `wifi clear`,
`host <ip>` / `host` / `host auto`, `show`, `check`, `scan`, `led <state>`,
`offset <x>` / `gain <x>` (node, display only), `mac`, `status`, `channel`, `setup`, `help`.

**Cased units (no USB):** switch a unit off and on 3 times, each within 10 s, and it
becomes its own Wi-Fi `Silencio-<table or coordinator id>` (password `SETUP_AP_PASSWORD`
from secrets.h, default `silencio-setup`). The page that opens on a phone sets the
Wi-Fi network and shows the mic's resting level. Only real power-ons count, not
crashes or serial resets. The coordinator also opens it by itself after 3 min with
no Wi-Fi. After power-on, T-01's LEDs sweep once (coordinator found) or blink 3×
slowly (not found). Health per table (link %, mic stuck) and the coordinator's
Wi-Fi signal are on the dashboard's Devices page.

## Conventions

- **Secrets never committed.** `silencio-backend/.env`, both `src/secrets.h`, DB
  dumps in `backup/`, `*.bak`, `*.pre-rgb`, logs and group `.docx` reports are
  gitignored. Templates: `.env.example`, `secrets.example.h`. Never paste real
  values (API key, JWT secret, SMTP app password, Wi-Fi passwords) into docs,
  commits or chat.
- `INGEST_API_KEY` in `.env` must equal the value in **both** `secrets.h` files,
  or every device gets 401 with no visible error. `check-setup.mjs` compares them.
- Node identity comes from the **PlatformIO env** (`-D NODE_ID`, `-D TABLE_NAME`),
  not from editing `secrets.h`. Never flash `table02` onto physical T-01.
- Detection logic lives on the **server**, so it can be retuned and past readings
  re-scored without reflashing. Keep the firmware thin.
- Backend: ES modules, plain SQL through `pg` (no ORM), new tables use
  `CREATE TABLE IF NOT EXISTS` at boot. Settings live in the `settings` table and
  changes are logged to `settings_audit`.
- Dashboard: all HTTP goes through `src/lib/api.js`; shared polling state in
  `context/DashboardDataContext.jsx`; building scope in `context/BuildingContext.jsx`;
  design tokens in `src/theme/tokens.js`.
- Firmware serial handlers lowercase the **command word only** — arguments (SSIDs,
  passwords) are read from the raw line. An earlier bug stored `ers` for SSID `Ers`.
- Comments explain *why* (measured cause), as in `platformio.ini` and
  `start-demo.ps1`. Follow that style.
- Commit only when asked; end commit messages with the attribution line the
  session specifies.

## Decisions and why

| Decision | Why |
|---|---|
| ESP-NOW nodes + one Wi-Fi coordinator per zone | Campus Wi-Fi (`T.I.P.ian Student`) puts clients on separate /24s and drops cross-subnet traffic: **1–2 %** delivery vs **93 %** on a dedicated hotspot. Adding tables adds no devices to the campus network. |
| Dedicated 2.4 GHz network (iPhone hotspot named `silencio`, *Maximize Compatibility* on) | ESP boards are 2.4 GHz only; mDNS is link-local; all devices must share one channel because nodes inherit the AP channel for ESP-NOW. |
| Speech-rhythm classifier, not a dB threshold | A dropped book is loud but not conversation; music from a speaker was never classified as speech. |
| Threshold **37** dBA as the floor, below the speech distribution | 43 was tuned while the GAIN wire had fallen off (chip at 60 dB, ~10 dB hot). A threshold *through* the speech distribution made detection a coin flip (fired 2 of 3 runs); at 37 it fired every run. |
| Live room-adaptive limit (floor + 5 dB, max **49**) | The library's own floor rose 37 → 43 dBA from 9 to 11 AM, keeping tables red from other tables' talk. Cap 49 because the MAX9814 AGC holds table speech at ~52–53. |
| Moving-average window **1** (was 3) | The average carried pre-conversation silence; onset halved from ~32 s to ~16 s with zero false alarms in 14 min of quiet. The ≥2-readings rule already smooths. |
| Red hold `LED_LIVE_SECONDS=15` (20 → 10 → 15) | 10 blinked off during an 8 s pause in talk (4 Dec 2026); 15 covers normal pauses and still clears ~15 s after talking stops. |
| Readings every 1 s (was 2 s), coordinator forwards every 1 s | Red comes on in ~6–10 s instead of ~10–15 s. The 1 s envelope is kept: the classifier was trained and validated on it. |
| T-01: three red LEDs (`RED_LED_BAR=1`), always together | Brighter than one RGB LED. No early one-LED hint: a lone LED read as a fault. Off = quiet, all on = confirmed talk, flashing = escalated. T-02 keeps the RGB LED. |
| Tables join the coordinator's own Wi-Fi, `Silencio-Zone` (9 Dec 2026) | A table unit only hears the coordinator while joined to a network on its channel; off Wi-Fi it hears nothing, even on the right channel (ESP-NOW restart did not help). On campus Wi-Fi T-01 and the coordinator got different access points (ch 1 vs 11). The ESP32's own AP always shares its station's channel. Verified in the library: coordinator on `T.I.P.ian Student`, T-01 on the zone network, no hotspot. Tables prefer it over any stronger network. Name/password: `ZONE_AP_SSID`/`ZONE_AP_PASSWORD`, same in both `secrets.h`. |
| `sample_interval_ms` **1000** (was 500) | Readings come every 1 s, so a talk needs 2 speech readings over the limit within 5 s (was 3). In the library a talk was missed by a pair 1.0 s apart; replay: 1 detection, 0 false alarms in ~17 min of quiet. Changed in the DB 9 Dec, logged in `settings_audit`. |
| Table unit never searches channels; it rejoins Wi-Fi, `Silencio-Zone` first, and moves there when the coordinator is unheard 60 s on another network (10 Dec) | Off Wi-Fi it hears nothing from the coordinator on any channel, so a search cannot succeed and once cut a join short. A table that booted onto campus Wi-Fi stayed deaf until reset by hand. |
| Coordinator answers each reading at once (UDP to the table's IP on `Silencio-Zone` + ESP-NOW); the table listens 100 ms after sending (10 Dec) | While A0 is sampled at 4 kHz the ESP8266 hears almost nothing, and the 1 s capture fills the cycle: 3 coordinator messages/min arrived, Wi-Fi broadcast 1 of ~60. Now 32/32 UDP, ~115 messages/min, so red follows the server's verdict within ~1 s. |
| A join pauses mic sampling (up to 10 s) | With 4 kHz `analogRead` running, every join after boot failed (12 in a row at -24 dBm); the boot join took 3 s. |
| Instant local yellow on the node | Gives students feedback in ~0.3 s while red still waits for server confirmation (~15 s). |
| MAX9814 (AGC, table-centre), not MAX4466 | MAX4466 reached 91 % precision only when mounted ~20 cm away; at table distance it sits at the noise floor. Never pool MAX4466 and MAX9814 training samples. |
| MAX9814 GAIN **and** A/R wired to 3V3 | GAIN at 3V3 = fixed 40 dB, which the calibration assumes. A/R at 3V3 caught 18/20 vs 14/20 floating, same precision. |
| No deep sleep | A conversation can start at any time; battery run time is to be measured in the pilot. |
| Server-side calibration is authoritative | The node's serial `offset`/`gain` only affect the serial `db=` print. Stored dBA uses `noise_sensor_calibrations`. |
| Manuscript keeps 45/55 dBA as **reference bands** | Team decision: the deployed 37 floor/adaptive ≤49 is described as sensor-scale field calibration. Do not "fix" 45/55 out of the paper. |
| Report classifier accuracy honestly | 5-fold CV on 561 samples: **70.1 % acc, 71.3 % P, 66.2 % R, F1 0.69**. An earlier "98.5 %" could not be reproduced and must not be used. |

## Known constraints and traps

- **Airflow kills detection.** A fan or aircon vent on the mic gives 0 dB
  speech/silence separation (28/30 false alarms); still air gives 17–22 dB and
  100 % precision. Check airflow first, then the GAIN wire, then `check`, and only
  then settings.
- **Diagnose a node by its resting `mean=`**: ~400 working · ~805 OUT wired by
  position not label · ~2 mic unpowered · 8–16 drifting = loose A0. Touching A0 to
  a pin reads 1024 if it is 3.3 V. The built-in `check` passes any mean 150–870, so
  it misses an 805.
- NodeMCU **RSV** pins next to A0 are not connected; the real **3V** pins are at the
  ends beside a **G**. Wire by printed labels.
- **Charge-only USB cables** power a board but show no COM port. Use the cable
  labelled DATA.
- A **changed hotspot password looks like dead hardware** (boards stuck "joining…").
  Read the current key with `netsh wlan show profile name="silencio" key=clear` and
  push it with `wifi "silencio" <pw>`. Reset an ESP8266 after a `wifi` change.
- Never pin the BSSID on join (phone hotspots change it). Channel only.
- `mdns.js` filters VirtualBox (192.168.56.x), 169.254.x and Radmin 26.x adapters.
  If devices drop after a Wi-Fi blip, look for "address changed" in `boot.log`.
- Windows firewall: port 4000 needs an inbound rule (including the **Public**
  profile), or devices log `forward failed (-1)`.
- Laptop IP changes break pinned devices. Use a DHCP reservation or mDNS.
- The laptop sleeps after 3 min on battery. Keep it plugged in during demos.
- Flashing can reset a node's EEPROM calibration to `offset=40 gain=1`. Run `show`
  after flashing. Server data is unaffected.
- The PLDT home router isolates its 5 GHz and 2.4 GHz bands, so a laptop on 5 GHz
  cannot reach the boards.
- No automated tests. Verify changes by running the system: health endpoint,
  `device-status.mjs`, the coordinator's `forwarded N table(s) -> 200`, and the
  dashboard.

## Manuscript rules

- **Don't edit the manuscript `.docx` locally.** The master copy is in Google
  Drive. Propose wording, or edit it there. The rules below apply only if the
  team explicitly asks for an edit to a local copy.
- **Never refresh the TOC or List of Tables in Word** (`Update()` or even
  `UpdatePageNumbers()`): Google Docs outline levels make it balloon from 35 to 77
  entries. Edit the static text directly. Its page numbers are already stale
  (Table 13 is listed on p. 52 but prints on p. 93).
- Edit by unzipping and changing `word/document.xml` in place. There is no `zip`
  CLI on this machine: repack with Python `zipfile`, copying every original entry.
  Verify by exporting to PDF through Word COM (read-only).
- Keep a backup before each edit (`…_BACKUP_before_<change>.docx`).
- Table 13 (Likert) uses **Slightly** Agree/Disagree with ranges 5.17–6.00 / 4.33–5.16
  / 3.50–4.32 / 2.67–3.49 / 1.83–2.66 / 1.00–1.82. The evaluation forms must match it.
