# Record labelled samples at a stated distance from the microphone.
#
#   .\tools\range-test.ps1 -Metres 0.5 -Count 5
#   .\tools\range-test.ps1 -Metres 1 -Count 5 -Class quiet
#   .\tools\range-test.ps1 -Report
#
# Detection is not a yes/no property, it is a range. Everything measured so far
# used two distances that were never written down - close to the sensor while
# collecting labelled samples, and "normally at the table" during live trials -
# and those produced very different results. Recording the distance turns that
# from a confound into the measurement.
#
# The node cannot send a distance itself, so this records the samples, then tags
# the rows it just created.

param(
  [double]$Metres = 0,
  [int]$Count = 5,
  [string]$Class = "speech",
  [string]$Port = "COM5",
  [switch]$Report
)

$backend = Split-Path $PSScriptRoot -Parent

@'
import { db } from "../db.js";
const mode = process.argv[2];
if (mode === "max") {
  const r = await db.query(`SELECT COALESCE(MAX(id),0)::int c FROM training_samples`);
  console.log(r.rows[0].c);
} else if (mode === "tag") {
  const after = Number(process.argv[3]);
  const note = process.argv[4];
  const r = await db.query(
    `UPDATE training_samples SET note = $1 WHERE id > $2 AND note IS NULL RETURNING id`,
    [note, after]);
  console.log(`tagged ${r.rowCount} sample(s) as "${note}"`);
} else if (mode === "report") {
  const r = await db.query(
    `SELECT note, label, COUNT(*)::int AS n,
            COUNT(*) FILTER (WHERE predicted)::int AS caught,
            ROUND(AVG(modulation_depth)::numeric,2) AS depth,
            ROUND(AVG(band_ratio)::numeric,2)       AS band,
            ROUND(AVG(median_ratio)::numeric,2)     AS median
     FROM training_samples
     WHERE note LIKE 'range:%'
     GROUP BY note, label ORDER BY note, label`);
  if (!r.rowCount) { console.log("no range-tagged samples yet"); process.exit(0); }
  console.log("");
  console.log("  distance   class     n   detected   avg depth  avg band  avg median");
  for (const x of r.rows) {
    const d = x.note.replace("range:", "").padEnd(8);
    const rate = x.label === "speech" ? `${x.caught}/${x.n}` : `${x.caught}/${x.n} false`;
    console.log(`  ${d}  ${x.label.padEnd(8)} ${String(x.n).padStart(3)}   ${rate.padEnd(10)} ${String(x.depth).padStart(8)}  ${String(x.band).padStart(7)}  ${String(x.median).padStart(9)}`);
  }
  console.log("");
  const sp = r.rows.filter((x) => x.label === "speech");
  if (sp.length > 1) {
    console.log("  Detection rate by distance:");
    for (const x of sp) {
      const pct = Math.round((100 * x.caught) / x.n);
      console.log(`    ${x.note.replace("range:", "").padEnd(8)} ${String(pct).padStart(3)}%  ${"#".repeat(Math.round(pct / 5))}`);
    }
    const working = sp.filter((x) => x.caught / x.n >= 0.6).map((x) => x.note.replace("range:", ""));
    console.log(working.length
      ? `\n  Detected in 60%+ of samples at: ${working.join(", ")}`
      : `\n  No distance reached 60% detection.`);
  }
}
process.exit(0);
'@ | Set-Content "$backend\tools\_range.mjs" -Encoding UTF8

Push-Location $backend
if ($Report) {
  node tools/_range.mjs report 2>&1 | Where-Object { $_ -notmatch 'injected env' }
  Pop-Location
  exit 0
}
if ($Metres -le 0) {
  Write-Output "usage: .\tools\range-test.ps1 -Metres <distance> [-Count n] [-Class speech|quiet]"
  Write-Output "       .\tools\range-test.ps1 -Report"
  Pop-Location
  exit 1
}

$before = (node tools/_range.mjs max 2>&1 | Select-String -Pattern '^\d+$').Matches.Value
Pop-Location

Write-Output ""
Write-Output "  Recording $Count '$Class' sample(s) at $Metres m from the microphone."
if ($Class -eq "speech") {
  Write-Output "  Stay at $Metres m and talk normally when it says RECORDING."
} else {
  Write-Output "  Stay quiet. This is the ambient reference for $Metres m."
}
Write-Output ""

& "$PSScriptRoot\label.ps1" $Class -Count $Count -Port $Port | Where-Object { $_ -notmatch '^\s*class|^\s*speech|^\s*quiet|^\s*impact|^\s*repeated|^\s*TOTAL|Target met|Still need|^\s*$' }

Push-Location $backend
node tools/_range.mjs tag $before "range:$Metres m" 2>&1 | Where-Object { $_ -notmatch 'injected env' }
Pop-Location
