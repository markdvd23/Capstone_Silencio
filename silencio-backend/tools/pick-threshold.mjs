// Choose an alert threshold from measured quiet and speech periods.
//
//   node tools/pick-threshold.mjs <quietMinutesAgo> <speechMinutesAgo>
//   node tools/pick-threshold.mjs 12 4
//
// Give it two windows: one where nobody was talking at the table, and a more
// recent one where somebody was. It reports what each looked like and what
// threshold separates them best.
//
// This exists because the alert threshold has to be re-derived whenever the
// microphone's gain setting changes. Gain determines how loud a given sound
// reads, so a threshold chosen at 50 dB gain means something different at
// 40 dB — the same conversation lands well below it, and the system goes quiet.

import { db } from "../db.js";

const QUIET_AGO = Number(process.argv[2] || 12);
const SPEECH_AGO = Number(process.argv[3] || 4);
const NODE = process.argv[4] || "ND-B1-01";

// calibrated_dba, not moving_average_dba. The moving average is only computed
// for readings the classifier already accepted as speech, so it is null for
// most rows and selecting on it silently returns almost nothing. Classification
// itself gates on calibrated_dba, which is what a threshold has to be chosen
// against.
const levels = async (fromMin, toMin) => (await db.query(
  `SELECT calibrated_dba::float AS v FROM noise_readings
   WHERE node_id = $1
     AND created_at >  NOW() - ($2 * INTERVAL '1 minute')
     AND created_at <= NOW() - ($3 * INTERVAL '1 minute')
     AND calibrated_dba IS NOT NULL`, [NODE, fromMin, toMin])).rows.map((r) => r.v);

const quiet = await levels(QUIET_AGO, SPEECH_AGO);
const speech = await levels(SPEECH_AGO, 0);

const stat = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, min: s[0], p10: q(0.10), median: q(0.5), p90: q(0.90), max: s[s.length - 1] };
};

const Q = stat(quiet), S = stat(speech);
console.log(`\n  ${NODE}`);
console.log(`  quiet window : ${QUIET_AGO}-${SPEECH_AGO} min ago`);
console.log(`  speech window: last ${SPEECH_AGO} min\n`);
if (!Q || !S) { console.log("  not enough readings in one of the windows"); process.exit(1); }

console.log("           n     min    p10  median    p90     max");
console.log(`  quiet  ${String(Q.n).padStart(4)}  ${Q.min.toFixed(1).padStart(6)} ${Q.p10.toFixed(1).padStart(6)} ${Q.median.toFixed(1).padStart(7)} ${Q.p90.toFixed(1).padStart(6)} ${Q.max.toFixed(1).padStart(7)}`);
console.log(`  speech ${String(S.n).padStart(4)}  ${S.min.toFixed(1).padStart(6)} ${S.p10.toFixed(1).padStart(6)} ${S.median.toFixed(1).padStart(7)} ${S.p90.toFixed(1).padStart(6)} ${S.max.toFixed(1).padStart(7)}`);
console.log(`\n  separation of medians: ${(S.median - Q.median).toFixed(1)} dB`);

// Sweep candidate thresholds. A useful one lets most speech through while
// letting little ambient through; the sustained rule then only has to bridge
// short gaps rather than manufacture a run out of nothing.
console.log("\n  threshold   speech passing   quiet passing");
let best = null;
for (let t = 35; t <= 55; t += 0.5) {
  const sp = speech.filter((v) => v >= t).length / speech.length;
  const qt = quiet.filter((v) => v >= t).length / quiet.length;
  const score = sp - qt;                       // want high speech, low ambient
  if (!best || score > best.score) best = { t, sp, qt, score };
  if (t % 1 === 0) {
    const bar = "#".repeat(Math.round(sp * 20)).padEnd(20) + " | " + "#".repeat(Math.round(qt * 20));
    console.log(`  ${t.toFixed(1).padStart(6)}      ${(100*sp).toFixed(0).padStart(3)}%           ${(100*qt).toFixed(0).padStart(3)}%   ${bar}`);
  }
}

console.log(`\n  Best separation at ${best.t.toFixed(1)} dBA:`);
console.log(`    ${(100*best.sp).toFixed(0)}% of speech readings pass, ${(100*best.qt).toFixed(0)}% of quiet readings pass`);
const settings = (await db.query(`SELECT threshold FROM settings ORDER BY id DESC LIMIT 1`)).rows[0];
console.log(`\n  Currently set to ${settings.threshold} dBA.`);
if (Math.abs(Number(settings.threshold) - best.t) >= 1) {
  console.log(`  To change it:  node tools/pick-threshold.mjs ${QUIET_AGO} ${SPEECH_AGO} ${NODE} --apply`);
}
if (process.argv.includes("--apply")) {
  const v = Math.round(best.t * 10) / 10;
  await db.query(
    `UPDATE settings SET threshold = $1, updated_at = NOW()
     WHERE id = (SELECT id FROM settings ORDER BY id DESC LIMIT 1)`, [v]);
  console.log(`\n  applied: threshold = ${v} dBA (was ${settings.threshold})`);
}
console.log("");
process.exit(0);
