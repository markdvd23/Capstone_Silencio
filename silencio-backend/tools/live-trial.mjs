// Measure what the SYSTEM does, not what the classifier does.
//
//   node tools/live-trial.mjs quiet 5      5 minutes with nobody talking
//   node tools/live-trial.mjs speech 5     5 minutes of conversation
//
// Every accuracy figure elsewhere in this project scores one second of audio at
// a time. That is not what the system alerts on. A violation needs sustained
// exceedance across consecutive readings, so an isolated misclassification
// raises nothing — the per-second precision understates the system by however
// much that filtering removes.
//
// What a librarian actually experiences is alerts per hour, and how long a
// conversation runs before anyone is told. Neither has ever been measured.
//
// Run this with the node sitting where it would really be deployed. During a
// "quiet" run nobody at the monitored table talks; ambient room noise is part
// of what is being tested, not something to eliminate.

import { db } from "../db.js";

const MODE = (process.argv[2] || "").toLowerCase();
const MINUTES = Number(process.argv[3] || 5);
const NODE = process.argv[4] || "ND-B1-01";

if (!["quiet", "speech"].includes(MODE)) {
  console.log("usage: node tools/live-trial.mjs <quiet|speech> [minutes] [node_id]");
  console.log("  quiet   nobody talks at the table - counts false alarms");
  console.log("  speech  hold a conversation      - counts detections and latency");
  process.exit(1);
}

const started = new Date();
const settings = (await db.query(`SELECT threshold FROM settings ORDER BY id DESC LIMIT 1`)).rows[0];

console.log(`\n${"=".repeat(64)}`);
console.log(`LIVE TRIAL - ${MODE.toUpperCase()} - ${MINUTES} minute(s) - ${NODE}`);
console.log("=".repeat(64));
console.log(MODE === "quiet"
  ? "\n  Do NOT talk at the monitored table. Let the room be whatever it is.\n  Any violation raised in this window is a false alarm."
  : "\n  Hold a normal conversation at the table for the whole window.\n  Any violation raised is a correct detection; the first one is the latency.");
console.log(`\n  started ${started.toLocaleTimeString()}   ends ${new Date(started.getTime() + MINUTES*60000).toLocaleTimeString()}`);
console.log(`  alert threshold ${settings?.threshold ?? "?"} dBA\n`);

const seen = new Set();
let firstViolationAt = null;
let readings = 0;

const tick = async () => {
  const v = await db.query(
    `SELECT id, dba, created_at FROM noise_violations
     WHERE node_id = $1 AND created_at >= $2 ORDER BY created_at`, [NODE, started]);
  for (const row of v.rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const secs = Math.round((new Date(row.created_at) - started) / 1000);
    if (firstViolationAt === null) firstViolationAt = secs;
    console.log(`  [${String(secs).padStart(4)}s] violation #${row.id} at ${Number(row.dba).toFixed(1)} dBA`);
  }
  const r = await db.query(
    `SELECT COUNT(*)::int c FROM noise_readings WHERE node_id = $1 AND created_at >= $2`,
    [NODE, started]);
  readings = r.rows[0].c;
};

const endAt = started.getTime() + MINUTES * 60000;
let lastProgress = 0;
while (Date.now() < endAt) {
  await tick();
  const elapsed = Math.round((Date.now() - started.getTime()) / 1000);
  if (elapsed - lastProgress >= 60) {
    lastProgress = elapsed;
    console.log(`  ... ${elapsed}s elapsed, ${readings} reading(s), ${seen.size} violation(s)`);
  }
  await new Promise((r) => setTimeout(r, 2000));
}
await tick();

const mins = MINUTES;
console.log(`\n${"-".repeat(64)}`);
console.log(`  readings received   ${readings}   (${(readings/mins).toFixed(1)} per minute)`);
console.log(`  violations raised   ${seen.size}`);

if (readings === 0) {
  console.log(`\n  No readings arrived. The node is not reporting - check power and network.`);
} else if (MODE === "quiet") {
  const perHour = (seen.size / mins) * 60;
  console.log(`\n  FALSE ALARM RATE: ${perHour.toFixed(1)} per hour`);
  if (seen.size === 0) {
    console.log(`  No false alarms in ${mins} minute(s). The sustained-exceedance rule is`);
    console.log(`  filtering the per-second misclassifications - isolated false positives`);
    console.log(`  do not survive it.`);
  } else if (perHour <= 2) {
    console.log(`  Low enough to be workable; staff can dismiss a couple an hour.`);
  } else {
    console.log(`  High. Above roughly 2-3 an hour staff learn to ignore the system,`);
    console.log(`  which is worse than not having it.`);
  }
  console.log(`\n  Note: ${mins} minute(s) is a short window. A zero here means "less than`);
  console.log(`  about ${(60/mins).toFixed(0)} per hour", not "never".`);
} else {
  if (seen.size === 0) {
    console.log(`\n  NOT DETECTED in ${mins} minute(s) of conversation. The system missed it.`);
  } else {
    console.log(`\n  DETECTED after ${firstViolationAt}s`);
    console.log(`  ${seen.size} violation(s) total during the conversation.`);
    if (firstViolationAt <= 30) console.log(`  Fast enough to act on while the conversation is still happening.`);
    else console.log(`  Slow - the conversation may be over before staff are told.`);
  }
}
console.log("");
process.exit(0);
