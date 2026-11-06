// Choose classifier thresholds from LIVE readings, not prompted samples.
//
//   node tools/live-tune.mjs <quietMinutesAgo> <speechMinutesAgo> [node]
//   node tools/live-tune.mjs 6 2 ND-B1-02
//
// The labelled samples have a bias that only showed up once live trials
// disagreed with them. The prompt says "make the sound now", so every recording
// starts with the speaker beginning to talk, and that onset produces a large
// envelope swing. Continuous conversation has no onset — it is already running
// when the second begins — so its modulation depth is far lower. Thresholds
// fitted on prompted samples therefore reject exactly the sound the system is
// meant to catch.
//
// Readings captured while the room was simply being itself have no such bias.
// This compares a quiet window against a talking window and reports what
// separates them.

import { db } from "../db.js";

const QUIET_AGO = Number(process.argv[2] || 6);
const SPEECH_AGO = Number(process.argv[3] || 2);
const NODE = process.argv[4] || "ND-B1-02";
const APPLY = process.argv.includes("--apply");

const grab = async (fromMin, toMin) => (await db.query(
  `SELECT modulation_depth::float AS depth, active_fraction::float AS active,
          median_ratio::float AS median, speech_score::float AS band,
          calibrated_dba::float AS dba
   FROM noise_readings
   WHERE node_id = $1
     AND created_at >  NOW() - ($2 * INTERVAL '1 minute')
     AND created_at <= NOW() - ($3 * INTERVAL '1 minute')
     AND modulation_depth IS NOT NULL`, [NODE, fromMin, toMin])).rows;

const quiet = await grab(QUIET_AGO, SPEECH_AGO);
const speech = await grab(SPEECH_AGO, 0);

console.log(`\n  ${NODE}   quiet: ${QUIET_AGO}-${SPEECH_AGO} min ago   speech: last ${SPEECH_AGO} min`);
console.log(`  ${quiet.length} quiet readings, ${speech.length} speech readings\n`);
if (quiet.length < 10 || speech.length < 10) {
  console.log("  need at least 10 readings in each window");
  process.exit(1);
}

const show = (name, key) => {
  const q = quiet.map((r) => r[key]).sort((a, b) => a - b);
  const s = speech.map((r) => r[key]).sort((a, b) => a - b);
  const m = (a) => a[Math.floor(a.length / 2)];
  console.log(`  ${name.padEnd(16)} quiet med ${m(q).toFixed(2)}   speech med ${m(s).toFixed(2)}`);
};
show("modulation depth", "depth");
show("active fraction", "active");
show("median ratio", "median");
show("band ratio", "band");
show("level dBA", "dba");

// Search the same four gates, but fitted to live behaviour.
const GRID = {
  mod:    [0.60, 0.70, 0.80, 0.90, 0.95, 1.00, 1.05, 1.10, 1.20, 1.30],
  active: [0.10, 0.20, 0.30, 0.50, 0.70, 0.90],
  median: [0.02, 0.05, 0.10, 0.20, 0.30, 0.40],
  band:   [0.05, 0.10, 0.15, 0.20, 0.25, 0.30],
};
const passes = (r, t) => r.depth >= t.mod && r.active >= t.active && r.median >= t.median && r.band >= t.band;

let best = null;
for (const mod of GRID.mod) for (const active of GRID.active)
for (const median of GRID.median) for (const band of GRID.band) {
  const t = { mod, active, median, band };
  const tp = speech.filter((r) => passes(r, t)).length / speech.length;
  const fp = quiet.filter((r) => passes(r, t)).length / quiet.length;
  // Detection has to be frequent enough for the sustained rule to bridge gaps,
  // while ambient stays rare enough that it never strings together.
  if (tp < 0.4) continue;
  const score = tp - 2 * fp;      // false alarms cost double
  if (!best || score > best.score) best = { t, tp, fp, score };
}

console.log("\n  Current deployed thresholds:  mod>=1.20 active>=0.30 median>=0.05 band>=0.10");
const cur = { mod: 1.2, active: 0.3, median: 0.05, band: 0.1 };
const curTp = speech.filter((r) => passes(r, cur)).length / speech.length;
const curFp = quiet.filter((r) => passes(r, cur)).length / quiet.length;
console.log(`    catches ${(100*curTp).toFixed(0)}% of speech readings, ${(100*curFp).toFixed(0)}% of quiet readings`);

if (!best) { console.log("\n  No setting reaches 40% detection on live speech."); process.exit(0); }
console.log(`\n  Best on live data:  mod>=${best.t.mod} active>=${best.t.active} median>=${best.t.median} band>=${best.t.band}`);
console.log(`    catches ${(100*best.tp).toFixed(0)}% of speech readings, ${(100*best.fp).toFixed(0)}% of quiet readings`);

if (APPLY) {
  console.log(`\n  These are compiled constants in noisePipeline.js, not settings rows.`);
  console.log(`  Edit MIN_MODULATION_DEPTH / MIN_ACTIVE_FRACTION / MIN_MEDIAN_RATIO /`);
  console.log(`  MIN_BAND_RATIO to the values above, then restart the backend.`);
}
console.log("");
process.exit(0);
