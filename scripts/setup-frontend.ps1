#Requires -Version 5.1
<#
.SYNOPSIS
    Installs Zepthify Next.js frontend dependencies via pnpm and initializes .env.local.
#>

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$FrontendDir = Join-Path $RepoRoot "frontend"

Write-Host "==> [Zepthify] Initializing Frontend Environment..." -ForegroundColor Cyan

$EnvLocal = Join-Path $FrontendDir ".env.local"
$EnvExample = Join-Path $FrontendDir ".env.example"
if ((Test-Path $EnvExample) -and (-not (Test-Path $EnvLocal))) {
    Copy-Item $EnvExample $EnvLocal
    Write-Host "    Created frontend/.env.local from .env.example" -ForegroundColor Green
}

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    throw "'pnpm' was not found on PATH. Install pnpm (npm install -g pnpm) and retry."
}

pnpm --dir $FrontendDir install
Write-Host "==> [Zepthify] Frontend setup complete." -ForegroundColor Green
