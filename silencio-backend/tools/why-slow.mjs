// Why did a conversation take so long to raise a violation?
//
//   node tools/why-slow.mjs 15          look at the last 15 minutes
//
// A violation needs two things at once, sustained: the classifier calling the
// second speech, AND the moving average over the alert threshold. Detection is
// slow when one of them keeps dropping out, and which one it is decides what
// to change. Guessing between them is how a threshold gets moved in the wrong
// direction.

import { db } from "../db.js";

const MINUTES = Number(process.argv[2] || 15);
const NODE = process.argv[3] || "ND-B1-02";

const settings = (await db.query(
  `SELECT threshold FROM settings ORDER BY id DESC LIMIT 1`)).rows[0];
const THRESHOLD = Number(settings?.threshold ?? 48);

const rows = (await db.query(
  `SELECT to_char(created_at,'HH24:MI:SS') AS at,
          ROUND(calibrated_dba::numeric,1)     AS dba,
          ROUND(moving_average_dba::numeric,1) AS avg,
          is_human_activity AS speech,
          sustained_exceedance AS sustained
   FROM noise_readings
   WHERE node_id = $1 AND created_at > NOW() - ($2 * INTERVAL '1 minute')
   ORDER BY created_at`, [NODE, MINUTES])).rows;

if (!rows.length) { console.log("no readings in this window"); process.exit(0); }

console.log(`\n${rows.length} readings over the last ${MINUTES} min   threshold ${THRESHOLD} dBA\n`);

let bothCount = 0, speechOnly = 0, loudOnly = 0, neither = 0;
for (const r of rows) {
  const loud = Number(r.avg ?? r.dba) >= THRESHOLD;
  const sp = r.speech === true;
  if (sp && loud) bothCount++;
  else if (sp) speechOnly++;
  else if (loud) loudOnly++;
  else neither++;
}

const pc = (n) => `${((100 * n) / rows.length).toFixed(0)}%`;
console.log("  What each reading satisfied:");
console.log(`    both speech AND loud enough   ${String(bothCount).padStart(4)}  ${pc(bothCount).padStart(4)}   <- only these can build a violation`);
console.log(`    speech but too quiet          ${String(speechOnly).padStart(4)}  ${pc(speechOnly).padStart(4)}`);
console.log(`    loud enough but not speech    ${String(loudOnly).padStart(4)}  ${pc(loudOnly).padStart(4)}`);
console.log(`    neither                       ${String(neither).padStart(4)}  ${pc(neither).padStart(4)}`);

// A violation needs consecutive qualifying readings. One dropout resets the run,
// so the longest run matters more than the total count.
let run = 0, bestRun = 0, runs = [];
for (const r of rows) {
  const ok = r.speech === true && Number(r.avg ?? r.dba) >= THRESHOLD;
  if (ok) { run++; bestRun = Math.max(bestRun, run); }
  else { if (run) runs.push(run); run = 0; }
}
if (run) runs.push(run);
console.log(`\n  Longest unbroken run of qualifying readings: ${bestRun}`);
if (runs.length) {
  console.log(`  Runs seen: ${runs.slice(0, 20).join(", ")}${runs.length > 20 ? " ..." : ""}`);
}

const dbas = rows.map((r) => Number(r.avg ?? r.dba)).sort((a, b) => a - b);
const med = dbas[Math.floor(dbas.length / 2)];
console.log(`\n  Moving average: ${dbas[0].toFixed(1)} to ${dbas[dbas.length-1].toFixed(1)} dBA, median ${med.toFixed(1)}`);
console.log(`  Threshold sits at ${THRESHOLD}, which is ${(med - THRESHOLD >= 0 ? "+" : "")}${(med - THRESHOLD).toFixed(1)} dB from the median.`);

const speechRows = rows.filter((r) => r.speech === true).map((r) => Number(r.avg ?? r.dba));
if (speechRows.length) {
  const over = speechRows.filter((d) => d >= THRESHOLD).length;
  console.log(`\n  Of ${speechRows.length} readings the classifier called speech, ${over} were also loud enough (${pc(over)} of all readings).`);
  const s = [...speechRows].sort((a, b) => a - b);
  console.log(`  Their levels: ${s[0].toFixed(1)} to ${s[s.length-1].toFixed(1)}, median ${s[Math.floor(s.length/2)].toFixed(1)} dBA`);
}

console.log("\n  Reading this:");
console.log("    Mostly 'speech but too quiet'  -> the threshold is too high for this room.");
console.log("    Mostly 'loud but not speech'   -> the classifier is missing the speech.");
console.log("    Short broken runs              -> either one dropping out intermittently;");
console.log("                                      the sustained rule then never completes.");
console.log("");
process.exit(0);
