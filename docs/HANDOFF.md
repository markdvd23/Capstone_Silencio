# SILENCIO — Handoff

*Last updated 9 Nov 2026. Project conventions and the reasons behind design
decisions are in [../CLAUDE.md](../CLAUDE.md).*

## Current status (one paragraph)

The prototype works end to end: two ESP8266 table units (T-01, T-02) and one ESP32
zone coordinator report to the Node backend. The backend classifies speech, confirms
sustained conversation, drives each table's RGB LED and shows alerts on the React
dashboard. It was demonstrated on **6 Nov 2026** using `DEMO-RUNBOOK.md`. Capstone 1
documentation is complete. Capstone 2 **evaluation** (ISO/IEC 25010 survey,
20–25 respondents) is prepared but not yet run. The backend was not running when
this was written.

## Done

**System** (all committed in `3ff600e`, 6 Nov 2026, "Add the complete Silencio system")
- Backend: ingest (`/api/noise/readings`, `/api/noise/readings/batch`), calibration,
  speech classifier, room-adaptive limit, violation confirmation, LED verdicts,
  escalation, email (SMTP optional), incidents, snooze, analytics, reports, devices,
  buildings/floors, users/roles, TOTP MFA, password reset, settings audit log, mDNS.
- Dashboard pages: Login, CreateAccount, ForgotPassword, ResetPassword, Overview,
  StaffHome (Live Monitor), FloorMap, Alerts, Analytics, Reports (PDF/CSV), Devices,
  Locations, Users, Settings, Profile.
- Firmware: table unit with RGB LED (green/yellow/red/flashing red/blue) and instant
  local yellow that mirrors the server's room limit; coordinator relay; Wi-Fi
  auto-join from a list of known networks; `wifi`/`host` serial commands, so changing
  networks needs no reflash.
- Tuned, verified configuration: threshold 37 dBA floor, adaptive limit floor+5 (max
  49), moving-average window 1, `LED_LIVE_SECONDS=15`, calibration 403 / 50.3 on both
  nodes. Both nodes run the MAX9814 again (the MAX4466 is off the build).
- Classifier evaluation: 5-fold CV on 561 samples gives 70.1 % accuracy, 71.3 %
  precision, 66.2 % recall, F1 0.69.
- Ops docs: `README.md`, `SETUP.md`, `DEMO-RUNBOOK.md`, `silencio-backend/tools/README.md`,
  `Start-Demo.bat`.

**Documents** (outside the repo)
- Manuscript `C:\Users\Mark David\Downloads\Capstone1_FinalManuscript_Updated_Nov6.docx`
  covers the RGB LED, instant yellow and CV results. On 6 Nov it also gained Ch. 3
  "Respondents of the Study" and **Table 14** (target 25 = 5 library staff, 7 IT
  professionals, 13 students; minimum 20 = 4/6/10, purposive sampling), plus a List
  of Tables entry. Backup:
  `Downloads\Capstone1_FinalManuscript_Updated_Nov6_BACKUP_before_respondents.docx`.
- `..\Capstone2_SurveyEvaluationForm_Silencio.docx` (18 pages): cover page, section
  dividers, Form A (library staff, 23 statements), Form B (IT professionals, 52), Form C
  (students, 12), and Results & Graphs tables (Likert interpretation, frequency
  distribution, ISO summary with a mean column per group).
- `docs/Evaluation_Form_Statements_DRAFT.md`: all form statements in readable form.
  The data the generators actually use is in `eval-tools/build.js`.
- `..\Silencio_GoogleForms.gs`: Apps Script that creates the three Google Forms plus a
  shared response Sheet (one tab per form, plus a "Links" tab). Syntax-checked and
  dry-run against a stubbed API only. **It has never been run in Google.**

## In progress / open

1. **The Likert wording and ranges in the forms don't match manuscript Table 13.**
   Table 13 says *Slightly* Agree/Disagree, 5.17–6.00 / 4.33–5.16 / 3.50–4.32 /
   2.67–3.49 / 1.83–2.66 / 1.00–1.82. The forms (.docx and `.gs`) say *Somewhat*,
   and the .docx Results table uses 4.34–5.16 / 3.50–4.33 / 2.67–3.49 / 1.84–2.66 /
   1.00–1.83. Pick one (Table 13 is the obvious source) and update the statement
   draft, the .docx generator and the `.gs`.
2. **The evaluation form .docx has blank cover fields:** section, date of submission,
   course instructor, adviser (the manuscript names Dr. Jasmin A. Caliwag but not
   their role) and each member's section.
3. **The Google Forms aren't created yet.** Run `Silencio_GoogleForms.gs` once (steps
   below), preview each form, then send out the share links.
