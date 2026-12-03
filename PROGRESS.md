# PROGRESS.md — Zepthify Engineering Progress Ledger

## Current Status: Phase 0 Completed & Verified

---

## Phase 0 — Monorepo Foundation, Governance, Dependencies & Startup Verification

### 1. Completed Deliverables
- [x] **Monorepo Layout:** Initialized Git repository (`main`) with `frontend/`, `backend/`, `storage/` (`db`, `uploads`, `thumbnails`, `cache/depth`, `exports`, `models`, `temp`), `scripts/`, and `docs/`.
- [x] **Core Engineering Documentation:**
  - `AGENTS.md` — Permanent rules, 8-domain separation of concerns, 6 GB RTX 4050 VRAM limits, forbidden dependencies, coding standards, UI principles, and phase-gate verification protocol.
  - `IMPLEMENTATION_PLAN.md` — System architecture, VRAM budget table, non-destructive 16-bit 2D Canvas pipeline, and Phases 0–6 roadmap.
  - `DESIGN_SYSTEM.md` — Optical studio color palette, Geist typography scale, resizable workspace layout, depth LUT definitions, and Motion/GSAP/Lenis/React Bits boundaries.
  - `API_CONTRACT.md` — Versioned `/api/v1` REST API contract, error envelope, job state machine, and `DepthAdjustments` schema.
  - `README.md` & `docs/ARCHITECTURE.md` & `docs/VRAM_AND_PIPELINE_GUIDE.md`.
- [x] **Git Hygiene & Environment Templates:**
  - `.gitignore` verified via `git status --untracked-files=all` (excludes `.env`, `.env.local`, `.tools/`, `backend/.venv/`, `backend/vendor/`, `frontend/node_modules/`, `frontend/.next/`, `*.safetensors`, `*.pt`, `*.db`, uploaded media, depth caches, and exports).
  - `.env.example`, `backend/.env.example`, and `frontend/.env.example` created.
- [x] **Backend (`backend/`):**
  - Isolated Python `3.11.15` virtual environment (`backend/.venv`) provisioned via `uv`.
  - Compatibility verified and pinned in `backend/requirements.txt` (`torch==2.11.0+cu128`, `torchvision==0.26.0+cu128`, `numpy==1.26.4`, `fastapi==0.165.0`, `uvicorn==0.55.0`, `pydantic==2.14.4`, `sqlalchemy==2.0.58`, `alembic==1.20.1`, `opencv-python==4.11.0.86`, `pillow==11.3.0`, `pillow-heif==1.8.1`, `huggingface-hub==1.33.0`, `safetensors==0.8.0`).
  - Official `ByteDance-Seed/Depth-Anything-3` (`commit 3d835ec1a5802d64a8b8b15f817a1ab54809bfe4`) installed in editable `--no-deps` mode—excluding `gsplat` (3D Gaussian Splatting), `open3d`, and `gradio`, and without downloading large AI checkpoints.
  - Modular FastAPI app (`app/api`, `app/auth`, `app/core`, `app/db`, `app/projects`, `app/storage`, `app/inference`, `app/processing/image`, `app/processing/video`, `app/exports`, `app/jobs`), Alembic config, and live `GET /api/v1/health` endpoint with unit test (`tests/test_health.py`).
- [x] **Frontend (`frontend/`):**
  - Next.js `16.5.0` (App Router), React `19.3.1`, TypeScript `5.9.3`, Tailwind CSS `4.3.3`, self-hosted `geist` `1.9.2`, `shadcn/ui` foundation (`components.json`, `Button`), non-WebGL React Bits `SpotlightCard`, `lucide-react` `1.86.0`, `motion` `14.14.0`, `gsap` `3.15.1` + `@gsap/react` `2.1.2`, `lenis` `1.3.30`, `zustand` `5.1.0`, `@tanstack/react-query` `5.108.4`, `react-dropzone` `20.2.1`, `react-resizable-panels` `4.27.0`, and pure HTML5 2D Canvas `DepthRampPreview`.
- [x] **Windows PowerShell Workflow (`scripts/`):**
  - `setup-backend.ps1`, `setup-frontend.ps1`, `dev-backend.ps1`, `dev-frontend.ps1`, `dev.ps1`, `verify-env.ps1`, and `smoke-test-servers.ps1`.

### 2. Executed Verification Commands & Results
1. `powershell -ExecutionPolicy Bypass -File .\scripts\verify-env.ps1` -> **PASS (`Exit Code 0`)**
   - Detected `NVIDIA GeForce RTX 4050 Laptop GPU` (`6141 MiB` total VRAM, Driver `616.56`), Python `3.11.15`, `torch 2.11.0+cu128`, `cuda_available: true`, `bf16_supported: true`, `da3_presets: ["da3-small", "da3-base", "da3mono-large"]`, `imageio_ffmpeg: true`.
   - `pytest tests/test_health.py` -> `1 passed in 2.63s`.
2. `pnpm --dir frontend run typecheck; pnpm --dir frontend run lint; pnpm --dir frontend run build` -> **PASS (`Exit Code 0`)**
   - Zero TypeScript or ESLint errors; Next.js 16.5.0 offline production build succeeded in `2.5s`.
3. `powershell -ExecutionPolicy Bypass -File .\scripts\smoke-test-servers.ps1` -> **PASS (`Exit Code 0`)**
   - FastAPI `GET http://127.0.0.1:8000/api/v1/health` -> `200 OK` (`cuda_available: true`, `da3_package_available: true`).
   - Next.js `GET http://127.0.0.1:3000` -> `200 OK` (Zepthify Studio HTML verified).

### 3. Remaining Setup Requirements Before Later Phases
1. **System FFmpeg / FFprobe CLI (Recommended before Phase 4 Video Pipeline):**
   - `imageio-ffmpeg` (`0.8.2`) is already installed in `backend/.venv` and provides an `ffmpeg` binary fallback, so `/api/v1/health` reports `ffmpeg_available: true`.
   - However, installing full system `ffmpeg` + `ffprobe` on Windows `PATH` is recommended before Phase 4 video stream inspection:
     ```powershell
     winget install --id Gyan.FFmpeg -e
     ```
2. **Depth Anything 3 Model Checkpoints (Deferred by Design to Phase 2):**
   - Per Phase 0 instructions, no large Hugging Face model weights were downloaded yet.
   - In Phase 2, `depth-anything/DA3-SMALL`, `depth-anything/DA3-BASE`, and `depth-anything/DA3MONO-LARGE` will download on-demand into `storage/models/` (`HF_HOME`).
3. **Production Secret Key:**
   - `backend/.env` uses a local development `SECRET_KEY` placeholder; generate a random 48-byte key before any shared deployment.

---

## Next Phase Ready: Phase 1 — Persistence, Local Auth, Storage & Project Workspace API
