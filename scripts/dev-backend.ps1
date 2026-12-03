#Requires -Version 5.1
<#
.SYNOPSIS
    Starts the Zepthify FastAPI development server on http://127.0.0.1:8000.
#>

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RepoRoot "backend"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"

if (-not (Test-Path $VenvPython)) {
    throw "Backend virtual environment not found at $VenvPython. Run .\scripts\setup-backend.ps1 first."
}

Push-Location $BackendDir
try {
    Write-Host "==> Starting Zepthify FastAPI Backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
    & $VenvPython -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
}
finally {
    Pop-Location
}
