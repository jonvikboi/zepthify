#Requires -Version 5.1
<#
.SYNOPSIS
    Starts the Zepthify Next.js frontend development server on http://localhost:3000.
#>

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$FrontendDir = Join-Path $RepoRoot "frontend"

Write-Host "==> Starting Zepthify Next.js Studio on http://localhost:3000 ..." -ForegroundColor Cyan
pnpm --dir $FrontendDir dev --port 3000
