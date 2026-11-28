$ErrorActionPreference = "SilentlyContinue"
$scratchDir = "C:\Users\K&I Computers\.gemini\antigravity\scratch"
Set-Location $scratchDir

# 1. Check if server is already running on port 3000
$portRunning = $false
try {
    $client = New-Object System.Net.Sockets.TcpClient
    $client.Connect("127.0.0.1", 3000)
    if ($client.Connected) {
        $portRunning = $true
        $client.Close()
    }
} catch {
    $portRunning = $false
}

# 2. If not running, start server silently in background
if (-not $portRunning) {
    $env:NODE_ENV = "production"
    $nodeExe = "C:\Program Files\nodejs\node.exe"
    $serverScript = "$scratchDir\node_modules\tsx\dist\cli.mjs"
    Start-Process -FilePath $nodeExe -ArgumentList "`"$serverScript`" server.ts" -WorkingDirectory $scratchDir -WindowStyle Hidden
    Start-Sleep -Seconds 2
}

# 3. Launch in standalone Desktop App Mode (Chrome or Edge)
$chromePath = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$chromePathUser = "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
$edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
$edgePath64 = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"

$appArgs = @(
    "--app=http://localhost:3000",
    "--window-size=1366,840",
    "--window-position=100,50",
    "--app-id=academyos_desktop_app"
)

if (Test-Path $chromePath) {
    Start-Process -FilePath $chromePath -ArgumentList $appArgs
} elseif (Test-Path $chromePathUser) {
    Start-Process -FilePath $chromePathUser -ArgumentList $appArgs
} elseif (Test-Path $edgePath) {
    Start-Process -FilePath $edgePath -ArgumentList $appArgs
} elseif (Test-Path $edgePath64) {
    Start-Process -FilePath $edgePath64 -ArgumentList $appArgs
} else {
    Start-Process "http://localhost:3000"
}
