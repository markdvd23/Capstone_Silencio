// Are the sensors actually reading sound?
//
//   node tools/sensor-check.mjs            (last 10 minutes)
//   node tools/sensor-check.mjs "1 hour"
//
// A node that has crashed, lost its microphone, or is having its readings
// duplicated by the uplink still *looks* fine on the dashboard — numbers keep
// arriving. This checks the things a dashboard cannot show: whether the values
// vary at all, whether two sensors in the same room track each other, and
// whether the same measurement is being stored more than once.
//
// It was written after all three of those turned out to be wrong at once.

import { db } from "../db.js";

const WINDOW = process.argv[2] || "10 minutes";
const pct = (v) => (v === null || v === undefined ? "n/a" : `${(100 * v).toFixed(1)}%`);

console.log(`\nSensor behaviour over the last ${WINDOW}\n${"=".repeat(58)}\n`);

const stats = (await db.query(
  `SELECT node_id, COUNT(*)::int AS n,
          ROUND(MIN(raw_adc)::numeric)       AS raw_min,
          ROUND(MAX(raw_adc)::numeric)       AS raw_max,
          ROUND(STDDEV(raw_adc)::numeric, 1) AS raw_sd,
          ROUND(MIN(calibrated_dba)::numeric, 1) AS dba_min,
          ROUND(MAX(calibrated_dba)::numeric, 1) AS dba_max,
          COUNT(*) FILTER (WHERE is_human_activity)::int AS speech
   FROM noise_readings
   WHERE created_at > NOW() - $1::interval
   GROUP BY node_id ORDER BY node_id`, [WINDOW])).rows;

if (!stats.length) {
  console.log("No readings in this window. Either the nodes are unpowered, the");
  console.log("coordinator cannot reach this machine, or the firewall is blocking");
  console.log("port 4000. Check the coordinator's serial output for '-> 200'.\n");
  process.exit(0);
}

console.table(stats);

console.log("Is each microphone responding, or stuck?");
for (const r of stats) {
  const spread = Number(r.raw_max) - Number(r.raw_min);
  const verdict =
    Number(r.raw_sd) < 5 ? "STUCK - barely varies. Check the wiring and the GAIN pin."
    : spread < 50        ? "very flat - little sound reaching it"
    : "responding";
  console.log(`  ${r.node_id}  raw ${r.raw_min}-${r.raw_max} (sd ${r.raw_sd})  -> ${verdict}`);
  console.log(`             ${r.dba_min}-${r.dba_max} dBA, ${r.speech}/${r.n} flagged as speech`);
}

// Two sensors in one room should rise and fall together. Without an SPL meter
// they are the only reference each other has, and disagreement says more than
// either number does alone.
if (stats.length >= 2) {
  const [a, b] = stats.slice(0, 2).map((s) => s.node_id);
  const p = (await db.query(
    `WITH x AS (SELECT date_trunc('second', created_at) t, AVG(calibrated_dba) v
                FROM noise_readings WHERE node_id=$2 AND created_at > NOW() - $1::interval GROUP BY 1),
          y AS (SELECT date_trunc('second', created_at) t, AVG(calibrated_dba) v
                FROM noise_readings WHERE node_id=$3 AND created_at > NOW() - $1::interval GROUP BY 1)
     SELECT COUNT(*)::int AS pairs,
            ROUND(AVG(ABS(x.v - y.v))::numeric, 2) AS avg_gap,
            ROUND(CORR(x.v, y.v)::numeric, 3)      AS correlation
     FROM x JOIN y ON x.t = y.t`, [WINDOW, a, b])).rows[0];

  console.log(`\nDo ${a} and ${b} agree?`);
  if (!p?.pairs) {
    console.log("  no simultaneous readings to compare");
  } else {
    console.log(`  ${p.pairs} simultaneous samples, average difference ${p.avg_gap} dBA`);
    const c = p.correlation === null ? null : Number(p.correlation);
    console.log(`  correlation ${p.correlation ?? "n/a"}` +
      (c === null ? "" : c > 0.6 ? "  - tracking the same events"
       : c > 0.2 ? "  - weakly related, expected if they sit far apart"
       : "  - NOT tracking together; check placement or a faulty microphone"));
  }
}

// The same measurement stored twice is worse than untidy: sustained-exceedance
// confirmation counts consecutive readings over the threshold, so duplicates
// shorten the time to a violation that never really happened.
const dupes = (await db.query(
  `SELECT node_id, raw_adc, COUNT(*)::int AS copies,
          ROUND(EXTRACT(EPOCH FROM (MAX(created_at) - MIN(created_at)))::numeric, 2) AS spread_s
   FROM noise_readings
   WHERE created_at > NOW() - $1::interval
   GROUP BY node_id, raw_adc HAVING COUNT(*) > 1
   ORDER BY copies DESC LIMIT 8`, [WINDOW])).rows;

console.log("\nDuplicate readings");
const suspicious = dupes.filter((d) => Number(d.spread_s) < 3);
if (!suspicious.length) {
  console.log("  none within 3 seconds - the uplink is not double-reporting.");
  if (dupes.length) {
    console.log("  (repeats seconds apart are just the same integer recurring - normal)");
  }
} else {
  console.table(suspicious);
  console.log("  Identical values within a few seconds are the SAME measurement stored");
  console.log("  twice. Causes seen before: the coordinator re-sending an unconsumed");
  console.log("  slot, or a node posting the same reading on both uplink paths.");
}

console.log();
process.exit(0);
