// Evaluate the DEPLOYED thresholds against samples they were never fitted on.
//
//   node tools/holdout.mjs --since 75
//
// This is the cleanest evaluation available, and it needs no cross-validation.
// The thresholds in noisePipeline.js were fitted by grid search over the
// original bench recordings. Every sample collected in the library afterwards
// is therefore genuinely unseen data for them: no refitting, no folds, no
// leakage to argue about.
//
// It is also more trustworthy here than k-fold. With ~36 samples each fold
// trains on ~28, which is too few to fit four thresholds stably, so every fold
// overfits its own training slice and fails on its test slice. That measures
// how much data the fitting procedure needs, not how well the detector works.

import { db } from "../db.js";
import { SPEECH_THRESHOLDS } from "../noisePipeline.js";
import { confusion, metrics, wilsonInterval } from "../evaluation.js";

const sIdx = process.argv.indexOf("--since");
const SINCE = sIdx > -1 ? Number(process.argv[sIdx + 1]) : 75;

const rows = (await db.query(
  `SELECT label, band_ratio, modulation_depth, active_fraction, median_ratio
   FROM training_samples
   WHERE modulation_depth IS NOT NULL AND id >= $1
   ORDER BY id`, [SINCE])).rows;

const samples = rows.map((r) => ({
  isSpeech: r.label === "speech",
  modulationDepth: Number(r.modulation_depth),
  activeFraction: Number(r.active_fraction),
  medianRatio: Number(r.median_ratio),
  bandRatio: Number(r.band_ratio),
}));

const speech = samples.filter((s) => s.isSpeech).length;
const pct = (v) => (v === null ? "n/a" : `${(100 * v).toFixed(1)}%`);

console.log(`\n${"=".repeat(66)}`);
console.log("HELD-OUT: deployed thresholds vs samples they never saw");
console.log("=".repeat(66));
console.log(`\n  thresholds  mod>=${SPEECH_THRESHOLDS.mod}  active>=${SPEECH_THRESHOLDS.active}` +
            `  median>=${SPEECH_THRESHOLDS.median}  band>=${SPEECH_THRESHOLDS.band}`);
console.log(`  fitted on   the original bench recordings`);
console.log(`  tested on   ${samples.length} samples from id ${SINCE} onward (${speech} speech, ${samples.length - speech} other)`);

const m = metrics(confusion(samples, SPEECH_THRESHOLDS));
console.log(`\n  Precision  ${pct(m.precision)}   of the alerts raised, how many were real speech`);
console.log(`  Recall     ${pct(m.recall)}   of the real conversations, how many were caught`);
console.log(`  F1         ${m.f1.toFixed(3)}`);
console.log(`  Accuracy   ${pct(m.accuracy)}`);
console.log(`\n  caught ${m.tp}, missed ${m.fn}, false alarms ${m.fp}, correctly ignored ${m.tn}`);

for (const [name, hits, total] of [
  ["Recall", m.tp, m.tp + m.fn],
  ["Precision", m.tp, m.tp + m.fp],
]) {
  const ci = wilsonInterval(hits, total);
  if (!ci) continue;
  const width = 100 * (ci.high - ci.low);
  console.log(`\n  ${name} 95% CI: ${pct(ci.low)} to ${pct(ci.high)}  (${width.toFixed(0)} points wide)`);
  if (width > 30) {
    console.log(`    Still wide. ${total} samples is not many; roughly four times as many`);
    console.log(`    would halve this.`);
  }
}
console.log("");
process.exit(0);
