# IMPLEMENTATION_PLAN.md — Zepthify Master Architecture & Phased Roadmap

## 1. Executive Summary

**Zepthify** is a local-first, GPU-accelerated depth estimation studio engineered for Windows 11 with an **NVIDIA GeForce RTX 4050 Laptop GPU (6 GB VRAM)**. Using the official **Depth Anything 3** (`ByteDance-Seed/Depth-Anything-3`) architecture, Zepthify transforms still photography and video clips into studio-grade grayscale and colorized 2D depth maps with non-destructive visual grading, real-time HTML5 2D Canvas inspection, background job orchestration, and lossless/production exporting.

---

## 2. System Architecture & Separation of Concerns

```mermaid
flowchart TB
    subgraph Client["Frontend — Next.js App Router (TypeScript)"]
        UI["1. Studio UI & Resizable Panels\n(shadcn/ui, Motion, GSAP, React Bits TS-TW)"]
        Canvas["HTML5 2D Canvas Engine\n(16-bit Depth -> Real-Time LUT & Adjustments)"]
        State["Zustand (Editor State) + TanStack Query (Server State)"]
        UI --> Canvas
        UI --> State
    end

    subgraph Server["Backend — FastAPI (Python 3.11)"]
        API["2. REST API & Local Auth\n(/api/v1/*, JWT, Pydantic v2)"]
        Proj["3. Project & Storage Manager\n(SQLAlchemy 2.0, SQLite WAL, Safe FS)"]
        Jobs["8. Background Job Manager\n(Sequential GPU Worker, Progress, Cancel)"]
        Infer["4. AI Inference Engine\n(DA3-SMALL, DA3-BASE, DA3MONO-LARGE, CUDA bf16)"]
        ImgProc["5. Image Processing\n(OpenCV, Pillow, Normalization, Bilateral, LUTs)"]
        VidProc["6. Video Processing\n(FFmpeg/FFprobe, Chunking, Scale-Shift Temporal Align)"]
        Export["7. Export Processing\n(8/16-bit PNG, TIFF, Colorized MP4, Side-by-Side, ZIP)"]

        API --> Proj
        API --> Jobs
        Jobs --> Infer
        Jobs --> ImgProc
        Jobs --> VidProc
        Jobs --> Export
        ImgProc --> Proj
        VidProc --> Proj
        Export --> Proj
    end

    subgraph Persistence["Local Persistence (storage/)"]
        DB[("SQLite DB\nstorage/db/zepthify.db")]
        Media["Uploads & Thumbnails\nstorage/uploads, thumbnails"]
        Cache["Raw Depth Cache\nstorage/cache/depth (.npz / 16-bit PNG)"]
        Models["HF Model Cache\nstorage/models"]
        Exports["Rendered Outputs\nstorage/exports"]
    end

    State <-->|"REST JSON + Binary Depth Buffers"| API
    Proj --> DB
    Proj --> Media
    Infer --> Models
    Infer --> Cache
    ImgProc --> Cache
    VidProc --> Cache
    Export --> Exports
```

### Monorepo Directory Topology

```text
zepthify/
├── frontend/                     # Domain 1: Next.js App Router studio client
│   ├── src/
│   │   ├── app/                  # Routes: /, /projects, /studio/[projectId], /settings
│   │   ├── components/
│   │   │   ├── canvas/           # HTML5 2D Canvas viewport, loupe, split-wipe, histogram
│   │   │   ├── editor/           # Inspector controls, model picker, timeline scrubber
│   │   │   ├── layout/           # App shell, headers, status bar, Lenis route guard
│   │   │   └── ui/               # shadcn/ui + curated non-WebGL React Bits (-TS-TW)
│   │   ├── hooks/                # TanStack Query hooks, keyboard shortcuts, canvas RAF
│   │   ├── lib/                  # Typed API client, LUT tables, color math, utils
│   │   ├── stores/               # Zustand stores (editorStore, viewportStore)
│   │   └── types/                # Shared TypeScript domain interfaces
│   ├── .env.example
│   └── package.json
├── backend/                      # Domains 2–8: FastAPI modular backend
│   ├── alembic/                  # Database migrations
│   ├── app/
│   │   ├── api/                  # Domain 2: Versioned routers (/api/v1/...) & deps
│   │   ├── auth/                 # Domain 2: Password hashing, JWT tokens, user auth
│   │   ├── core/                 # Settings, logging, hardware/CUDA capability probe
│   │   ├── db/                   # SQLAlchemy 2.0 engine (WAL), session, ORM models
│   │   ├── projects/             # Domain 3: Project & media asset services
│   │   ├── storage/              # Domain 3: Path resolver, atomic IO, cache lifecycle
│   │   ├── inference/            # Domain 4: Single-resident DA3 model manager & runner
│   │   ├── processing/
│   │   │   ├── image/            # Domain 5: Normalization, LUTs, bilateral edge filter
│   │   │   └── video/            # Domain 6: FFprobe, chunked frames, temporal align, mux
│   │   ├── exports/              # Domain 7: Still, video, comparison & archive writers
│   │   ├── jobs/                 # Domain 8: Persistent job queue & single-GPU worker
│   │   └── main.py               # FastAPI app factory & lifespan management
│   ├── tests/                    # Pytest unit & API integration tests
│   ├── vendor/                   # Gitignored local clone of official Depth-Anything-3
│   ├── .env.example
│   ├── pyproject.toml
│   └── requirements.txt          # Verified, pinned Python 3.11 + CUDA dependencies
├── storage/                      # Gitignored runtime storage (skeleton tracked via .gitkeep)
│   ├── db/                       # SQLite database files
│   ├── uploads/                  # Immutable original images & videos
│   ├── thumbnails/               # Fast UI thumbnails & video poster frames
│   ├── cache/depth/              # Canonical raw float16/16-bit depth caches
│   ├── exports/                  # Generated export deliverables
│   ├── models/                   # Local Hugging Face cache for DA3 checkpoints
│   └── temp/                     # Ephemeral video frame extraction & muxing workspace
├── scripts/                      # Windows PowerShell setup, dev, and verification scripts
├── docs/                         # Deep-dive technical notes & pipeline references
├── AGENTS.md
├── API_CONTRACT.md
├── DESIGN_SYSTEM.md
├── IMPLEMENTATION_PLAN.md
├── PROGRESS.md
└── README.md
```

