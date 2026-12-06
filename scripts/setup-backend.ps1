#Requires -Version 5.1
<#
.SYNOPSIS
    Sets up the Zepthify Python 3.11 virtual environment, CUDA PyTorch stack,
    and official Depth Anything 3 package (without downloading AI checkpoints or gsplat).
#>

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RepoRoot "backend"
$ToolsPythonDir = Join-Path $RepoRoot ".tools\python"
$VenvDir = Join-Path $BackendDir ".venv"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$VendorDa3Dir = Join-Path $BackendDir "vendor\depth-anything-3"
$Da3Commit = "3d835ec1a5802d64a8b8b15f817a1ab54809bfe4"

Write-Host "==> [Zepthify] Initializing Backend Environment..." -ForegroundColor Cyan

# 1. Ensure backend/.env exists
$EnvFile = Join-Path $BackendDir ".env"
$EnvExample = Join-Path $BackendDir ".env.example"
if (-not (Test-Path $EnvFile)) {
    Copy-Item $EnvExample $EnvFile
    Write-Host "    Created backend/.env from .env.example" -ForegroundColor Green
}

# 2. Provision Python 3.11 virtual environment
if (-not (Test-Path $VenvPython)) {
    if (Get-Command uv -ErrorAction SilentlyContinue) {
        Write-Host "==> Ensuring Python 3.11.15 via uv in .tools/python..." -ForegroundColor Cyan
        uv python install 3.11.15 --install-dir $ToolsPythonDir
        $BasePy = Get-ChildItem -Path $ToolsPythonDir -Filter "python.exe" -Recurse | Select-Object -First 1 -ExpandProperty FullName
        & $BasePy -m venv $VenvDir
    }
    elseif (Get-Command py -ErrorAction SilentlyContinue) {
        Write-Host "==> Creating virtual environment via py -3.11..." -ForegroundColor Cyan
        py -3.11 -m venv $VenvDir
    }
    else {
        throw "Neither 'uv' nor 'py -3.11' was found. Install uv or Python 3.11 for Windows."
    }
}

Write-Host "    Using Python: $(& $VenvPython --version)" -ForegroundColor Green

# 3. Clone official Depth Anything 3 source repository (skip LFS weights)
if (-not (Test-Path (Join-Path $VendorDa3Dir "pyproject.toml"))) {
    Write-Host "==> Cloning official ByteDance-Seed/Depth-Anything-3 source (no checkpoints)..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $VendorDa3Dir) | Out-Null
    git -c filter.lfs.smudge= -c filter.lfs.required=false clone https://github.com/ByteDance-Seed/Depth-Anything-3.git $VendorDa3Dir
    git -C $VendorDa3Dir checkout $Da3Commit
}

# 4. Install pinned requirements + editable Depth Anything 3 (--no-deps excludes gsplat/open3d)
$ReqFile = Join-Path $BackendDir "requirements.txt"
if (Get-Command uv -ErrorAction SilentlyContinue) {
    Write-Host "==> Installing pinned backend & CUDA 12.8 packages via uv..." -ForegroundColor Cyan
    uv pip install --python $VenvPython -r $ReqFile --index-strategy unsafe-best-match
    uv pip install --python $VenvPython --no-deps -e $VendorDa3Dir
}
else {
    Write-Host "==> Installing pinned backend & CUDA 12.8 packages via pip..." -ForegroundColor Cyan
    & $VenvPython -m pip install --upgrade pip setuptools wheel
    & $VenvPython -m pip install -r $ReqFile
    & $VenvPython -m pip install --no-deps --no-build-isolation -e $VendorDa3Dir
}

# 5. Provision FFmpeg + FFprobe in .tools/ffmpeg/bin if ffprobe is not on PATH
$ToolsFfmpegBin = Join-Path $RepoRoot ".tools\ffmpeg\bin"
if (-not (Get-Command ffprobe -ErrorAction SilentlyContinue) -and -not (Test-Path (Join-Path $ToolsFfmpegBin "ffprobe.exe"))) {
    Write-Host "==> Provisioning static FFmpeg + FFprobe into .tools/ffmpeg/bin..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $ToolsFfmpegBin | Out-Null
    $ZipPath = Join-Path $RepoRoot ".tools\ffmpeg.zip"
    curl.exe -fL -s -o $ZipPath "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
    & $VenvPython -c "import zipfile, shutil; from pathlib import Path; z = Path(r'$ZipPath'); out = Path(r'$ToolsFfmpegBin'); zf = zipfile.ZipFile(z); [shutil.copyfileobj(zf.open(m), open(out / Path(m).name, 'wb')) for m in zf.namelist() if m.endswith(('bin/ffmpeg.exe', 'bin/ffprobe.exe'))]; zf.close(); z.unlink()"
    Write-Host "    Provisioned ffmpeg.exe and ffprobe.exe" -ForegroundColor Green
}

Write-Host "==> [Zepthify] Backend setup complete." -ForegroundColor Green
