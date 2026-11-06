# Talk to a table node or the coordinator over USB.
#
#   .\tools\serial.ps1 -Port COM4 -Cmd show
#   .\tools\serial.ps1 -Port COM5 -Cmd status
#   .\tools\serial.ps1 -Port COM4 -Watch 20
#   .\tools\serial.ps1 -List
#
# Useful commands once connected:
#   show     which node this is, and its serial-display calibration
#   check    is the microphone biased correctly and not clipping
#   espnow   broadcasts sent, coordinator heartbeats heard, LED state
#   wifi     network and signal strength
#   host     where it thinks the server is    (host <ip> to pin, host auto to clear)
#   status   coordinator only: slots, forward counts, frames heard
#
# Opens the port without toggling DTR/RTS so the board is not reset on connect.

param(
  [string]$Port = "",
  [string]$Cmd = "",
  [int]$Watch = 0,
  [switch]$List,
  [int]$Baud = 115200,
  [int]$Wait = 6
)

if ($List -or -not $Port) {
  Write-Output "Connected boards:"
  $found = Get-CimInstance Win32_PnPEntity | Where-Object { $_.Name -match 'COM\d+' }
  if (-not $found) { Write-Output "  none"; exit 0 }
  foreach ($d in $found) {
    $hint = if ($d.Name -match 'CH340') { "ESP8266 table node" }
            elseif ($d.Name -match 'CP210') { "ESP32 coordinator" }
            else { "" }
    Write-Output "  $($d.Name)   $hint"
  }
  Write-Output ""
  Write-Output "Both table nodes look identical here. Run -Cmd show to see which is which."
  exit 0
}

$sp = New-Object System.IO.Ports.SerialPort $Port, $Baud, 'None', 8, 'One'
$sp.ReadTimeout = 500
$sp.NewLine = "`n"
$sp.DtrEnable = $false
$sp.RtsEnable = $false
try { $sp.Open() } catch { Write-Output "cannot open ${Port}: $_"; exit 1 }
Start-Sleep -Milliseconds 400
$sp.DiscardInBuffer()

if ($Cmd) { $sp.WriteLine($Cmd) }

$seconds = if ($Watch -gt 0) { $Watch } else { $Wait }
$end = (Get-Date).AddSeconds($seconds)
$buf = ""
while ((Get-Date) -lt $end) {
  try { $buf += $sp.ReadExisting() } catch {}
  while ($buf.Contains("`n")) {
    $i = $buf.IndexOf("`n")
    $line = $buf.Substring(0, $i).TrimEnd("`r")
    $buf = $buf.Substring($i + 1)
    # The per-burst sampling chatter drowns everything else; keep it only when
    # watching, since that is when you want to see the microphone working.
    if ($Watch -le 0 -and $line -match '^mean=') { continue }
    if ($line.Trim()) { Write-Output $line }
  }
  Start-Sleep -Milliseconds 100
}
$sp.Close()
