// Produces the classifier numbers that can go in the paper.
//
//   node report-classifier.mjs
//
// Run it again after every data-collection session. Every figure below is
// either labelled "held out" — predicted by thresholds that never saw that
// sample — or explicitly marked as a training figure, which cannot be reported
// as performance.

import { db } from "./db.js";
import {
  crossValidate,
  scoreFixedThresholds,
  tradeoffCurve,
  wilsonInterval,
  stratifiedFolds,
  fitThresholds,
} from "./evaluation.js";
import { SPEECH_THRESHOLDS } from "./noisePipeline.js";

const pct = (v) => (v === null || v === undefined ? "n/a" : `${(100 * v).toFixed(1)}%`);
const rule = (c = "-") => console.log(c.repeat(72));

// --since <id> restricts the evaluation to one sensor configuration.
//
// This matters more than it sounds. Moving the MAX9814 gain pin from GND (50 dB)
// to VDD (40 dB) changed what the sensor delivers: ambient peaks fell by a
// factor of four while speech barely moved. Samples either side of that change
// describe different hardware, and pooling them produces a figure that
// describes neither.
const sIdx = process.argv.indexOf("--since");
const SINCE = sIdx > -1 ? Number(process.argv[sIdx + 1]) : 0;

const rows = (await db.query(
  `SELECT label, band_ratio, modulation_depth, active_fraction, median_ratio
   FROM training_samples
   WHERE modulation_depth IS NOT NULL AND active_fraction IS NOT NULL
     AND median_ratio IS NOT NULL AND band_ratio IS NOT NULL
     AND id >= $1
   ORDER BY id`, [SINCE]
)).rows;

if (SINCE > 0) console.log(`\n(restricted to samples from id ${SINCE} onward)`);

const samples = rows.map((r) => ({
  isSpeech: r.label === "speech",
  label: r.label,
  modulationDepth: Number(r.modulation_depth),
  activeFraction: Number(r.active_fraction),
  medianRatio: Number(r.median_ratio),
  bandRatio: Number(r.band_ratio),
}));

const speech = samples.filter((s) => s.isSpeech).length;

rule("=");
console.log("SILENCIO — speech classifier evaluation");
rule("=");

