// How much real level difference survives the microphone's AGC?
//
//   node tools/agc-check.mjs
//
// The MAX9814 applies automatic gain control that cannot be switched off. It
// exists to keep quiet sources audible, which is the opposite of what a sound
// level meter needs: it compresses the distance between a loud near source and
// a quiet far one.
//
// That matters because the system's actual job is not "is anyone speaking"
// but "is THIS table being disruptive". A conversation across the room should
// not trigger anything. The only thing that separates those two cases is level.
//
// Talking at the sensor versus conversation at the far side of a room is
// roughly a 15-25 dB difference in reality. This measures what is left of it
// in the recorded samples.

import { db } from "../db.js";

// --since <id> restricts the comparison to samples recorded after a hardware
// change, so a before/after is not diluted by the earlier configuration.
const sIdx = process.argv.indexOf("--since");
const SINCE = sIdx > -1 ? Number(process.argv[sIdx + 1]) : 37;

const rows = (await db.query(
  `SELECT id, label, envelope FROM training_samples
   WHERE envelope IS NOT NULL AND id >= $1 ORDER BY id`, [SINCE])).rows;

console.log(`\n(samples from id ${SINCE} onward: ${rows.length})`);

const peakOf = (e) => {
  const env = typeof e === "string" ? JSON.parse(e) : e;
  return Math.max(...env.map(Number).filter(Number.isFinite));
};
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

const byLabel = new Map();
for (const r of rows) {
  if (!byLabel.has(r.label)) byLabel.set(r.label, []);
  byLabel.get(r.label).push(peakOf(r.envelope));
}

console.log("\nRaw ADC peak by class - what the sensor actually delivered\n");
console.log("  class              n     min    median     max");
for (const [label, peaks] of [...byLabel].sort()) {
  const s = [...peaks].sort((a, b) => a - b);
  console.log(`  ${label.padEnd(18)} ${String(peaks.length).padStart(2)}  ${String(s[0]).padStart(6)}  ${String(median(peaks)).padStart(8)}  ${String(s[s.length-1]).padStart(6)}`);
}

const sp = byLabel.get("speech") || [];
const qt = byLabel.get("quiet") || [];
if (sp.length && qt.length) {
  const ratio = median(sp) / median(qt);
  const db = 20 * Math.log10(ratio);
  console.log(`\nTalking at the sensor vs ambient (which included distant conversation):`);
  console.log(`  amplitude ratio ${ratio.toFixed(2)}x  =  ${db.toFixed(1)} dB apart`);
  console.log(`\n  Without AGC, that difference would be roughly 15-25 dB.`);
  if (db < 6) {
    console.log(`  At ${db.toFixed(1)} dB the AGC has removed almost all of it. Level cannot`);
    console.log(`  tell a table apart from the rest of the room, so "is this table`);
    console.log(`  disruptive" is not answerable from this signal.`);
  } else if (db < 12) {
    console.log(`  ${db.toFixed(1)} dB is a partial signal - usable, but far less than the`);
    console.log(`  physical difference, so near and far sources will overlap.`);
  } else {
    console.log(`  ${db.toFixed(1)} dB survives, enough to separate near from far.`);
  }

  // How much do the two distributions overlap? Level is only useful as a
  // discriminator to the extent that they do not.
  const spSorted = [...sp].sort((a, b) => a - b);
  const qtSorted = [...qt].sort((a, b) => a - b);
  let bestSplit = null;
  for (const cut of [...new Set([...sp, ...qt])].sort((a, b) => a - b)) {
    const tp = sp.filter((p) => p >= cut).length;
    const fp = qt.filter((p) => p >= cut).length;
    const acc = (tp + (qt.length - fp)) / (sp.length + qt.length);
    if (!bestSplit || acc > bestSplit.acc) bestSplit = { cut, tp, fp, acc };
  }
  console.log(`\n  Best possible split on level alone:`);
  console.log(`    cut at raw ${bestSplit.cut}: catches ${bestSplit.tp}/${sp.length} speech, ` +
              `lets through ${bestSplit.fp}/${qt.length} ambient`);
  console.log(`    accuracy ${(100 * bestSplit.acc).toFixed(1)}%  (50% would be a coin flip)`);
  console.log(`\n  speech range  ${spSorted[0]}-${spSorted[spSorted.length-1]}`);
  console.log(`  ambient range ${qtSorted[0]}-${qtSorted[qtSorted.length-1]}`);
}
console.log("");
process.exit(0);
