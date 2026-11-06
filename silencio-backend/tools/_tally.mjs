import { db } from "../db.js";
const r = await db.query(
  `SELECT label, COUNT(*)::int AS n,
          COUNT(*) FILTER (WHERE predicted)::int AS called_speech
   FROM training_samples GROUP BY label ORDER BY n DESC`);
let total = 0, speech = 0;
console.log("");
console.log("  class              samples   classifier called it speech");
for (const x of r.rows) {
  total += x.n;
  if (x.label === "speech") speech = x.n;
  console.log(`  ${x.label.padEnd(18)} ${String(x.n).padStart(5)}   ${x.called_speech}`);
}
console.log(`  ${"TOTAL".padEnd(18)} ${String(total).padStart(5)}`);
const needTotal = Math.max(0, 60 - total);
const needSpeech = Math.max(0, 20 - speech);
console.log("");
if (needTotal === 0 && needSpeech === 0) {
  console.log("  Target met (60+ samples, 20+ speech). Run: node report-classifier.mjs");
} else {
  const parts = [];
  if (needTotal) parts.push(`${needTotal} more sample(s)`);
  if (needSpeech) parts.push(`${needSpeech} more speech`);
  console.log(`  Still need: ${parts.join(", ")}`);
}
console.log("");
process.exit(0);
