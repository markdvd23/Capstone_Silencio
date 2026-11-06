# Record one labelled training sample, and show where the set stands.
#
#   .\tools\label.ps1 speech          record 1 second of talking
#   .\tools\label.ps1 quiet
#   .\tools\label.ps1 speech -Count 5 record 5 in a row, with a countdown
#   .\tools\label.ps1 -Progress       just show the tally, record nothing
#
# Classes: speech | impact | repeated_impact | quiet | equipment | other
#
# The node records the second AFTER the command is sent, so make the sound when
# it says RECORDING. Each sample is scored by the live classifier as it is
# stored, so a wrong prediction here is real evidence, not a mistake to redo.

param(
  [Parameter(Position=0)][string]$Class = "",
  [string]$Port = "COM5",
  [int]$Count = 1,
  [switch]$Progress
)

$backend = Split-Path $PSScriptRoot -Parent
$VALID = @("speech","impact","repeated_impact","quiet","equipment","other")

function Show-Progress {
  Push-Location $backend
  node tools/_tally.mjs 2>&1 | Where-Object { $_ -notmatch 'injected env' } | ForEach-Object { Write-Output $_ }
  Pop-Location
}

# Small helper the tally uses; written each run so it always matches this script.
@'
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
'@ | Set-Content "$backend\tools\_tally.mjs" -Encoding UTF8

if ($Progress -or -not $Class) {
  Show-Progress
  if (-not $Class) {
    Write-Output "  usage: .\tools\label.ps1 <class> [-Count n] [-Port COM5]"
    Write-Output "  classes: $($VALID -join ' | ')"
    Write-Output ""
  }
  exit 0
}

if ($VALID -notcontains $Class) {
  Write-Output "unknown class '$Class'. Use one of: $($VALID -join ' | ')"
  exit 1
}

# Retry the open. CH340 adapters intermittently report "a device attached to
# the system is not functioning" after repeated open/close cycles, and the port
# usually frees itself within a few seconds. Aborting immediately meant losing a
# whole batch of recordings to a transient driver state.
$sp = $null
for ($attempt = 1; $attempt -le 4; $attempt++) {
  try {
    $sp = New-Object System.IO.Ports.SerialPort $Port, 115200, 'None', 8, 'One'
    $sp.ReadTimeout = 300
    $sp.NewLine = "`n"
    $sp.DtrEnable = $false
    $sp.RtsEnable = $false
    $sp.Open()
    break
  } catch {
    $sp = $null
    if ($attempt -lt 4) {
      Write-Output "  ${Port} busy, retrying ($attempt of 3)..."
      Start-Sleep -Seconds 2
    }
  }
}
if (-not $sp) {
  Write-Output "cannot open ${Port} after 4 attempts."
  Write-Output "Unplug the node's USB cable and plug it back in - the port is stuck"
  Write-Output "at the driver level and a reconnect is the only reliable fix."
  exit 1
}
Start-Sleep -Milliseconds 300

for ($i = 1; $i -le $Count; $i++) {
  $sp.DiscardInBuffer()
  if ($Count -gt 1) { Write-Output "" ; Write-Output "--- $i of $Count ---" }
  Write-Output "get ready..."
  Start-Sleep -Milliseconds 700
  $sp.WriteLine("label $Class")
  Write-Output ">>> RECORDING <<<   make the sound now"

  $end = (Get-Date).AddSeconds(9)
  $buf = ""
  $sawResult = $false
  while ((Get-Date) -lt $end) {
    try { $buf += $sp.ReadExisting() } catch {}
    while ($buf.Contains("`n")) {
      $j = $buf.IndexOf("`n")
      $line = $buf.Substring(0, $j).TrimEnd("`r")
      $buf = $buf.Substring($j + 1)
      if ($line -match '^mean=' -or -not $line.Trim()) { continue }
      if ($line -match 'Recording|saved|sample|score|speech|stored|sent|error|No Wi-Fi') {
        Write-Output "   $line"
        if ($line -match 'saved|score|stored|sent|error') { $sawResult = $true }
      }
    }
    if ($sawResult) { break }
    Start-Sleep -Milliseconds 100
  }
  if (-not $sawResult) { Write-Output "   (no confirmation seen - check the node is connected)" }
  if ($i -lt $Count) { Start-Sleep -Milliseconds 900 }
}
$sp.Close()

Show-Progress
