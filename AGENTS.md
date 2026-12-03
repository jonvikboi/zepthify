# AGENTS.md — Zepthify Permanent Engineering Governance

> **Mandatory Reading for All Engineers & AI Agents.**
> Every architectural decision, pull request, feature implementation, refactor, and verification run in the **Zepthify** monorepo MUST adhere strictly to this document alongside `IMPLEMENTATION_PLAN.md`, `DESIGN_SYSTEM.md`, `API_CONTRACT.md`, and `PROGRESS.md`.

---

## 1. Project Identity & Strict Scope

**Zepthify** is a premium, local-first AI depth estimation studio that converts images and videos into detailed grayscale and colorized 2D depth maps using **Depth Anything 3** (`ByteDance-Seed/Depth-Anything-3`). It provides a non-destructive professional editing workspace with configurable depth inference, real-time visual adjustments, project/media management, and high-precision exporting.

### In Scope
- Monocular and multi-frame/temporal 2D depth map estimation on images and videos.
- Grayscale (8-bit & 16-bit precision) and scientific/artistic colorized depth map rendering (LUT colormaps).
- Non-destructive post-inference adjustments: near/far depth plane clipping, gamma, contrast, brightness, edge-aware bilateral/guided refinement, inversion, confidence masking, and split/wipe/side-by-side source-vs-depth comparison.
- Interactive 2D HTML5 Canvas studio viewport (pan, zoom, pixel coordinate + normalized depth value loupe, live histogram).
- Local user accounts, project workspaces, asset library, background job queue with live progress/cancellation, and batch/single file exports.

### Strictly Out of Scope (Hard Boundaries)
- **NOT a 3D reconstruction application:** No 3D meshes (`.glb`, `.obj`), point clouds (`.ply`), COLMAP structure-from-motion pipelines, camera frustum viewers, or 3D Gaussian Splatting (`gsplat`).
- **NOT a general-purpose NLE video editor:** No multi-track audio mixing, text/title overlays, keyframe compositing timelines, transitions, or color grading of source RGB footage.
- **NO paid cloud or external AI APIs:** Zero Replicate, FAL, Hugging Face Inference API, OpenAI, AWS S3, or paid SaaS dependencies. All AI inference executes locally.
- **NO model training or fine-tuning:** Inference-only pipeline (`torch.inference_mode()`).

---

## 2. Hardware Constraints & VRAM Governance

Target baseline hardware:
- **OS:** Windows 11 (64-bit, PowerShell workflow)
- **GPU:** NVIDIA GeForce RTX 4050 Laptop GPU — **6 GB Dedicated VRAM** (6141 MiB total; ~4.6–5.0 GB safely usable alongside Windows DWM & browser hardware acceleration)
- **Compute:** Local CUDA inference (`torch.bfloat16` autocast on Ada Lovelace SM89, fallback `torch.float16`, optional emergency CPU fallback)

### Mandatory VRAM & Inference Rules
1. **Single Resident Model Policy:** Never hold more than **one** Depth Anything 3 checkpoint in GPU VRAM simultaneously. Before loading a different model variant, explicitly move the prior model to CPU / delete references, run `gc.collect()`, and invoke `torch.cuda.empty_cache()`.
2. **Serialized GPU Execution:** Background GPU inference jobs MUST execute sequentially (`max_gpu_concurrency = 1`) through the job manager. Never spawn concurrent CUDA forward passes on a 6 GB card.
3. **Allowed Model Variants Only:**
   - `depth-anything/DA3-SMALL` (`da3-small`: DINOv2 ViT-S + DualDPT, ~80M params — fast interactive default & long videos)
   - `depth-anything/DA3-BASE` (`da3-base`: DINOv2 ViT-B + DualDPT, ~120M params — balanced detail & temporal consistency)
   - `depth-anything/DA3MONO-LARGE` (`da3mono-large`: DINOv2 ViT-L + DPT, ~335M params — maximum single-image/short-clip monocular fidelity)
   - Do **not** enable `da3-giant` or `da3nested-giant-large` (exceed safe 6 GB laptop VRAM budgets).
