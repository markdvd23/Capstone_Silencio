# SILENCIO - one-click demo start.
#
# Double-click Start-Demo.bat (it runs this). It:
#   1. shows which Wi-Fi this laptop is on and its address,
#   2. starts the backend and the dashboard if they are not already running,
#   3. waits until both answer,
#   4. shows which devices are reporting,
#   5. opens the dashboard in the browser.
# Safe to run twice: anything already running is left alone.

$ErrorActionPreference = "Continue"
$root      = Split-Path -Parent $MyInvocation.MyCommand.Path
$backend   = Join-Path $root "silencio-backend"
$dashboard = Join-Path $root "silencio-dashboard"

function Say($text, $color = "Gray") { Write-Host $text -ForegroundColor $color }
function Test-Url($url) {
  try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 $url | Out-Null; return $true } catch { return $false }
}
# "Already running" means something is listening on the port, not that it
# answered within a timeout: the backend can take a few seconds to answer while
# it relearns room baselines, and a slow answer once made this script start a
# second backend next to the first.
# Tested by connecting, not by listing ports: on this laptop both
# Get-NetTCPConnection and netstat miss node's listening sockets, which once
# made this script start a second dashboard beside the first. Tries IPv4 and
# IPv6 loopback, because the dashboard listens on ::1 only.
function Test-Listening($port) {
  foreach ($addr in @("127.0.0.1", "::1")) {
    $family = if ($addr -eq "::1") { [System.Net.Sockets.AddressFamily]::InterNetworkV6 } else { [System.Net.Sockets.AddressFamily]::InterNetwork }
    $c = New-Object System.Net.Sockets.TcpClient($family)
    try {
      $task = $c.ConnectAsync($addr, $port)
      if ($task.Wait(1000) -and $c.Connected) { return $true }
    } catch { } finally { $c.Close() }
  }
  return $false
}

Say ""
Say "=== SILENCIO demo start ===" Cyan

# 1. Network
$wifi = netsh wlan show interfaces
$ssid = ($wifi | Select-String '^\s*SSID\s*:\s*(.+)$').Matches | ForEach-Object { $_.Groups[1].Value.Trim() } | Select-Object -First 1
$ip   = (Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias "Wi-Fi" -ErrorAction SilentlyContinue).IPAddress
if ($ssid) { Say "Wi-Fi: $ssid   laptop address: $ip" Green }
else       { Say "Wi-Fi: NOT CONNECTED - join the 'silencio' hotspot first." Red }
if ($ssid -and $ssid -ne "silencio") {
  Say "  Note: the devices are set up for the 'silencio' hotspot. On '$ssid' they may not connect." Yellow
}

# 2. Backend
if (Test-Listening 4000) {
  Say "Backend: already running" Green
} else {
  Say "Backend: starting..." Yellow
  Start-Process -FilePath "cmd.exe" -WorkingDirectory $backend -WindowStyle Minimized `
    -ArgumentList '/c title SILENCIO backend && node server.js'
}

# 3. Dashboard
if (Test-Listening 5173) {
  Say "Dashboard: already running" Green
} else {
  Say "Dashboard: starting..." Yellow
  Start-Process -FilePath "cmd.exe" -WorkingDirectory $dashboard -WindowStyle Minimized `
    -ArgumentList '/c title SILENCIO dashboard && npx vite'
}

# Wait for both (up to 40 s)
$deadline = (Get-Date).AddSeconds(40)
do {
  $b = Test-Url "http://127.0.0.1:4000/api/health"
  $d = Test-Url "http://localhost:5173/"
  if ($b -and $d) { break }
  Start-Sleep -Seconds 1
} while ((Get-Date) -lt $deadline)
if ($b) { Say "Backend:   OK  (http://localhost:4000)" Green } else { Say "Backend:   NOT RESPONDING - see the 'SILENCIO backend' window" Red }
if ($d) { Say "Dashboard: OK  (http://localhost:5173)" Green } else { Say "Dashboard: NOT RESPONDING - see the 'SILENCIO dashboard' window" Red }

# 4. Devices (give them a few seconds to report after a fresh start)
if ($b) {
  Start-Sleep -Seconds 5
  Say ""
  Say "--- Devices ---" Cyan
  Push-Location $backend
  node tools/device-status.mjs 2>$null | Where-Object { $_ -notmatch 'injected env' }
  Pop-Location
}

# 5. Open the dashboard
if ($d) { Start-Process "http://localhost:5173/" }

Say ""
Say "Leave the two minimized SILENCIO windows open during the demo." Cyan
Say "Press Enter to close this window." Gray
[void](Read-Host)
