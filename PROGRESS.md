# PROGRESS.md — Zepthify Engineering Progress Ledger

## Current Status: Phase 5 (Real Depth Anything 3 CUDA Inference & Image Processing) Completed & Verified

---

## Phase 5 — Real Depth Anything 3 Inference, Post-Processing, Caching, Exports & GPU Benchmarking

### 1. Completed Deliverables
- [x] **Single-Resident Depth Anything 3 Model Manager (`backend/app/inference/registry.py`, `backend/app/inference/manager.py`):**
  - Supports `depth-anything/DA3-SMALL`, `depth-anything/DA3-BASE` (**default image model**), and `depth-anything/DA3MONO-LARGE` with lazy checkpoint caching in `storage/models/` (`HF_HOME`) and offline `local_files_only=True` fallback.
  - Enforces strict 6 GB RTX 4050 constraints: `batch_size = 1`, `max_gpu_concurrency = 1` (`threading.Lock`), `torch.inference_mode()`, `torch.bfloat16`/`float16` CUDA autocast, `infer_gs=False`, and single-resident GPU model switching (`model.to("cpu")`, clear references, `gc.collect()`, `torch.cuda.empty_cache()`, `torch.cuda.ipc_collect()`).
  - Graceful `CUDA_UNAVAILABLE` and `VRAM_EXHAUSTED` handling returning structured `suggested_retry` (`requires_user_consent: true`) without silently changing user settings.
- [x] **12-Step Image Depth Pipeline & Prediction Cache (`backend/app/processing/image/pipeline.py`):**
  - Format/magic-byte, file-size, and decoded-dimension validation -> EXIF orientation (`ImageOps.exif_transpose`) -> RGB `uint8` input -> DA3 inference -> 2D array validation & non-finite (`NaN`/`±Inf`) sanitization.
  - Preserves untouched raw prediction (`Z > 0`, smaller = near, larger = far) separately as `float32` NumPy `.npy` (`*_raw.npy` + optional `*_aux.npz` for `sky`/`conf`).
  - Converts `Z` to near-white (`1.0` / `255` / `65535`) and far-black (`0.0` / `0`) proximity (`1.0 / max(Z, 1e-6)` with `sky` mask handling), upsamples aspect-ratio-preserved to exact original `(W_orig, H_orig)`, and caches 16-bit base proximity PNG (`*_norm16.png`), robust percentile 8-bit grayscale preview (`*_gray8.png`), and optional colorized preview (`*_color.png`).
  - Deterministic `SHA-256` prediction cache (`cache_signature`) keyed by `(source_sha256, model_id, process_res, device_type, percentile_bounds)` so visual/colormap edits never rerun AI inference.
- [x] **Shared Post-Processing Pipeline & Full-Resolution Exporter (`backend/app/processing/image/luts.py`, `backend/app/exports/image_exporter.py`, `frontend/src/lib/depth-luts.ts`):**
  - Documented 7-step shared adjustment order across browser 2D Canvas and backend OpenCV/NumPy export: Percentile normalization -> Separable Gaussian smoothing -> Edge-preserving bilateral filtering -> Near/Far clipping -> Gamma -> Contrast & Brightness -> Inversion & 256-stop LUT (`Grayscale`, `Inferno`, `Magma`, `Plasma`, `Viridis`, `Turbo`, `Coolwarm`).
  - Full-resolution deterministic exports (`png_16bit`, `png_8bit`, `tiff_16bit`, `depth_only` & `side_by_side`) rendered at exact original image dimensions `(W_orig, H_orig)`.
- [x] **Background Worker, SSE Stage Progress & Studio Editor Integration (`backend/app/jobs/manager.py`, `backend/app/api/v1/inference.py`, `frontend/src/components/editor/`):**
  - Alembic migration `d91f48e2a105_phase5_depth_cache_and_job_fields` applied cleanly.
  - Bounded single-worker queue (`JobManager`), startup recovery of orphaned jobs, cooperative cancellation (`POST /api/v1/jobs/{id}/cancel`), and non-blocking SSE real stage streaming (`GET /api/v1/jobs/{id}/events` with `progress_mode: "indeterminate"` — zero invented percentages).
  - Live `Generate Depth` button, Cancel button, stage progress bar, consent-required `InferenceRetryDialog`, live 2D Canvas depth auto-loading, working `ExportDialog` (`Render & Download`), and `/projects` Exports download buttons.
