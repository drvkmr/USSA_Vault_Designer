$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Port = 5175
$Url = "http://127.0.0.1:$Port"

Write-Host "Starting Vault Studio on $Url ..." -ForegroundColor Cyan

# Start browser slightly delayed so Flask is ready
Start-Job -ScriptBlock {
    param($u)
    Start-Sleep -Seconds 2
    Start-Process $u
} -ArgumentList $Url | Out-Null

Push-Location "$Root\server"
try {
    $env:VAULT_STUDIO_PORT = "$Port"
    python app.py
} finally {
    Pop-Location
}
