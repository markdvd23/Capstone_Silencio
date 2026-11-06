// Recalibrate a node's dBA scale from labelled samples.
//
//   node tools/recalibrate.mjs                 show the proposal, change nothing
//   node tools/recalibrate.mjs --apply         write it
//   node tools/recalibrate.mjs --apply --target 45
//
// Why this is needed: the MAX9814's automatic gain control boosts quiet input,
// so the absolute level a node reports is not a sound pressure level in any
// meaningful sense. Measured in a real library, silence read 58-75 dBA against
// a 48 dBA threshold — so the loudness gate passed every sample, including
// silence, and contributed nothing to the decision.
//
// What the AGC preserves is RELATIVE level within one environment: here the
// median of speech sat about 5 dB above the median of ambient. Anchoring the
// scale so ambient lands near a realistic library figure puts the threshold
// back in the range where that 5 dB actually separates something.
//
// This only shifts `offset`, which moves the whole scale up or down. `gain`
// controls the slope and cannot be fitted from these samples without a
// reference meter, so it is left alone.

import { db } from "../db.js";
import { calibrateAdcReading } from "../noisePipeline.js";

const APPLY = process.argv.includes("--apply");
const tIdx = process.argv.indexOf("--target");
const TARGET_QUIET_DBA = tIdx > -1 ? Number(process.argv[tIdx + 1]) : 45;

// Which node to recalibrate. Each sensor sits in its own spot and hears its own
// room, so a scale fitted for one does not describe the other - copying an
// offset between them is how a node ends up reporting a level it never measured.
const nIdx = process.argv.indexOf("--node");
const NODE = nIdx > -1 ? process.argv[nIdx + 1] : "ND-B1-01";

const cal = (await db.query(
  `SELECT node_id, gain, calibration_offset FROM noise_sensor_calibrations WHERE node_id = $1`,
  [NODE])).rows[0];
if (!cal) { console.log(`no calibration row for ${NODE}`); process.exit(1); }

// Only samples recorded in this environment AND at the current hardware gain.
// Bench recordings came from a different room, and samples taken before the
// MAX9814 gain pin was moved came from a different sensor configuration —
// mixing either in anchors the scale to a level that no longer exists.
const sIdx = process.argv.indexOf("--since");
const SINCE = sIdx > -1 ? Number(process.argv[sIdx + 1]) : 37;

const rows = (await db.query(
  `SELECT label, envelope FROM training_samples
   WHERE envelope IS NOT NULL AND id >= $1
   ORDER BY id`, [SINCE])).rows;

const peakOf = (e) => {
  const env = typeof e === "string" ? JSON.parse(e) : e;
  return Math.max(...env.map(Number).filter(Number.isFinite));
};
const dbaWith = (peak, offset) => calibrateAdcReading(peak, {
  gain: Number(cal.gain), offset, minDba: 30, maxDba: 110,
});

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const quietPeaks = rows.filter((r) => r.label === "quiet").map((r) => peakOf(r.envelope));
const speechPeaks = rows.filter((r) => r.label === "speech").map((r) => peakOf(r.envelope));

if (quietPeaks.length < 5 || speechPeaks.length < 5) {
  console.log(`Need at least 5 quiet and 5 speech samples from this room; have ${quietPeaks.length} and ${speechPeaks.length}.`);
  process.exit(1);
}

const oldOffset = Number(cal.calibration_offset);
const quietMedianNow = median(quietPeaks.map((p) => dbaWith(p, oldOffset)));
const speechMedianNow = median(speechPeaks.map((p) => dbaWith(p, oldOffset)));

// Shifting the offset shifts every reading by the same amount, so anchoring the
// ambient median to the target is a single subtraction.
const shift = TARGET_QUIET_DBA - quietMedianNow;
const newOffset = Number((oldOffset + shift).toFixed(1));

const quietMedianNew = median(quietPeaks.map((p) => dbaWith(p, newOffset)));
const speechMedianNew = median(speechPeaks.map((p) => dbaWith(p, newOffset)));

console.log(`\nRecalibrating ${NODE} from ${rows.length} samples recorded in this room`);
console.log(`(${quietPeaks.length} quiet, ${speechPeaks.length} speech)\n`);
console.log(`                        now      proposed`);
console.log(`  offset              ${String(oldOffset).padStart(6)}    ${String(newOffset).padStart(6)}`);
console.log(`  ambient median      ${quietMedianNow.toFixed(1).padStart(6)}    ${quietMedianNew.toFixed(1).padStart(6)} dBA`);
console.log(`  speech median       ${speechMedianNow.toFixed(1).padStart(6)}    ${speechMedianNew.toFixed(1).padStart(6)} dBA`);
console.log(`  separation          ${(speechMedianNow - quietMedianNow).toFixed(1).padStart(6)}    ${(speechMedianNew - quietMedianNew).toFixed(1).padStart(6)} dB`);
console.log(`\n  gain unchanged at ${cal.gain} (slope cannot be fitted without a reference meter)`);

const settings = (await db.query(`SELECT threshold FROM settings ORDER BY id DESC LIMIT 1`)).rows[0];
const THRESHOLD = Number(settings?.threshold ?? 48);

const gateStats = (offset) => {
  const q = quietPeaks.filter((p) => dbaWith(p, offset) >= THRESHOLD).length;
  const s = speechPeaks.filter((p) => dbaWith(p, offset) >= THRESHOLD).length;
  return { quietPassing: q, speechPassing: s };
};
const before = gateStats(oldOffset);
const after = gateStats(newOffset);

console.log(`\nWhat the ${THRESHOLD} dBA gate would let through:`);
console.log(`                      now                proposed`);
console.log(`  speech passing   ${String(before.speechPassing).padStart(3)}/${speechPeaks.length}              ${String(after.speechPassing).padStart(3)}/${speechPeaks.length}   (want: most)`);
console.log(`  ambient passing  ${String(before.quietPassing).padStart(3)}/${quietPeaks.length}              ${String(after.quietPassing).padStart(3)}/${quietPeaks.length}   (want: few)`);

if (!APPLY) {
  console.log(`\nNothing changed. Re-run with --apply to write it.\n`);
  process.exit(0);
}

await db.query(
  `UPDATE noise_sensor_calibrations
   SET calibration_offset = $1, updated_at = NOW() WHERE node_id = $2`,
  [newOffset, NODE]);

console.log(`\napplied: offset ${oldOffset} -> ${newOffset} for ${NODE}`);
console.log(`to undo:  UPDATE noise_sensor_calibrations SET calibration_offset = ${oldOffset} WHERE node_id = '${NODE}';`);
console.log(`\nStored readings keep the dBA they were recorded with. Only new readings`);
console.log(`use the new scale, so the learned baselines need recomputing:`);
console.log(`  POST /api/baselines/recompute   (or the Settings page)\n`);
process.exit(0);