---

## 3. Hardware & Dependency Verification Matrix (RTX 4050 6 GB VRAM)

### Verified Compatibility Findings
1. **Python 3.11 (`3.11.15`):** Required because official `ByteDance-Seed/Depth-Anything-3` pins `numpy<2` (`1.26.4`). Python 3.13/3.14 lack prebuilt Windows wheels for NumPy 1.x; Python 3.11 has first-class prebuilt `win_amd64` wheels across PyTorch CUDA, xFormers, NumPy 1.26.4, OpenCV, and Pillow.
2. **Official Depth Anything 3 (`commit 3d835ec1`):**
   - `DA3-SMALL` (`vits` + `DualDPT`) and `DA3-BASE` (`vitb` + `DualDPT`) support cross-view/temporal alternating attention (`alt_start: 4`) and output both depth and confidence maps.
   - `DA3MONO-LARGE` (`vitl` + `DPT`) is a dedicated monocular relative depth network (`alt_start: -1`, `output_dim: 1`).
   - `gsplat` (3D Gaussian Splatting) and `e3nn` are isolated behind optional/lazy `try...except ImportError` guards when `infer_gs=False`; `open3d` is only imported inside benchmark scripts (`bench/`). Therefore, **zero Gaussian splatting or heavy 3D viewer dependencies are installed**.
3. **VRAM Budget Strategy (6141 MiB Total / ~4.8 GB Usable):**

| Model ID | Architecture | Weights (bf16) | Default `process_res` | Max Image `process_res` | Video Chunk Size (`504px`) | Peak Est. VRAM |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `depth-anything/DA3-SMALL` | DINOv2 ViT-S + DualDPT | ~165 MB | `504` | `1008` | `8` frames (overlap `2`) | ~1.4 – 2.3 GB |
| `depth-anything/DA3-BASE` | DINOv2 ViT-B + DualDPT | ~245 MB | `504` | `1008` | `6` frames (overlap `2`) | ~1.9 – 3.1 GB |
| `depth-anything/DA3MONO-LARGE` | DINOv2 ViT-L + DPT | ~680 MB | `504` | `896` (`1008` single still) | `2` frames (per-frame + EMA/scale-shift) | ~2.6 – 4.2 GB |

### Non-Destructive Two-Stage Rendering Pipeline
To make Zepthify feel like a native desktop grading tool without touching WebGL:
1. **Stage A — Inference (Backend CUDA, Once per Model/Resolution Config):**
   - Runs Depth Anything 3 in `torch.inference_mode()` + `torch.autocast("cuda", dtype=torch.bfloat16)`.
   - Resizes raw depth output back to source dimensions (bicubic/lanczos) and normalizes using robust `[p1, p99]` or min-max bounds into both a lossless **16-bit single-channel PNG** (`uint16`, `0..65535`) for instant browser canvas transport and a compressed `.npz` float16 cache on disk.
