# Zepthify

**Zepthify** is a local-first, GPU-accelerated AI depth estimation studio for Windows 11. Powered by **Depth Anything 3** (`ByteDance-Seed/Depth-Anything-3`) running locally on CUDA, Zepthify converts images and videos into high-precision grayscale and colorized 2D depth maps inside a non-destructive editing workspace.

> **Focused Scope:** Zepthify is a dedicated 2D depth estimation and visual grading studio—not a general-purpose NLE video editor and not a 3D mesh/Gaussian splatting reconstruction tool.

---

## Core Capabilities (Planned Across Phases)

- **Local CUDA Depth Estimation:** Run `depth-anything/DA3-SMALL`, `depth-anything/DA3-BASE`, and `depth-anything/DA3MONO-LARGE` locally on an NVIDIA RTX 4050 Laptop GPU (6 GB VRAM) with zero paid cloud APIs.
- **Non-Destructive 2D Canvas Studio:** Real-time 60 FPS visual grading over cached 16-bit depth maps—near/far clipping, gamma, contrast, brightness, inversion, edge refinement, scientific colormaps (`Grayscale`, `Inferno`, `Turbo`, `Magma`, `Viridis`, `Plasma`, `Spectral`), split-wipe comparison, pixel depth loupe, and live histogram.
- **Chunked Video Depth Pipeline:** Sliding-window multi-frame inference with inter-chunk scale-and-shift temporal stabilization and FFmpeg encoding.
- **Studio Asset & Job Management:** SQLite-backed projects, media library, sequential GPU job queue with progress/cancellation, and lossless 8-bit/16-bit PNG, TIFF, MP4, and sequence ZIP exports.

---

## Monorepo Structure

```text
zepthify/
├── frontend/             # Next.js App Router, React 19, TypeScript, Tailwind CSS, shadcn/ui
├── backend/              # FastAPI, Python 3.11, SQLAlchemy 2.0, Alembic, PyTorch CUDA, DA3
├── storage/              # Local SQLite DB, uploads, thumbnails, 16-bit depth cache, models, exports
├── scripts/              # Windows PowerShell setup, development, and environment verification scripts
├── docs/                 # Technical architecture and VRAM pipeline documentation
├── AGENTS.md             # Permanent engineering rules, scope boundaries & hardware governance
├── IMPLEMENTATION_PLAN.md# Master architecture & phased engineering roadmap
├── DESIGN_SYSTEM.md      # Optical studio UI/UX tokens, typography, layout & motion specification
├── API_CONTRACT.md       # Canonical /api/v1 REST API contract
└── PROGRESS.md           # Phase-by-phase build log & verification ledger
```

---

## Hardware & Software Prerequisites

- **OS:** Windows 11 (64-bit) with PowerShell
- **GPU:** NVIDIA RTX 4050 Laptop GPU (6 GB VRAM) with up-to-date NVIDIA Game Ready / Studio Driver (CUDA 12.6+ / 12.8+ compatible)
- **Node.js:** `v20+` (`v24.11.0` verified) and `pnpm` (`10.x` verified)
- **Python:** `3.11.x` (`3.11.15` managed automatically via `uv` or standard Python 3.11 installer)
- **FFmpeg:** System `ffmpeg` & `ffprobe` recommended on `PATH` (`winget install Gyan.FFmpeg`) for full video transcoding (`imageio-ffmpeg` binary also bundled as fallback)

---

## Quick Start (Windows PowerShell)

### 1. Setup Backend (`Python 3.11 + CUDA PyTorch + FastAPI`)
```powershell
.\scripts\setup-backend.ps1
```
*(Creates `backend\.venv`, copies `backend\.env.example` to `backend\.env` if absent, installs pinned FastAPI/SQLAlchemy/vision packages, CUDA PyTorch + xFormers, and editable official `Depth-Anything-3` without downloading model weights or Gaussian splatting packages.)*

### 2. Setup Frontend (`Next.js + Tailwind + Studio Stack`)
```powershell
.\scripts\setup-frontend.ps1
```

### 3. Verify Environment
```powershell
.\scripts\verify-env.ps1
```

### 4. Start Development Servers
Run in two separate PowerShell terminals (or use `.\scripts\dev.ps1`):

```powershell
# Terminal 1 — FastAPI Backend (http://127.0.0.1:8000)
.\scripts\dev-backend.ps1

# Terminal 2 — Next.js Frontend (http://localhost:3000)
.\scripts\dev-frontend.ps1
```

- **Frontend Studio Shell:** http://localhost:3000
- **Backend Health Probe:** http://127.0.0.1:8000/api/v1/health
- **Interactive OpenAPI Docs:** http://127.0.0.1:8000/docs

---

## Core Documentation

- [AGENTS.md](./AGENTS.md) — Permanent rules, hardware limits, coding conventions & verification gates
- [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) — Phased implementation roadmap & VRAM strategy
- [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) — Optical studio aesthetic, color tokens, layout & motion rules
- [API_CONTRACT.md](./API_CONTRACT.md) — Versioned `/api/v1` REST API specification
- [PROGRESS.md](./PROGRESS.md) — Phase completion log, verified versions & remaining setup items
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Domain boundary responsibilities & data-flow reference
