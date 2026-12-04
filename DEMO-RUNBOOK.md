# SILENCIO — Demo Runbook (6 Nov 2026, 4:00 PM)

## 1. Pack list
- Laptop + **laptop charger** (the laptop sleeps after 3 min on battery — it must stay plugged in)
- iPhone (hotspot) + its charger
- Node 1, Node 2 (small boards), Coordinator (bigger ESP32 board) — **labelled**
- Power bank(s), **fully charged**, + the multi-cord
- **The USB data cable** (the one that shows a COM port) — labelled "DATA"
- Spare MAX9814, spare jumper wires, tape
- Printed copy of this runbook

## 2. Set up at the venue (do this 30 min before)
1. **Hotspot:** iPhone → Settings → Personal Hotspot → on, **Maximize Compatibility ON**. Name must be exactly `silencio`.
2. **Laptop:** plug in the charger, join Wi-Fi `silencio`. Keep the lid open.
3. **Devices:** power the coordinator, then node 1 and node 2 (power bank / multi-cord). Wait ~30 s.
4. **Double-click `Start-Demo.bat`** (in the `Capstone_Silencio` folder). It must show:
   - `Wi-Fi: silencio`
   - `Backend: OK` and `Dashboard: OK`
   - `UP CO-B1-SILENT`, `ONLINE T-01`, `ONLINE T-02`
5. In the browser, **log in as the Library Admin**. Open **Live Monitor**.
6. **Clear leftovers:** Alerts page → resolve anything open ("Quiet again on its own").
7. Place each node **away from fans and aircon vents**, at a table, mic facing where people sit.
8. Quick check: say one sentence near node 2 → LED turns **yellow** at once → green again after you stop.

## 3. The demo (≈ 5 minutes)

| # | Do | Panel sees | Say |
|---|---|---|---|
| 1 | Stay quiet | Node LED **green**; Live Monitor shows T-01/T-02 quiet (~30 dBA) | "Each table has a sensor node. Green means the table is quiet." |
| 2 | One person says a sentence near node 2 | LED turns **yellow within a fraction of a second** | "The node reacts to its own microphone instantly — yellow means *loud right now*." |
| 3 | A short cough / clap / tap the table | Yellow briefly, **never red** | "A single noise is not a violation. We only alert on sustained *conversation*." |
| 4 | Two people **talk normally** for ~20 s | LED turns **red** after ~6–10 s; **Alerts** and **Floor Map** show T-02 in violation with the table name | "The server recognised the rhythm of speech — syllables at 3–8 per second — and confirmed it was sustained. The librarian now knows *exactly which table*." |
| 5 | Show **Floor Map**, click T-02 | Live reading, moving average, last seen | "Location-specific — no more walking the floor to find the source." |
| 6 | Stop talking | LED returns to **green** ~10 s later | "When the table quiets down, the indicator clears itself." |
| 7 | **Alerts** → Resolve → "Spoke to the table" | Alert closes | "The librarian records what happened. That outcome feeds our false-alarm rate in Analytics." |
| 8 | Show **Analytics** and **Reports** (PDF/CSV) | Violations by hour/day, top tables, false-alarm rate | "Evidence for library policy: when and where noise happens." |
| 9 | (Optional) **Devices** page | Coordinator + both nodes online, last seen | "Device health for maintenance." |

**Tip:** if a step is slow, keep talking about the next point — red takes several seconds on purpose.

## 4. Likely panel questions
- **"Do you record conversations?"** — No. The node sends only loudness: one second as 50 loudness values. Speech cannot be reconstructed from it. We detect *that* people are talking, never *what* they say.
- **"How do you avoid false alarms?"** — Three layers: (1) speech-rhythm classifier rejects steady noise, music and single impacts; (2) the limit adapts to each room's live noise floor (10th percentile of the last 10 min + 5 dB); (3) a violation needs sustained talking (≥ 2 speech readings over ≥ 1.5 s). In testing, music from a speaker was never classified as speech.
- **"Why ESP-NOW and a coordinator?"** — Only the coordinator joins the network, so adding tables adds no devices to the campus network. On campus Wi-Fi (separate subnets) under 2 % of readings arrived; on a dedicated network, 93 %.
- **"How accurate is the dBA?"** — Each node is calibrated against a sound level meter. The MAX9814's automatic gain compresses loud sound, so readings are reliable over the quiet-to-conversation range detection depends on; above it they are relative.
- **"What happens if nobody responds?"** — After 5 minutes unaddressed the alert escalates: high priority on the dashboard, the LED flickers red, and (when configured) an email is sent.
- **"Why not just a decibel threshold?"** — A dropped book is loud but not a conversation; a busy morning room is louder than an empty one. Rhythm + adaptive limit + duration is what makes it a *conversation* detector.
- **"Battery life?"** — Units listen continuously (no deep sleep — a conversation can start any time). Run time on one 18650 will be measured in the pilot.

## 5. If something goes wrong

| Problem | Fix (fastest first) |
|---|---|
| `Start-Demo.bat` shows a device **offline** | Wait 30 s and re-run. Check its power bank is on (some switch off at low current — press its button). |
| All devices offline | Is the laptop on `silencio`? Is the hotspot's **Maximize Compatibility** on? Re-run the script. |
| Dashboard shows nothing / won't load | Re-run `Start-Demo.bat` (it never starts duplicates). |
| A node's readings stuck at ~30 dBA, no reaction to talking | Mic wire loose — re-seat VDD (3V), GND (G), OUT (A0), GAIN (3V) by the **printed labels**, not position. |
| LED stuck red from earlier testing | Alerts page → resolve open alerts. |
| Hotspot password was changed | Plug the node into the laptop with the **DATA** cable and send `wifi "silencio" <password>` (or ask Claude). |
| Everything fails | Show the dashboard with the data already recorded (Analytics, Reports, Floor Map history) and explain the live flow with Figure 2. |