4. **Resolution Multiples & Safe Caps:**
   - Depth Anything 3 DINOv2 patch size is `14`. Processing resolutions (`process_res`) MUST be multiples of `14`: `378`, `504` (default), `644`, `756`, `896`, and `1008` (hard ceiling on 6 GB VRAM; cap `DA3MONO-LARGE` video frames to `<= 756`).
5. **Chunked Video Inference:**
   - Never load an entire video's decoded RGB frames into RAM or VRAM at once.
   - Stream/extract frames to `storage/temp/<job_id>/` or bounded ring buffers, run inference in bounded sliding-window chunks (`8` frames for `DA3-SMALL`, `6` frames for `DA3-BASE`, `1–2` frames for `DA3MONO-LARGE` with `2`-frame overlap for scale-shift temporal alignment), and flush raw float16/uint16 depth caches to disk per chunk.
6. **Graceful CUDA OOM Recovery:** Catch `torch.cuda.OutOfMemoryError`, clear CUDA cache immediately, surface an actionable error code (`VRAM_EXHAUSTED`) recommending a lower `process_res` or smaller DA3 variant, and leave the worker healthy for subsequent jobs.
7. **Non-Destructive Caching Rule:** GPU inference produces a canonical normalized raw depth array (`[0.0, 1.0]` float16/uint16) saved in `storage/cache/depth/`. Changing colormaps, near/far clipping, gamma, contrast, or inversion MUST NEVER re-trigger Depth Anything 3 GPU inference.

---

## 3. Approved Technology Stack & Forbidden Dependencies

### Approved Frontend Stack (`frontend/`)
- **Framework:** Next.js (App Router), React 19, TypeScript (strict mode)
- **Styling & Primitives:** Tailwind CSS v4, `shadcn/ui` (Radix primitives), `lucide-react`
- **Motion & Interaction:**
  - `motion` (Framer Motion) — UI micro-interactions, layout transitions, inspector disclosures
  - `gsap` + `@gsap/react` — Orchestrated studio transitions, comparison wipe animations, timeline scrubbing
  - `lenis` — Smooth scrolling **strictly restricted** to scrollable marketing/dashboard/gallery views; **MUST be disabled** inside fixed-viewport studio editor routes (`/studio/*`) so wheel events map cleanly to 2D Canvas zoom
  - **React Bits** — Copy-paste / shadcn-registry TypeScript + Tailwind (`-TS-TW`) UI/text/card primitives ONLY when implemented with CSS, SVG, HTML 2D Canvas, Motion, or GSAP
- **State & Networking:** `zustand` (client/editor non-destructive state, viewport transform, undo/redo history), `@tanstack/react-query` (server cache, mutations, job polling/invalidation)
- **Workspace Controls:** `react-dropzone` (media ingestion), `react-resizable-panels` (dockable studio panels)
- **Visualization:** Standard **HTML5 2D Canvas API** (`CanvasRenderingContext2D`, `OffscreenCanvas`, `ImageData` pixel LUT pipelines)

### Approved Backend Stack (`backend/`)
- **Runtime:** Python `3.11.x` inside isolated `backend/.venv`
- **Web & Validation:** FastAPI, Uvicorn, Pydantic v2, `pydantic-settings`, `python-multipart`
- **Persistence:** SQLite (`storage/db/zepthify.db` with WAL mode enabled), SQLAlchemy 2.0 (`Mapped` / typed declarative ORM), Alembic migrations
- **AI & Vision:** PyTorch (`torch`, `torchvision`) + `xformers` from official PyTorch CUDA wheel index (`cu126`/`cu128`), official `depth-anything-3` (`ByteDance-Seed/Depth-Anything-3` with `infer_gs=False`), `numpy<2` (`1.26.4`), `opencv-python`, `Pillow`, `pillow-heif`, `safetensors`, `huggingface_hub`
- **Video:** System `ffmpeg` / `ffprobe` (with configurable `FFMPEG_BINARY` and `imageio-ffmpeg` fallback)