4. **The evaluation hasn't been run yet.** It needs 20–25 respondents. Students
   should answer only after sitting at a monitored table during the pilot test, and
   IT professionals should test the real dashboard and a fault (for example,
   unplugging a node).
5. **The README Team table is TODO.** The member names and roles are still to be
   filled in by the team.
6. **The battery run time on one 18650 still has to be measured.** The prototype
   runs on USB/power banks, and the manuscript promises the measurement for the pilot.

## Open bugs and known issues

| # | Issue | Where | Notes |
|---|---|---|---|
| 1 | ESLint: **5 errors, 2 warnings** | `src/context/BuildingContext.jsx:58`, `src/pages/FloorMap.jsx:138`, `src/pages/Locations.jsx:41,45`, `src/pages/Profile.jsx:34` (`react-hooks/set-state-in-effect`); warnings `FloorMap.jsx:144`, `Reports.jsx:36` (`exhaustive-deps`) | The app runs. The rules come from `eslint-plugin-react-hooks` 7. Fix them, or relax the rule in `eslint.config.js`. |
| 2 | Node 1 (T-01) may still run the pre-RGB single-LED firmware | `silencio-firmware/table-unit` | As of 6 Nov only node 2 was confirmed on RGB. Flash `table01` and check the colours. |
| 3 | The built-in `check` serial command passes a broken mic | table-unit `main.cpp` (~line 1126) | It says OK for any mean 150–870, so it passed node 1's broken 805. Tighten the range to about 300–500 for the MAX9814. |
| 4 | The manuscript List of Tables and TOC page numbers are stale | manuscript | Table 13 is listed on p. 52 but prints on p. 93. Fix by typing, **never** with Word's Update. |
| 5 | Manuscript Figures 1, 2 and 6 are outdated images | manuscript | 1 and 2 say "LED table indicator" (not RGB). 6 is an AI render with old dBA bands. |
| 6 | No automated tests | backend and dashboard | `npm test` is a stub. Verification is manual (see below). |
| 7 | Channel hunting (node with no Wi-Fi) cannot receive the coordinator | table-unit `followCoordinator` | While hunting, the node is heard by the coordinator but hears nothing back (0 LED commands), so it never locks. Joined nodes no longer hunt (4 Dec 2026), so this only matters on a network the node can't join, e.g. campus Wi-Fi. Workaround: `channel <n>` over serial, or give the node the Wi-Fi password. |

## Timing and LEDs (4 Dec 2026)

- Tables send every ~1.1 s, the coordinator forwards every 1 s, and red is held
  15 s (`LED_LIVE_SECONDS=15`, set in Railway and `.env`). Measured: about 83 % of
  T-01's readings stored, steady; a coordinator restart costs ~18 s of data.
  Expected: red ~6–10 s after talking starts, off ~15 s after it stops.
- T-01 now has **three red LEDs** on D1/D2/D5 (`RED_LED_BAR=1` in `platformio.ini`),
  all moving together. The manuscript's LED description (Figures 1–2, LED states)
  still says one RGB LED — update it in Google Drive.
- T-02 has not been flashed with this firmware yet.
- Cordless prep (4 Dec 2026): phone Wi-Fi setup page on table units and the
  coordinator (3 quick power-ons, `setup` command, or coordinator auto after 3 min
  without Wi-Fi), start-up LED check, and a Devices-page health line (link %, mic
  stuck, coordinator Wi-Fi signal and firmware). Set your own `SETUP_AP_PASSWORD`
  in both secrets.h before casing. Still open: firmware updates over Wi-Fi
  (coordinator flash is 78 % full), battery % (needs ADS1115).
- Battery: run time is now measured by the server (`device_power_runs`, Devices page,
  `tools/battery-runs.mjs`). Battery % would need an ADS1115 (the mic uses A0).

## Calibration check against a phone meter (3 Dec 2026, T-01)

T-01 (MAX9814) was compared with a phone sound meter (LAeq, A-weighted) held next
to the mic, 20 s per level. "T-01" is the energy average of its readings under the
deployed calibration (offset 50.3, gain 403).

| Level | Phone LAeq | T-01 (deployed) | Difference |
|---|---|---|---|
| Quiet room | 51.0 | 30.3 | −20.7 |
| Normal talking (30–50 cm) | 68.2 | 46.7 | −21.5 |
| Loud talking | 81.8 | 45.7 | −36.1 |

