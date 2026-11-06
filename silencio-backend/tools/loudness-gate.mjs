// Does the loudness gate rescue the classifier's false alarms?
//
//   node tools/loudness-gate.mjs
//
// The speech classifier is only half the decision. A violation needs BOTH
// `is_human_activity` AND a level over the dBA threshold, so a misclassified
// quiet second may never trigger anything. Precision measured on the classifier
// alone therefore understates the system — and recall measured that way
// overstates it, because a correctly-identified conversation that is too quiet
// still raises nothing.
//
// This scores the two stages together, using each sample's own envelope to
// recover the level the pipeline would have seen.

import { db } from "../db.js";
import { calibrateAdcReading } from "../noisePipeline.js";

// --since <id> restricts to one sensor configuration. Samples recorded at a
// different MAX9814 gain setting are not comparable: the gain pin change moved
// ambient peaks by a factor of four.
const sIdx = process.argv.indexOf("--since");
const SINCE = sIdx > -1 ? Number(process.argv[sIdx + 1]) : 0;

const rows = (await db.query(
  `SELECT id, label, envelope, predicted, created_at
   FROM training_samples
   WHERE envelope IS NOT NULL AND id >= $1
   ORDER BY id`, [SINCE])).rows;

const cal = (await db.query(
  `SELECT gain, calibration_offset FROM noise_sensor_calibrations ORDER BY node_id LIMIT 1`)).rows[0];
const settings = (await db.query(`SELECT threshold FROM settings ORDER BY id DESC LIMIT 1`)).rows[0];
const THRESHOLD = Number(settings?.threshold ?? 48);

console.log(`\nTwo-stage evaluation: classifier AND loudness gate (${THRESHOLD} dBA)\n`);
console.log(`calibration in use: gain ${cal?.gain}, offset ${cal?.calibration_offset}\n`);

const scored = rows.map((r) => {
  const env = typeof r.envelope === "string" ? JSON.parse(r.envelope) : r.envelope;
  // The node reports peak-to-peak per burst; the envelope holds per-slice peaks,
  // so the loudest slice is the closest stand-in for what was sent.
  const peak = Math.max(...env.map(Number).filter(Number.isFinite));
  // Field names here are calibrateAdcReading's, not the database column names
  // (the table uses calibration_offset / min_dba / max_dba). Passing the column
  // names produced NaN for every sample and a confident, meaningless result.
  const dba = calibrateAdcReading(peak, {
    gain: Number(cal?.gain ?? 1),
    offset: Number(cal?.calibration_offset ?? 40),
    minDba: 30,
    maxDba: 110,
  });
  return {
    id: r.id,
    isSpeech: r.label === "speech",
    label: r.label,
    classifier: r.predicted === true,
    dba,
    loudEnough: dba >= THRESHOLD,
  };
});

const show = (title, filter) => {
  const g = scored.filter(filter);
  if (!g.length) return;
  const d = g.map((x) => x.dba).sort((a, b) => a - b);
  console.log(`  ${title.padEnd(34)} n=${String(g.length).padStart(3)}  dBA ${d[0].toFixed(1)}-${d[d.length-1].toFixed(1)}  median ${d[Math.floor(d.length/2)].toFixed(1)}`);
};

console.log("Loudness by class:");
show("speech", (x) => x.isSpeech);
show("quiet", (x) => x.label === "quiet");
show("impact", (x) => x.label === "impact");
show("repeated_impact", (x) => x.label === "repeated_impact");

console.log("\nDoes loudness alone separate speech from quiet?");
const sp = scored.filter((x) => x.isSpeech).map((x) => x.dba);
const qt = scored.filter((x) => x.label === "quiet").map((x) => x.dba);
const overlapLow = Math.max(Math.min(...sp), Math.min(...qt));
const overlapHigh = Math.min(Math.max(...sp), Math.max(...qt));
console.log(overlapHigh > overlapLow
  ? `  No - they overlap between ${overlapLow.toFixed(1)} and ${overlapHigh.toFixed(1)} dBA.`
  : `  Yes - the ranges do not overlap.`);

const score = (predFn, name) => {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const x of scored) {
    const p = predFn(x);
    if (x.isSpeech && p) tp++;
    else if (x.isSpeech && !p) fn++;
    else if (!x.isSpeech && p) fp++;
    else tn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  console.log(`\n  ${name}`);
  console.log(`    precision ${precision === null ? "n/a" : (100*precision).toFixed(1) + "%"}` +
              `   recall ${recall === null ? "n/a" : (100*recall).toFixed(1) + "%"}` +
              `   (caught ${tp}, missed ${fn}, false alarms ${fp})`);
  return { precision, recall, fp };
};

console.log("\n" + "-".repeat(70));
console.log("What each stage contributes (on the fitting data - not held out)");
console.log("-".repeat(70));
score((x) => x.classifier, "classifier alone");
score((x) => x.loudEnough, "loudness gate alone");
const both = score((x) => x.classifier && x.loudEnough, "both together - what the system actually does");

console.log("\n" + "-".repeat(70));
if (both.fp === 0) {
  console.log("The loudness gate removes every classifier false alarm: quiet seconds");
  console.log("that were misread as speech were never loud enough to raise anything.");
} else {
  console.log(`${both.fp} false alarm(s) survive the loudness gate - these are non-speech`);
  console.log("sounds that were both misclassified AND loud enough to trigger.");
}
console.log("");
process.exit(0);