### Strictly Forbidden Dependencies
Never install, import, or configure any of the following:
- **3D / WebGL:** `three`, `@react-three/fiber`, `@react-three/drei`, `ogl`, `babylonjs`, `regl`, `pixi.js`, raw WebGL/WebGPU contexts, `gsplat`, `open3d`
- **Alternate Backends / DBs:** `express`, `fastify`, `nestjs`, `mongodb`, `mongoose`, `prisma`, `supabase`, `firebase`
- **Paid / Cloud SDKs:** `openai`, `anthropic`, `replicate`, `@fal-ai/*`, `boto3`

---

## 4. Mandatory Separation of Concerns (8 Architectural Domains)

Code MUST respect strict module boundaries across the monorepo. Cross-layer shortcuts (e.g., importing SQLAlchemy sessions inside AI inference modules, or embedding OpenCV pixel math inside FastAPI route handlers) are prohibited.

1. **Frontend Presentation & Editor Interactions (`frontend/src/`)**
   - `app/` (Next.js App Router routes & layouts), `components/editor/`, `components/canvas/` (pure 2D Canvas renderer & LUT engine), `stores/` (Zustand editor state), `hooks/`, `lib/api/` (typed API client).
2. **REST API & Authentication (`backend/app/api/`, `backend/app/auth/`)**
   - Versioned FastAPI routers (`/api/v1/...`), request/response Pydantic schemas, password hashing (`pwdlib`/`bcrypt`), JWT/HTTP-only token dependencies, and CORS/rate guards. Route handlers remain thin orchestrators.
3. **Project & Storage Management (`backend/app/projects/`, `backend/app/storage/`)**
   - Project CRUD, media asset metadata, safe path resolution (preventing path traversal), atomic writes, quota/cleanup routines, and structured directory management under `storage/`.
4. **AI Inference (`backend/app/inference/`)**
   - Model registry (`DA3-SMALL`, `DA3-BASE`, `DA3MONO-LARGE`), lazy checkpoint loading into `storage/models/`, single-model VRAM lifecycle manager, CUDA warmup/telemetry, and pure tensor/NumPy depth prediction interfaces. Zero HTTP or DB imports allowed here.
5. **Image Processing (`backend/app/processing/image/`)**
   - EXIF orientation normalization, safe resizing, 16-bit/float16 depth normalization, percentile/near-far clipping, gamma/contrast transfer curves, bilateral/guided edge refinement, colormap LUT application, and histogram computation.
6. **Video Processing (`backend/app/processing/video/`)**
   - `ffprobe` metadata inspection, frame extraction, sliding-window chunk assembly, inter-chunk scale-and-shift temporal stabilization, audio stream preservation (optional passthrough on video depth export), and `ffmpeg` H.264/H.265/ProRes/PNG-sequence muxing.
7. **Export Processing (`backend/app/exports/`)**
   - Deterministic rendering of final deliverables: 8-bit sRGB PNG, 16-bit lossless Grayscale PNG/TIFF, side-by-side comparison stills/videos, colorized MP4 depth videos, and bundled ZIP archives.
8. **Background Job Management (`backend/app/jobs/`)**
   - Persistent SQLite-backed job state machine (`queued` -> `running` -> `completed` | `failed` | `cancelled`), single-GPU worker queue, progress percentage & stage telemetry, cooperative cancellation tokens, and startup recovery of interrupted jobs.

---

## 5. Coding Conventions & Quality Standards

