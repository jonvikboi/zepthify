# PROGRESS.md — Zepthify Engineering Progress Ledger

## Current Status: Phase 6 (Video Depth Estimation & Functional Video Timeline) Completed & Verified

---

## Phase 6 — Video Depth Estimation, Temporal Consistency & Synchronized Video Timeline

### 1. Completed Deliverables
- [x] **FFprobe / FFmpeg Video Validation, 60s Limit & Timeline Strips (`backend/app/processing/video/ffprobe_io.py`, `backend/app/core/runtime.py`, `scripts/setup-backend.ps1`):**
  - Provisioned static FFmpeg + FFprobe (`9.1-essentials`) in `.tools/ffmpeg/bin/` and added automated setup logic in `scripts/setup-backend.ps1`.
  - Alembic migration `f42a91c8e301_phase6_video_metadata_and_timeline` added video codec, audio availability, VFR flag, filmstrip keys, frame count/FPS/duration, dual preview video keys, and persisted FPS/stabilization/trim settings.
  - Supports `MP4`, `WebM`, and `MOV` (plus `MKV`) with FFprobe stream inspection (`duration_seconds`, `fps`, display rotation-aware `width`/`height`, `video_codec`, `has_audio`, `audio_codec`, `is_vfr`, packet PTS timestamps) + FFmpeg first-frame decode verification and an initial **`60`-second** maximum video duration (`422 VIDEO_TOO_LONG`).
  - Generates both poster JPEG thumbnails and horizontal multi-frame timeline filmstrip JPEGs (`/api/v1/media/{id}/strip` & `/api/v1/depth-results/{id}/strip`).
- [x] **Incremental Streaming Video Pipeline & Scene-Aware Stabilization (`backend/app/processing/video/pipeline.py`, `backend/app/processing/video/stabilizer.py`):**
  - Defaults to `depth-anything/DA3-SMALL` at `504px` (`batch_size = 1`, `max_gpu_concurrency = 1`), streaming one RGB24 frame at a time from an FFmpeg stdout pipe without loading full videos into RAM or accumulating GPU tensors across frames.
  - Supports `Original FPS` and reduced FPS (`24`, `15`, `12` FPS) with documented VFR-to-CFR conversion (`-fps_mode cfr -vf fps=<effective_fps>`).
  - Implements `TemporalDepthStabilizer` (downsampled luma + histogram scene-cut reset, low-motion median/IQR affine scale-shift alignment, rolling shot-level percentile normalization, and motion-gated bilateral temporal EMA to prevent ghosting/lag around moving objects) alongside a retained **`Raw (Unstabilized)`** output option.
  - Stores bounded on-disk 16-bit per-frame intermediate PNGs (`<depth_id>_frames/`) + dual fast-scrub grayscale H.264 previews (`_preview_stab.mp4` and `_preview_raw.mp4`) so recoloring, toggling Stabilized/Raw, and exporting never rerun DA3.
  - Safe cooperative cancellation between frames, terminating child FFmpeg pipes and cleaning up incomplete `storage/temp/` and partial cache outputs.
- [x] **Deterministic Video Exporter (`backend/app/exports/video_exporter.py`, `backend/app/api/v1/inference.py`):**
  - Renders `MP4 (H.264)`, `WebM (VP9)`, and `PNG Sequence (ZIP)` in `Depth Only` or `Side-by-Side` layouts, `Stabilized` or `Raw` modes, with optional original audio stream preservation (`AAC`/`Opus`).
