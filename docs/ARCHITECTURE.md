# Zepthify Domain Boundaries & Data Flow Reference

This document supplements [IMPLEMENTATION_PLAN.md](../IMPLEMENTATION_PLAN.md) and [AGENTS.md](../AGENTS.md) with strict dependency rules across the 8 architectural concerns.

## Dependency Direction Rules

1. **Frontend Presentation & Editor Interactions (`frontend/src/`)**
   - Communicates with Backend exclusively over documented `/api/v1/*` endpoints defined in [API_CONTRACT.md](../API_CONTRACT.md).
   - Performs real-time visual adjustments on HTML5 2D Canvas using precomputed 16-bit Lookup Tables (`Uint32Array`) so slider drags never trigger network or GPU round-trips.

2. **REST API & Authentication (`backend/app/api/`, `backend/app/auth/`)**
   - Handles HTTP parsing, Pydantic validation, auth dependencies, and status code mapping.
   - Delegates business logic to domain services (`projects`, `jobs`, `exports`). Never imports `torch` or `depth_anything_3` directly.

3. **Project & Storage Management (`backend/app/projects/`, `backend/app/storage/`)**
   - Owns SQLite metadata persistence and filesystem layout under `storage/`.
   - Enforces path-traversal protection: every resolved file path must satisfy `resolved_path.is_relative_to(storage_root)`.

4. **AI Inference (`backend/app/inference/`)**
   - Pure compute layer wrapping `DepthAnything3` (`DA3-SMALL`, `DA3-BASE`, `DA3MONO-LARGE`).
   - Enforces the **Single Resident Model Policy** on the 6 GB RTX 4050 Laptop GPU (`torch.bfloat16` autocast, `infer_gs=False`).
   - Returns raw NumPy `float32`/`float16` depth and optional confidence arrays; knows nothing about FastAPI or SQLAlchemy.

5. **Image Processing (`backend/app/processing/image/`)**
   - Pure NumPy / OpenCV / Pillow transforms: EXIF orientation normalization, robust percentile normalization (`[p1, p99]`), 16-bit PNG serialization, bilateral edge refinement, and deterministic LUT colormap rendering.

6. **Video Processing (`backend/app/processing/video/`)**
   - Wraps `ffprobe` / `ffmpeg` subprocesses, bounded frame extraction, overlapping temporal chunks, least-squares scale-and-shift inter-chunk alignment (`d_aligned = s * d_chunk + t` over overlap frames), and final MP4 stream muxing.

7. **Export Processing (`backend/app/exports/`)**
   - Composes cached raw depth data + saved `DepthAdjustments` into downloadable artifacts in `storage/exports/` (`png_8bit`, `png_16bit`, `tiff_16bit`, `mp4_h264`, `png_sequence_zip`).

8. **Background Job Management (`backend/app/jobs/`)**
   - Single-concurrency GPU worker polling/dispatching SQLite job records, persisting granular progress (`stage`, `progress_pct`, `eta_seconds`), handling cooperative cancellation, and recovering orphaned `running` jobs on server restart.