- [x] **Executed RTX 4050 GPU Benchmarks (`scripts/benchmark_gpu.py`, `docs/benchmarks/gpu_benchmark_latest.json`, `docs/VRAM_AND_PIPELINE_GUIDE.md`):**
  - Executed real measurements on NVIDIA GeForce RTX 4050 Laptop GPU (`6140 MiB` VRAM, `bfloat16`) across `DA3-Small`, `DA3-Base`, and `DA3Mono-Large` (`504px`–`1008px`) on landscape (`1376×768`) and portrait (`900×1200`) plates:
    - `DA3-Small @ 504px`: `56–97 ms` landscape / `54–108 ms` portrait, `257 MiB` peak allocated, `360 MiB` peak reserved (`4688 MiB` free).
    - `DA3-Base @ 504px` (default): `111–116 ms` landscape / `109–148 ms` portrait, `749 MiB` peak allocated, `1004 MiB` peak reserved (`4044 MiB` free).
    - `DA3Mono-Large @ 504px`: `83–101 ms` landscape / `108–140 ms` portrait, `1581 MiB` peak allocated, `1942 MiB` peak reserved (`3106 MiB` free).
  - Verified deterministic VRAM reclamation (`5026 MiB` free restored after every model switch).

### 2. Executed Verification Commands & Outcomes
1. `Set-Location backend; .\.venv\Scripts\alembic.exe upgrade head` -> **PASS (`c396900047ca -> d91f48e2a105`)**.
2. `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -p no:cacheprovider` -> **PASS (`13 passed in 5.40s`)**: Verified non-finite sanitization, near-white/far-black `1/Z` normalization, `sky` mask handling, shared LUT parity, cache hits without GPU re-execution, OOM consent retry payload without silent mutation, cooperative running-job cancellation, startup orphan recovery, 16-bit PNG/TIFF/Side-by-Side export dimensions, and cross-user `403` isolation.
3. `.\backend\.venv\Scripts\python.exe scripts\benchmark_gpu.py --resolutions 504 644 756 896 1008` -> **PASS (`Exit Code 0`)**: Measured all 14 supported `(model, resolution)` combinations on RTX 4050 (`docs/benchmarks/gpu_benchmark_latest.json`).
4. Live end-to-end CUDA verification (`verify_live_cuda_e2e.py` against real `DA3-BASE` on RTX 4050 + SSE + SQLite + 16-bit export) -> **PASS**: Streamed real stages `['validating_input', 'loading_model', 'running_inference', 'postprocessing', 'completed']`, `693 MiB` peak VRAM, `78 ms` second-run cache hit, and full `1376×768` `[0, 65535]` 16-bit PNG + `2752×768` Side-by-Side PNG export.
5. `pnpm --dir frontend run typecheck; pnpm --dir frontend run lint; pnpm --dir frontend run build` -> **PASS (`Exit Code 0`)**: 0 TypeScript errors, 0 ESLint warnings/errors, all `8/8` Next.js 16.5.0 routes compiled cleanly.

### 3. Remaining Scope for Next Phase (Phase 6)
- Sliding-window chunked video depth inference (`DA3-SMALL` / `DA3-BASE` / `DA3MONO-LARGE`), inter-chunk scale-and-shift temporal stabilization, and FFmpeg H.264/H.265/PNG-sequence video export muxing.

---

## Prior Completed Phases
- **Phase 4 (`87882ca`):** 5-region resizable Studio Editor (`/editor/[projectId]`), real media upload/streaming, external depth import, 2D Canvas LUTs, Zustand undo/redo, and `EditorSettings` persistence.
- **Phase 3 (`e57346a`):** 8 SQLAlchemy 2.0 entities, Argon2id auth + HttpOnly sessions + Origin/CSRF protection, `/login`, `/register`, and `/projects`.
- **Phase 2 (`4786e77`):** `#080809`/`#B5F36D` design system, self-hosted typography, and 11-section landing page.
- **Phase 0 (`bd1de27`):** Monorepo foundation, Python `3.11.15` venv, `torch==2.11.0+cu128`, editable `ByteDance-Seed/Depth-Anything-3`, and PowerShell scripts.
