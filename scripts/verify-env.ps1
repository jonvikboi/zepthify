#Requires -Version 5.1
<#
.SYNOPSIS
    Verifies GPU, Python 3.11 venv, PyTorch CUDA, Depth Anything 3 package, Node/pnpm, FFmpeg, and backend tests.
#>

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RepoRoot "backend"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Zepthify Hardware & Development Environment Verification " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

Write-Host "`n[1/5] NVIDIA GPU & Driver:" -ForegroundColor Yellow
nvidia-smi --query-gpu=name,driver_version,memory.total,memory.free --format=csv

Write-Host "`n[2/5] Node.js & pnpm:" -ForegroundColor Yellow
Write-Host "Node : $(node --version)"
Write-Host "pnpm : $(pnpm --version)"

Write-Host "`n[3/5] FFmpeg Availability:" -ForegroundColor Yellow
$SysFfmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
if ($SysFfmpeg) {
    Write-Host "System FFmpeg: $($SysFfmpeg.Source)" -ForegroundColor Green
}
else {
    Write-Host "System FFmpeg: NOT on PATH (falling back to bundled imageio-ffmpeg; install system FFmpeg via 'winget install Gyan.FFmpeg' for full ffprobe support)." -ForegroundColor DarkYellow
}

Write-Host "`n[4/5] Python 3.11 + PyTorch CUDA + Depth Anything 3 Probe:" -ForegroundColor Yellow
if (-not (Test-Path $VenvPython)) {
    throw "Backend venv missing at $VenvPython"
}
$env:MPLCONFIGDIR = Join-Path $RepoRoot "storage\temp\matplotlib"
New-Item -ItemType Directory -Force -Path $env:MPLCONFIGDIR | Out-Null
& $VenvPython -c "import json, platform, torch, imageio_ffmpeg; from depth_anything_3.api import DepthAnything3; from depth_anything_3.registry import MODEL_REGISTRY; print(json.dumps({'python': platform.python_version(), 'torch': torch.__version__, 'cuda_available': torch.cuda.is_available(), 'bf16_supported': torch.cuda.is_bf16_supported() if torch.cuda.is_available() else False, 'gpu': torch.cuda.get_device_name(0) if torch.cuda.is_available() else None, 'da3_presets': [k for k in ('da3-small','da3-base','da3mono-large') if k in MODEL_REGISTRY], 'imageio_ffmpeg': bool(imageio_ffmpeg.get_ffmpeg_exe())}, indent=2))"

Write-Host "`n[5/5] Backend Pytest Suite:" -ForegroundColor Yellow
Push-Location $BackendDir
try {
    & $VenvPython -m pytest tests/test_health.py
}
finally {
    Pop-Location
}

Write-Host "`n==> Environment verification passed." -ForegroundColor Green