2. **Stage B — Interactive Visual Grading (Frontend HTML5 2D Canvas @ 60 FPS + Backend Deterministic Export):**
   - Browser decodes the 16-bit depth PNG (or packed RG88 buffer) once into memory.
   - Adjustments (`nearClip`, `farClip`, `gamma`, `contrast`, `brightness`, `invert`, `colormap`) compile into a **65,536-entry `Uint32Array` RGBA Lookup Table (LUT)** in `< 0.4 ms`, mapping pixels into an `OffscreenCanvas` / `CanvasRenderingContext2D` `ImageData` buffer in real time.
   - Edge-aware bilateral/guided refinement runs on-demand via OpenCV worker endpoint or fast separable JS spatial pass, with identical math mirrored in `backend/app/processing/image/` for bit-accurate exports.

---

## 4. Phased Implementation Roadmap

### Phase 0 — Architecture, Governance & Foundation (Current Phase)
- Establish monorepo layout (`frontend/`, `backend/`, `storage/`, `scripts/`, `docs/`).
- Author `AGENTS.md`, `IMPLEMENTATION_PLAN.md`, `DESIGN_SYSTEM.md`, `API_CONTRACT.md`, `PROGRESS.md`, and `README.md`.
- Provision isolated Python `3.11` virtual environment (`backend/.venv`), verify CUDA PyTorch + official `depth-anything-3` package compatibility (without downloading model checkpoints or `gsplat`).
- Initialize minimal FastAPI backend (`/api/v1/health`) and Next.js App Router frontend with verified core packages and design tokens.
- Provide Windows PowerShell setup/dev scripts and verify clean startup of both servers.

### Phase 1 — Persistence, Local Auth, Storage & Project Workspace API
- Configure SQLAlchemy 2.0 (SQLite WAL mode) and initial Alembic migration (`users`, `user_settings`, `projects`, `media_assets`, `depth_maps`, `adjustment_presets`, `jobs`, `exports`).
- Implement local authentication (`/api/v1/auth/register`, `/login`, `/me`, `/logout` + optional single-user local studio auto-bootstrap mode).
- Implement `storage/` path manager, image/video upload validation, thumbnail generation, `ffprobe` metadata extraction, and Project CRUD endpoints.
- Build Frontend Dashboard / Project Library (`/projects`) with drag-and-drop upload (`react-dropzone`).

### Phase 2 — Local Depth Anything 3 CUDA Engine & Background Job Queue
- Implement `SingleResidentModelManager` in `backend/app/inference/` supporting `DA3-SMALL`, `DA3-BASE`, and `DA3MONO-LARGE` with explicit VRAM release, CUDA telemetry, and on-demand checkpoint download progress into `storage/models/`.
- Implement SQLite-backed sequential GPU job runner (`backend/app/jobs/`) with progress callbacks, cooperative cancellation, and CUDA OOM recovery.
- Expose `/api/v1/models`, `/api/v1/system/capabilities`, and `/api/v1/jobs/*`.

### Phase 3 — Non-Destructive Image Depth Studio & 2D Canvas Engine
- Implement `backend/app/processing/image/` (robust normalization, 16-bit depth encoding, bilateral/guided edge sharpening, server-side LUT renderer).
- Build `/studio/[projectId]` full-viewport dockable interface (`react-resizable-panels`):
  - Left: Media Asset Strip & Depth History
  - Center: Interactive HTML5 2D Canvas (zoom/pan, fit-to-screen, split-screen wipe comparator, side-by-side mode, pixel depth loupe, live depth histogram)
  - Right: Non-Destructive Inspector (Model & Resolution config, Colormap picker, Near/Far range sliders, Gamma/Contrast/Brightness, Invert, Edge Refinement, Preset save/load)
- Wire debounced non-destructive adjustment persistence via Zustand + TanStack Query.

### Phase 4 — Video Depth Pipeline, Temporal Stabilization & Frame Scrubber
- Implement `backend/app/processing/video/` chunked frame extraction, overlapping sliding-window DA3 inference, least-squares scale-and-shift inter-chunk alignment (eliminating depth flicker), and per-frame cached depth packs.
- Build Studio Video Scrubber bar (play/pause, frame step, cached depth preview frames, in/out trim range for depth generation, live render job progress).

### Phase 5 — High-Precision Exporting & Batch Deliverables
- Implement `backend/app/exports/`:
  - Images: 8-bit PNG (grayscale or colorized), **16-bit lossless grayscale PNG / TIFF**, side-by-side RGB+Depth composite PNG.
  - Videos: H.264 MP4 (grayscale or colorized), side-by-side comparison MP4, 16-bit PNG frame sequence ZIP archive, optional source audio passthrough via FFmpeg.
- Build Export Modal & Downloads drawer with format presets, bit-depth selector, and job history.

### Phase 6 — Studio Polish, Motion Choreography & End-to-End Verification
- Refine Motion micro-interactions, GSAP comparison wipes, keyboard shortcut HUD (`?`), empty/error states, VRAM monitor badge, and storage cache cleanup settings.
- Execute comprehensive backend `pytest` suite, frontend production build & typechecks, and browser end-to-end verification across image and video depth workflows.