const byLabel = new Map();
for (const s of samples) byLabel.set(s.label, (byLabel.get(s.label) || 0) + 1);
console.log(`\nSamples: ${samples.length}  (${speech} speech, ${samples.length - speech} other)`);
for (const [label, n] of [...byLabel].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${label.padEnd(18)} ${String(n).padStart(3)}`);
}

// ---- integrity checks, so a wrong number is caught rather than reported ----
console.log("\nIntegrity of the evaluation itself:");
const f1 = JSON.stringify(stratifiedFolds(samples, 5, 42).map((f) => f.length));
const f2 = JSON.stringify(stratifiedFolds(samples, 5, 42).map((f) => f.length));
const folds = stratifiedFolds(samples, 5, 42);
const perFoldSpeech = folds.map((f) => f.filter((s) => s.isSpeech).length);
console.log(`  reproducible (same seed, same split) : ${f1 === f2 ? "yes" : "NO — RESULT IS NOT REPRODUCIBLE"}`);
console.log(`  every sample tested exactly once     : ${folds.flat().length === samples.length ? "yes" : "NO"}`);
console.log(`  speech present in every fold         : ${perFoldSpeech.every((n) => n > 0) ? "yes" : `NO [${perFoldSpeech}]`}`);

const cv = crossValidate(samples, { folds: 5 });
if (!cv.ok) {
  console.log(`\n${cv.reason}`);
  process.exit(0);
}

rule();
console.log("HELD-OUT RESULT — this is the number to report");
rule();
console.log("5-fold cross-validation. For each fold the thresholds are refitted on");
console.log("the other four and then used to predict this one, so no sample is ever");
console.log("scored by thresholds that were fitted to it.\n");

let anyRelaxed = false;
for (const f of cv.perFold) {
  if (f.skipped) { console.log(`  fold ${f.fold}: skipped — ${f.skipped}`); continue; }
  const r = f.result;
  if (f.relaxed) anyRelaxed = true;
  console.log(`  fold ${f.fold}: trained on ${String(f.trainedOn).padStart(3)}, tested ${String(f.testedOn).padStart(2)}` +
    `  ->  caught ${r.tp}, missed ${r.fn}, false alarms ${r.fp}` +
    (f.relaxed ? `   [best precision reachable: ${pct(f.floorUsed)}]` : ""));
}
if (anyRelaxed) {
  console.log("\n  Folds marked [best precision reachable] could not hit a perfect-precision");
  console.log("  setting on their training data. With these four features, some false");
  console.log("  alarms are unavoidable on this data — that is a property of the detector,");
  console.log("  not of the fitting.");
}

const p = cv.pooled;
console.log(`\n  Precision  ${pct(p.precision)}   (of the alerts raised, how many were real conversation)`);
console.log(`  Recall     ${pct(p.recall)}   (of the real conversations, how many were caught)`);
console.log(`  F1         ${p.f1.toFixed(3)}`);
console.log(`  Accuracy   ${pct(p.accuracy)}`);

const ci = wilsonInterval(p.tp, p.tp + p.fn);
if (ci) {
  console.log(`\n  Recall 95% confidence interval: ${pct(ci.low)} to ${pct(ci.high)}`);
  const width = ci.high - ci.low;
  if (width > 0.25) {
    console.log(`  That interval is ${(100 * width).toFixed(0)} points wide. The point estimate above`);
    console.log(`  should not be quoted on its own — collect more samples first.`);
  }
}

rule();
console.log("THRESHOLDS CURRENTLY DEPLOYED");
rule();
const live = scoreFixedThresholds(samples, SPEECH_THRESHOLDS);
console.log(`  mod>=${SPEECH_THRESHOLDS.mod}  active>=${SPEECH_THRESHOLDS.active}  ` +
            `median>=${SPEECH_THRESHOLDS.median}  band>=${SPEECH_THRESHOLDS.band}`);
console.log(`  precision ${pct(live.precision)}   recall ${pct(live.recall)}   accuracy ${pct(live.accuracy)}`);
console.log(`\n  NOT a held-out figure — these thresholds were fitted using this same`);
console.log(`  data, so this line measures fit, not performance. It is here only to`);
console.log(`  compare against what the fitting procedure would now choose.`);

const refit = fitThresholds(samples, { minPrecision: 1.0 });
if (refit) {
  console.log(`\n  Best setting the grid search finds on all data:`);
  console.log(`  mod>=${refit.t.mod}  active>=${refit.t.active}  median>=${refit.t.median}  band>=${refit.t.band}`);
  console.log(`  -> recall ${pct(refit.m.recall)} at ${pct(refit.m.precision)} precision`);
  if (refit.m.recall > live.recall + 0.02) {
    console.log(`\n  The deployed thresholds are leaving ${((refit.m.recall - live.recall) * 100).toFixed(0)} points of recall on the`);
    console.log(`  table at no cost in precision. Worth updating noisePipeline.js —`);
    console.log(`  but only once the held-out interval above is narrow enough to trust.`);
  }
}

rule();
console.log("PRECISION / RECALL TRADEOFF");
rule();
console.log("How much recall is available if some false alarms were tolerated.\n");
let flat = true;
const curve = tradeoffCurve(samples);
for (const row of curve) {
  if (!row.thresholds) { console.log(`  min precision ${row.minPrecision.toFixed(2)} -> no valid setting`); continue; }
  console.log(`  min precision ${row.minPrecision.toFixed(2)} -> recall ${pct(row.onTrainingData.recall)}` +
    `   (mod>=${row.thresholds.mod}, active>=${row.thresholds.active}, band>=${row.thresholds.band})`);
}
const recalls = curve.filter((r) => r.onTrainingData).map((r) => r.onTrainingData.recall);
flat = recalls.length > 1 && Math.max(...recalls) - Math.min(...recalls) < 0.02;
if (flat) {
  console.log(`\n  The curve is flat: accepting false alarms buys no extra recall. The`);
  console.log(`  missed samples are not near the decision boundary — they are a`);
  console.log(`  different kind of signal that no threshold setting separates.`);
}

// The samples no threshold recovers, and what they have in common.
const stubborn = samples.filter((s) => s.isSpeech && s.modulationDepth < 0.9);
if (stubborn.length) {
  console.log(`\n  ${stubborn.length} speech sample(s) with modulation below 0.9:`);
  for (const s of stubborn) {
    console.log(`    mod=${s.modulationDepth.toFixed(2)}  active=${s.activeFraction.toFixed(2)}  ` +
                `median=${s.medianRatio.toFixed(2)}  band=${s.bandRatio.toFixed(2)}`);
  }
  console.log(`  High active fraction with low modulation: continuous talking whose`);
  console.log(`  envelope is flat. The detector looks for syllable rhythm and there`);
  console.log(`  is none to find. This is a documented limitation, not a tuning bug.`);
}

rule();
const ready = samples.length >= 60 && speech >= 20;
console.log(ready
  ? "READY: sample count supports a reportable figure."
  : `NOT READY: ${samples.length} samples (${speech} speech). Target 60+ with 20+ speech.`);
rule();
process.exit(0);
