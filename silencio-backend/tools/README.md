# Diagnostic tools

Run from `silencio-backend/`. Each is safe to run while the system is live; only
`clear-test-data.mjs` changes anything, and it refuses to without `--yes`.

| | |
|---|---|
| `node tools/device-status.mjs` | What is online right now, and is it calibrated |
| `node tools/sensor-check.mjs` | Are the microphones actually reading sound |
| `node tools/clear-test-data.mjs` | Remove leftover violations before a demo |
| `.\tools\serial.ps1 -List` | Which boards are plugged in |
| `node report-classifier.mjs` | Held-out accuracy of the speech classifier |
| `node check-setup.mjs` | Is this machine configured to run the project |

## When something is wrong, in order

**1. `device-status.mjs`** — the coordinator and both tables should be online,
with a calibration that is not `gain 1, offset 40`. Uncalibrated nodes report
about 92 dBA in a quiet room instead of about 70.

**2. Check the coordinator's serial output** — `.\tools\serial.ps1 -Port COM5
-Cmd status`. You want `forwarded N table(s) -> 200`. Anything else means it
cannot reach this machine: either the firewall is blocking port 4000, or the
coordinator is pointed at an old address. Fix the second with `host <ip>`.

**3. `sensor-check.mjs`** — this catches the failures that still look healthy
from the dashboard, because readings keep arriving:

- a microphone that has stopped varying (`STUCK`), usually the GAIN pin
- two sensors in one room that do not track each other
- the same measurement stored more than once

That last one matters more than it sounds. Violation confirmation counts
consecutive readings over the threshold, so duplicated readings shorten the time
to a violation that never actually happened. Two separate causes of this have
been found and fixed; the check exists so a third would be noticed.

## Before a demo

```
node tools/clear-test-data.mjs          # review
node tools/clear-test-data.mjs --yes    # apply
```

Bench-testing violations stay unaddressed, which keeps every table's indicator
lit. This clears them and resets the LEDs, and never touches readings, training
samples, calibrations, or the manual incident log.