### Python Backend (`backend/`)
- Target **Python 3.11** syntax with full type annotations (`from __future__ import annotations`, `typing`, ` pathlib.Path`).
- Use **SQLAlchemy 2.0** `Mapped[...]` and `mapped_column(...)` exclusively; enable SQLite `PRAGMA journal_mode=WAL;` and `PRAGMA foreign_keys=ON;` on every connection.
- Schema changes MUST go through **Alembic** migrations (`backend/alembic/versions/`). Never rely on destructive `drop_all()` in application startup.
- Use **Pydantic v2** (`model_config = ConfigDict(from_attributes=True)`). Keep API contracts 100% synchronized with `API_CONTRACT.md`.
- Never block the FastAPI `asyncio` event loop with synchronous CPU/GPU work — run heavy image/video/CUDA tasks inside the dedicated background worker or `run_in_executor`.
- Never log secrets, tokens, or raw binary payloads.

### TypeScript Frontend (`frontend/`)
- Enforce `"strict": true` in `tsconfig.json`. Zero `any` types unless Narrowly justified at third-party boundaries.
- Keep Server Components as the default for route shells; mark interactive studio panels, canvases, dropzones, and animations explicitly with `'use client'`.
- Render interactive image depth adjustments at **60 fps** on the client using HTML5 2D Canvas (`ImageData` + precomputed 256/65536-entry RGBA LUT arrays) from the cached 16-bit/normalized depth map so slider drags feel instantaneous without round-tripping to the backend.
- Keep server state (`projects`, `media`, `jobs`, `health`) in **TanStack Query** and transient editor state (`viewport zoom/pan`, `active tool`, `live adjustment sliders`, `split-wipe position`) in **Zustand**.

### Git, Filesystem & Security Hygiene
- **Never commit** `.env`, `.venv/`, `node_modules/`, `.tools/`, `backend/vendor/`, `*.safetensors`, `*.pt`, `*.db`, uploaded user media, depth caches, or generated exports.
- Validate uploaded file magic bytes and dimensions (not just file extensions) and sanitize all filenames using UUID-based storage keys while preserving human-readable display names in SQLite.
- All development scripts in `scripts/` MUST target **Windows PowerShell** cleanly without requiring WSL or bash.

---

## 6. UI & Aesthetic Guidelines

All frontend work MUST conform to `DESIGN_SYSTEM.md`:
- **Precision Optical Studio Aesthetic:** Deep obsidian neutral surfaces (`#090A0D` to `#151821`), crisp `1px` low-luminance borders, subtle optical cyan/amber telemetry accents, and zero garish purple-pink "AI SaaS" gradients.
- **Data Density & Clarity:** Use monospace tabular numerals (`tabular-nums`) for all depth values, frame indices, resolutions, FPS, and VRAM readouts.
- **Workspace Ergonomics:** Full-viewport (`100dvh`, `overflow-hidden`) dockable studio layout using `react-resizable-panels` with keyboard shortcuts (`Space` pan, `Fit` view, `\` toggle original/depth, `[` / `]` frame step).

---

## 7. Mandatory Verification & Phase Gate Protocol

Before marking **any** task or phase complete:
1. **Contract Alignment:** Confirm any new/changed endpoints or schemas are documented in `API_CONTRACT.md`.
2. **Backend Verification:**
   - Run backend linter/type/unit/integration tests (`pytest`) against an isolated test SQLite DB.
   - Start FastAPI via `backend/.venv` and verify live HTTP responses (`/api/v1/health` and affected endpoints).
3. **Frontend Verification:**
   - Run `pnpm run typecheck` (`tsc --noEmit`), `pnpm run lint`, and `pnpm run build` (or live dev server check).
   - Verify critical UI workflows in a real browser when UI routes are added/modified.
4. **Honest Reporting & Progress Tracking:**
   - Distinguish clearly between **implemented & verified**, **stubbed/planned**, and **remaining setup requirements**.
   - Update `PROGRESS.md` with exact commands executed, test outcomes, and next-phase readiness before stopping.