- Quiet and normal agree: the sensor scale reads about **21 dB below** a phone
  meter. An offset of **71.4** would match the phone within 0.4 dB at those levels
  (T-01's display-only serial `offset` is already 71).
- Loud talking cannot be calibrated: the MAX9814 AGC turns its gain down after
  each loud word, so the pauses read below the quiet room (raw p2p 2–20) and the
  average comes out no higher than normal talking.
- **Decision: the deployed calibration was kept.** The 37 floor and 49 cap are tuned
  on this sensor scale, and switching to true dBA would need them moved to 58/70
  (49 is `ROOM_CEILING_DBA` in `noisePipeline.js`) plus a re-test and manuscript
  changes. This measurement supports the manuscript's "sensor-scale field
  calibration" wording. A phone meter is itself only accurate to a few dB.

## Next steps (suggested order)

1. Align the forms with Table 13 (open item 1). Fill in the cover fields (item 2).
2. Run the Apps Script and test-submit each form once.
3. Fix the lint errors. Fill in the README Team table (currently TODO).
4. Reflash node 1 with the RGB firmware (`table01`) and confirm both nodes behave the same.
5. Run the pilot evaluation: 5 staff, 7 IT professionals, 13 students. Compute the
   per-group means in the response Sheet with `=VALUE(LEFT(cell,1))`, then `AVERAGE`.
6. Measure 18650 battery run time on one table unit.
7. Fill in the Results & Graphs section of the evaluation .docx and the manuscript's
   results chapter.

## Set up and run

Full guide: `SETUP.md`. Short version, on Windows:

```bash
# 0. prerequisites: Node.js 18+, PostgreSQL 18, (to flash) VS Code + PlatformIO
# 1. database
"C:\Program Files\PostgreSQL\18\bin\createdb.exe" -U postgres silencio
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -d silencio -f silencio-backend/backup/silencio-YYYYMMDD.sql
#    (or schema.sql for an empty system: no calibrations or training samples)

# 2. config (fill in your own values; never commit them)
copy silencio-backend\.env.example silencio-backend\.env
copy silencio-firmware\table-unit\src\secrets.example.h silencio-firmware\table-unit\src\secrets.h
copy silencio-firmware\zone-coordinator\src\secrets.example.h silencio-firmware\zone-coordinator\src\secrets.h
#    INGEST_API_KEY must be identical in .env and both secrets.h

# 3. install + check
cd silencio-backend && npm install && node check-setup.mjs
cd ../silencio-dashboard && npm install

# 4. firewall, once, in an ADMIN terminal (include the Public profile)
netsh advfirewall firewall add rule name="Silencio 4000" dir=in action=allow protocol=TCP localport=4000 profile=any

# 5. run
cd silencio-backend && node server.js          # :4000
cd silencio-dashboard && npm run dev           # :5173
#    or double-click Start-Demo.bat
```

**Point the devices at the server** (serial 115200, coordinator first):

```text
wifi "silencio" <password>     # join the hotspot; the password is not stored in this repo
host <laptop-ip>               # pin the laptop IP (check-setup.mjs prints it), or `host auto` for mDNS silencio.local
status                         # coordinator: want "forwarded N table(s) -> 200"
show                           # node: node id, calibration, live yellow trigger
```

`silencio-backend/tools/serial.ps1 -List` shows which COM port is which board
(nodes are CH340 chips, the coordinator is a CP2102).

**Verify it works**

```bash
curl http://127.0.0.1:4000/api/health
cd silencio-backend && node tools/device-status.mjs   # coordinator UP, T-01/T-02 ONLINE, calibrated (not gain 1/offset 40)
node tools/sensor-check.mjs                            # no STUCK mics, no duplicated readings
```

Then talk continuously near a node for about 20 s. It should go yellow at once and
red after about 15 s, the alert should appear naming the table, and the LED should
return to green about 10 s after you stop.

**Before a demo:** `node tools/clear-test-data.mjs` (review), then `--yes`; follow
`DEMO-RUNBOOK.md`.

**Rebuild the evaluation documents.** The generators are in `eval-tools/` in this
repo. The statement text lives in the `PART_I`, `PART_II` and `PART_C` arrays in
`eval-tools/build.js`. Edit it there, then regenerate both outputs:

```bash
cd eval-tools
npm install
npm run all       # → out/Capstone2_SurveyEvaluationForm_Silencio.docx and out/Silencio_GoogleForms.gs
```

`out/` is gitignored, so copy the results wherever you need them. The copies
last handed out are in the folder above the repo (`Capstone_Silencio2\`).
`docs/Evaluation_Form_Statements_DRAFT.md` is a readable copy of the statements,
so keep it in step with `build.js` by hand. The .docx can't be written while it's
open in Word.

**Create the Google Forms:** paste `Silencio_GoogleForms.gs` into script.google.com,
select `createSilencioForms`, click **Run**, and authorize. **Run it once only**,
because every run creates three more forms.