- [x] **Synchronized Video Viewport & Interactive Timeline (`frontend/src/components/editor/editor-viewport.tsx`, `editor-bottom-bar.tsx`, `editor-right-inspector.tsx`, `editor-dialogs.tsx`):**
  - `VideoGradedDepthCanvas` synchronizes source and depth `<video>` playback/seeking across Original, Depth, Side-by-Side, and draggable Split modes while recoloring preview frames (`<= 640px`) on HTML5 2D Canvas in real time.
  - Full timeline deck: Play/Pause (`Space`), click/drag scrubbing, calibrated zoomable Time Ruler (`1x`–`8x` Timeline Zoom), `V1 Source` & `D1 Depth` linked thumbnail strips, frame-by-frame stepping (`←`/`→`), draggable Trim In/Out handles, Playback Speed (`0.25x`–`2x`), Audio Mute toggle, and live `Frame X / Y` determinate progress telemetry.

### 2. Executed Verification Commands & Measured Outcomes
1. `Set-Location backend; .\.venv\Scripts\alembic.exe upgrade head` -> **PASS (`d91f48e2a105 -> f42a91c8e301`)**.
2. `Set-Location backend; .\.venv\Scripts\python.exe -m pytest -p no:cacheprovider` -> **PASS (`17 passed in 16.11s`)**: Verified MP4 (`16:9 @ 24fps + AAC`), WebM (`9:16 @ 30fps`), MOV (`1:1 @ 15fps`), `>60s` rejection, reduced `15fps` mode, scene-cut reset, motion-gated anti-ghosting, `MP4`/`Side-by-Side`/`PNG ZIP` exports without rerunning DA3, audio preservation, and mid-job cancellation + FFmpeg/temp cleanup.
3. `.\backend\.venv\Scripts\python.exe scripts\benchmark_video_gpu.py` -> **PASS (`Exit Code 0`, `docs/benchmarks/video_gpu_benchmark_latest.json`)**:
   - `1280×720 @ 24fps` MP4 (`48f`, mid-clip cut): `4.00 fps` end-to-end, `2.0s -> 2.0s` duration, `cuts=[0, 24]`, audio preserved, allocated VRAM `140 -> 140 MiB` (`225 MiB` peak).
   - `720×1280 @ 30fps` WebM (`45f` portrait): `5.89 fps` end-to-end (`78.6 ms/frame` DA3), `1.5s -> 1.5s`, allocated VRAM `140 -> 140 MiB`.
   - `640×480 @ 15fps` MOV (`30f`): `6.63 fps` end-to-end (`83.1 ms/frame` DA3), `2.0s -> 2.0s`, allocated VRAM `140 -> 140 MiB`.
   - `1280×720 @ 30->15fps` reduced mode (`30f`): `6.64 fps` end-to-end (`69.2 ms/frame` DA3), `2.0s -> 2.0s`, audio preserved, `5026 MiB` free VRAM restored on unload.
4. `pnpm --dir frontend run typecheck; pnpm --dir frontend run lint; pnpm --dir frontend run build` -> **PASS (`Exit Code 0`)**: 0 TypeScript errors, 0 ESLint errors/warnings, all `8/8` Next.js 16.5.0 routes compiled cleanly.

---

## Prior Completed Phases
- **Phase 5 (`1ea8e61`):** Real Depth Anything 3 CUDA inference (`DA3-SMALL`, `DA3-BASE`, `DA3MONO-LARGE`), 12-step image pipeline, shared LUTs, 16-bit PNG/TIFF exports, and RTX 4050 image benchmarks.
- **Phase 4 (`87882ca`):** 5-region resizable Studio Editor (`/editor/[projectId]`), media upload/streaming, external depth import, 2D Canvas LUTs, and Zustand undo/redo.
- **Phase 3 (`e57346a`):** 8 SQLAlchemy 2.0 entities, Argon2id auth + HttpOnly sessions + Origin/CSRF protection, `/login`, `/register`, and `/projects`.
- **Phase 2 (`4786e77`):** `#080809`/`#B5F36D` design system, self-hosted typography, and 11-section landing page.
- **Phase 0 (`bd1de27`):** Monorepo foundation, Python `3.11.15` venv, `torch==2.11.0+cu128`, editable `ByteDance-Seed/Depth-Anything-3`, and PowerShell scripts.
