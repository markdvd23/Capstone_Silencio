// Adjust the sustained-exceedance timing to match the hardware.
//
//   node tools/set-timing.mjs                  show current values
//   node tools/set-timing.mjs --apply          set them
//   node tools/set-timing.mjs --revert         put the old values back
//
// Why: confirmation requires qualifying readings inside a window,
//
//   windowMs        = max(activity_window_ms, min_activity_duration_ms * 2)
//   requiredSamples = max(2, ceil(min_activity_duration_ms / sample_interval_ms))
//
// with sample_interval_ms describing how often a node reports. It was left at
// 200 ms while the table units actually report about every 2000 ms, which asked
// for 8 readings inside a 3-second window when at most 2 can arrive — that path
// could never fire. Confirmation then depended entirely on two qualifying
// readings landing back to back, and since speech sits near the threshold that
// took over two minutes in a live trial.
//
// Describing the real reporting rate, and widening the window enough to hold a
// few readings, lets natural pauses in speech survive without resetting the
// count. It does NOT lower the alert threshold: the same loudness is still
// required, just measured over a realistic span.

import { db } from "../db.js";

const OLD = { sample_interval_ms: 200,  activity_window_ms: 2000 };
const NEW = { sample_interval_ms: 2000, activity_window_ms: 10000 };

const APPLY = process.argv.includes("--apply");
const REVERT = process.argv.includes("--revert");

const current = (await db.query(
  `SELECT sample_interval_ms, activity_window_ms, min_activity_duration_ms, threshold
   FROM settings ORDER BY id DESC LIMIT 1`)).rows[0];

const describe = (interval, window) => {
  const minDur = Number(current.min_activity_duration_ms);
  const windowMs = Math.max(window, minDur * 2);
  const required = Math.max(2, Math.ceil(minDur / interval));
  const fit = Math.floor(windowMs / 2000);   // readings actually arriving, ~2s apart
  return { windowMs, required, fit,
           reachable: fit >= required ? "yes" : `no - only ${fit} reading(s) fit` };
};

const before = describe(Number(current.sample_interval_ms), Number(current.activity_window_ms));
const after = describe(NEW.sample_interval_ms, NEW.activity_window_ms);

console.log(`\n  alert threshold ${current.threshold} dBA (unchanged by this tool)`);
console.log(`  min_activity_duration_ms ${current.min_activity_duration_ms} (unchanged)\n`);
console.log("                            now        proposed");
console.log(`  sample_interval_ms     ${String(current.sample_interval_ms).padStart(6)}      ${String(NEW.sample_interval_ms).padStart(6)}`);
console.log(`  activity_window_ms     ${String(current.activity_window_ms).padStart(6)}      ${String(NEW.activity_window_ms).padStart(6)}`);
console.log(`\n  window length          ${String(before.windowMs).padStart(6)}ms    ${String(after.windowMs).padStart(6)}ms`);
console.log(`  readings needed        ${String(before.required).padStart(6)}      ${String(after.required).padStart(6)}`);
console.log(`  readings that fit      ${String(before.fit).padStart(6)}      ${String(after.fit).padStart(6)}`);
console.log(`  count path reachable   ${before.reachable}   ${after.reachable}`);

if (!APPLY && !REVERT) {
  console.log(`\n  Nothing changed. --apply to set, --revert to undo.\n`);
  process.exit(0);
}

const target = REVERT ? OLD : NEW;
await db.query(
  `UPDATE settings SET sample_interval_ms = $1, activity_window_ms = $2, updated_at = NOW()
   WHERE id = (SELECT id FROM settings ORDER BY id DESC LIMIT 1)`,
  [target.sample_interval_ms, target.activity_window_ms]);

const now = (await db.query(
  `SELECT sample_interval_ms, activity_window_ms FROM settings ORDER BY id DESC LIMIT 1`)).rows[0];
console.log(`\n  ${REVERT ? "reverted" : "applied"}: sample_interval_ms=${now.sample_interval_ms}, activity_window_ms=${now.activity_window_ms}`);
console.log(`  ${REVERT ? "" : "to undo: node tools/set-timing.mjs --revert"}\n`);
process.exit(0);
