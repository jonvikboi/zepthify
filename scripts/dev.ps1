#Requires -Version 5.1
<#
.SYNOPSIS
    Starts both Zepthify Backend (8000) and Frontend (3000) concurrently in PowerShell.
#>

$ErrorActionPreference = "Stop"
$BackendScript = Join-Path $PSScriptRoot "dev-backend.ps1"
$FrontendScript = Join-Path $PSScriptRoot "dev-frontend.ps1"

Write-Host "==> Launching Zepthify Full-Stack Dev Session (Press Ctrl+C to stop)..." -ForegroundColor Cyan

$BackendProc = Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$BackendScript`"" -PassThru
$FrontendProc = Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$FrontendScript`"" -PassThru

Write-Host "    Backend PID : $($BackendProc.Id) -> http://127.0.0.1:8000/api/v1/health" -ForegroundColor Green
Write-Host "    Frontend PID: $($FrontendProc.Id) -> http://localhost:3000" -ForegroundColor Green
