// Can any single feature separate speech from ambient in this sample set?
//
//   node tools/separability.mjs --since 147
//
// Before tuning a threshold it is worth knowing whether one exists. For each
// feature this reports the best split available and how much the two classes
// overlap. A feature whose best split is near 50% accuracy carries no usable
// information, and no amount of threshold search will change that — the answer
// then is different features or a different sensor, not another grid search.

import { db } from "../db.js";

const sIdx = process.argv.indexOf("--since");
const SINCE = sIdx > -1 ? Number(process.argv[sIdx + 1]) : 147;

const rows = (await db.query(
  `SELECT label, band_ratio, modulation_depth, active_fraction, median_ratio
   FROM training_samples WHERE id >= $1 AND modulation_depth IS NOT NULL
   ORDER BY id`, [SINCE])).rows;

const speech = rows.filter((r) => r.label === "speech");
const other = rows.filter((r) => r.label !== "speech");
console.log(`\n${rows.length} samples from id ${SINCE}: ${speech.length} speech, ${other.length} other\n`);
if (!speech.length || !other.length) { console.log("need both classes"); process.exit(1); }

const FEATURES = [
  ["modulation depth", "modulation_depth"],
  ["active fraction",  "active_fraction"],
  ["median ratio",     "median_ratio"],
  ["band ratio",       "band_ratio"],
];

const fmt = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return `${q(0.1).toFixed(2)} - ${q(0.9).toFixed(2)} (med ${q(0.5).toFixed(2)})`;
};

for (const [name, col] of FEATURES) {
  const sp = speech.map((r) => Number(r[col]));
  const ot = other.map((r) => Number(r[col]));

  // Best single split, trying both directions.
  let best = { acc: 0 };
  const cuts = [...new Set([...sp, ...ot])].sort((a, b) => a - b);
  for (const c of cuts) {
    for (const dir of ["above", "below"]) {
      const tp = sp.filter((v) => dir === "above" ? v >= c : v <= c).length;
      const fp = ot.filter((v) => dir === "above" ? v >= c : v <= c).length;
      const acc = (tp + (ot.length - fp)) / (sp.length + ot.length);
      if (acc > best.acc) best = { acc, c, dir, tp, fp };
    }
  }

  console.log(`  ${name}`);
  console.log(`    speech  ${fmt(sp)}`);
  console.log(`    other   ${fmt(ot)}`);
  console.log(`    best split: ${best.dir} ${best.c.toFixed(2)}  ->  ` +
              `${best.tp}/${sp.length} speech, ${best.fp}/${ot.length} false  ` +
              `= ${(100*best.acc).toFixed(0)}% accuracy`);
  if (best.acc < 0.65) console.log(`    little usable separation (50% is a coin flip)`);
  console.log("");
}

console.log("  If every feature sits near 50-60%, these four measurements do not");
console.log("  describe the difference between conversation and room noise at this");
console.log("  distance. That is a sensing problem, not a tuning problem.\n");
process.exit(0);
