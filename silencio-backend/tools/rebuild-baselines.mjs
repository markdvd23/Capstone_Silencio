// Rebuild the learned baselines from recent readings only.
//
//   node tools/rebuild-baselines.mjs            show what would change
//   node tools/rebuild-baselines.mjs --apply
//   node tools/rebuild-baselines.mjs --apply --hours 2
//
// The adaptive baseline learns what a table normally sounds like and raises the
// alert threshold to sit above it. That is the right behaviour, but it means
// the baseline is expressed in whatever dBA scale was in force when the
// readings were taken — so any change to microphone gain or calibration
// invalidates every baseline learned before it.
//
// After the gain pin moved from 50 dB to 40 dB and the calibration offset was
// re-derived, the stored baselines still described the old, louder scale: a
// median of 49 dBA with an IQR of 8 produced an effective threshold of 67 dBA
// in a room that peaks near 52. Nothing could ever exceed it, so no violation
// was raised and the fixed threshold underneath was never reached.
//
// Recomputing over a short recent window uses only readings from the current
// configuration.

import { db } from "../db.js";
import { recomputeBaselines, loadNoiseSettings, loadBaseline, resolveThreshold } from "../noisePipeline.js";

const APPLY = process.argv.includes("--apply");
const hIdx = process.argv.indexOf("--hours");
const HOURS = hIdx > -1 ? Number(process.argv[hIdx + 1]) : 1.5;

const settings = await loadNoiseSettings();
const nodes = (await db.query(`SELECT node_id FROM devices ORDER BY node_id`)).rows.map((r) => r.node_id);

console.log(`\n  fixed threshold floor: ${settings.threshold} dBA`);
console.log(`  rebuilding from the last ${HOURS} hour(s) of readings\n`);

console.log("  before:");
for (const n of nodes) {
  const b = await loadBaseline(n);
  const t = resolveThreshold(b, settings);
  console.log(`    ${n}  effective ${String(t.value).padStart(6)} dBA  (${t.source})` +
    (b ? `  from median ${Number(b.median).toFixed(1)}, IQR ${Number(b.iqr).toFixed(1)}, n=${b.sampleCount}` : "  no baseline"));
}

const available = (await db.query(
  `SELECT node_id, COUNT(*)::int AS n,
          ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY calibrated_dba::double precision)::numeric,1) AS median
   FROM noise_readings
   WHERE created_at > NOW() - ($1 * INTERVAL '1 hour')
     AND NOT COALESCE(sustained_exceedance, FALSE) AND NOT COALESCE(snoozed, FALSE)
   GROUP BY node_id ORDER BY node_id`, [HOURS])).rows;
console.log(`\n  readings available in that window:`);
for (const r of available) {
  const enough = r.n >= settings.baseline_min_samples;
  console.log(`    ${r.node_id}  ${String(r.n).padStart(5)} readings, median ${r.median} dBA` +
    (enough ? "" : `   (below the ${settings.baseline_min_samples} minimum - will fall back to the fixed floor)`));
}

if (!APPLY) {
  console.log(`\n  Nothing changed. Re-run with --apply.\n`);
  process.exit(0);
}

// recomputeBaselines takes a window in days.
const days = HOURS / 24;
const n = await recomputeBaselines(days);
console.log(`\n  recomputed ${n} baseline profile(s)`);

console.log("\n  after:");
for (const nd of nodes) {
  const b = await loadBaseline(nd);
  const t = resolveThreshold(b, settings);
  console.log(`    ${nd}  effective ${String(t.value).padStart(6)} dBA  (${t.source})` +
    (b ? `  from median ${Number(b.median).toFixed(1)}, IQR ${Number(b.iqr).toFixed(1)}, n=${b.sampleCount}` : "  no baseline"));
}
console.log("");
process.exit(0);
