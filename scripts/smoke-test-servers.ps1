#Requires -Version 5.1
<#
.SYNOPSIS
    Starts the Zepthify FastAPI backend (port 8000) and Next.js frontend (port 3000),
    verifies live HTTP 200 responses from both servers, and shuts them down cleanly.
#>

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RepoRoot "backend"
$FrontendDir = Join-Path $RepoRoot "frontend"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"

$BackendProc = $null
$FrontendProc = $null

try {
    Write-Host "==> [1/2] Starting FastAPI Backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
    $BackendProc = Start-Process -FilePath $VenvPython `
        -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
        -WorkingDirectory $BackendDir `
        -PassThru -WindowStyle Hidden

    $BackendHealthy = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 1
        $Json = & curl.exe -s -f "http://127.0.0.1:8000/api/v1/health"
        if ($LASTEXITCODE -eq 0 -and $Json) {
            Write-Host "    Backend GET /api/v1/health -> 200 OK" -ForegroundColor Green
            Write-Host "    Payload: $Json"
            $BackendHealthy = $true
            break
        }
    }
    if (-not $BackendHealthy) {
        throw "FastAPI backend failed to respond on http://127.0.0.1:8000/api/v1/health within 30s."
    }

    Write-Host "`n==> [2/2] Starting Next.js Frontend on http://127.0.0.1:3000 ..." -ForegroundColor Cyan
    $FrontendProc = Start-Process -FilePath "pnpm.cmd" `
        -ArgumentList "--dir", $FrontendDir, "dev", "--hostname", "127.0.0.1", "--port", "3000" `
        -WorkingDirectory $RepoRoot `
        -PassThru -WindowStyle Hidden

    $FrontendHealthy = $false
    for ($i = 0; $i -lt 45; $i++) {
        Start-Sleep -Seconds 1
        $Html = & curl.exe -s -f "http://127.0.0.1:3000"
        if ($LASTEXITCODE -eq 0 -and $Html -match "Zepthify") {
            Write-Host "    Frontend GET http://127.0.0.1:3000 -> 200 OK (Zepthify Studio HTML verified)" -ForegroundColor Green
            $FrontendHealthy = $true
            break
        }
    }
    if (-not $FrontendHealthy) {
        throw "Next.js frontend failed to respond on http://127.0.0.1:3000 within 45s."
    }

    Write-Host "`n==> Smoke test passed: both Backend and Frontend started and responded cleanly." -ForegroundColor Green
}
finally {
    if ($BackendProc -and -not $BackendProc.HasExited) {
        & taskkill.exe /PID $BackendProc.Id /T /F 2>&1 | Out-Null
    }
    if ($FrontendProc -and -not $FrontendProc.HasExited) {
        & taskkill.exe /PID $FrontendProc.Id /T /F 2>&1 | Out-Null
    }
}
