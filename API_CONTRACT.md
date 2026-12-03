# API_CONTRACT.md — Zepthify REST API Specification (`/api/v1`)

> **Canonical Source of Truth** between `backend/app/api/` (FastAPI + Pydantic v2) and `frontend/src/lib/api/` (TypeScript + TanStack Query). Any change to routes, status codes, query params, or payload shapes MUST update this contract first.

---

## 1. Transport, Versioning & Envelope Conventions

- **Base URL (Local Dev):** `http://127.0.0.1:8000`
- **API Prefix:** `/api/v1`
- **OpenAPI Docs:** `/docs` (Swagger UI), `/openapi.json`
- **Content Types:**
  - `application/json` for standard requests/responses
  - `multipart/form-data` for media uploads (`/api/v1/projects/{project_id}/media`)
  - `image/png` (8-bit preview / **16-bit raw normalized depth buffer**), `video/mp4`, `application/zip` for binary asset & export streaming
  - `text/event-stream` (SSE) or short-interval TanStack Query polling for live background job telemetry

### Standard Error Response Schema (`4xx` / `5xx`)

```json
{
  "error": {
    "code": "VRAM_EXHAUSTED",
    "message": "CUDA ran out of memory at process_res=1008 for DA3MONO-LARGE.",
    "hint": "Retry with process_res=644 or switch to depth-anything/DA3-BASE.",
    "details": {
      "model_id": "depth-anything/DA3MONO-LARGE",
      "process_res": 1008,
      "free_vram_mb": 412
    },
    "request_id": "req_01J9Z8Q7K4..."
  }
}
```

Canonical `error.code` values:
- `VALIDATION_ERROR` (`422`)
- `UNAUTHORIZED` (`401`), `FORBIDDEN` (`403`)
- `NOT_FOUND` (`404`), `CONFLICT` (`409`)
- `UNSUPPORTED_MEDIA_TYPE` (`415`), `PAYLOAD_TOO_LARGE` (`413`)
- `MODEL_CHECKPOINT_MISSING` (`424`), `VRAM_EXHAUSTED` (`507`)
- `FFMPEG_UNAVAILABLE` (`503`), `JOB_CANCELLED` (`409`), `INTERNAL_ERROR` (`500`)

---

## 2. Phase 0 Live Endpoint (Implemented & Verified Now)

### `GET /api/v1/health`
Lightweight readiness & environment probe used by PowerShell startup scripts and frontend connection indicator.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "service": "zepthify-backend",
  "version": "0.1.0",
  "environment": "development",
  "timestamp": "2026-12-02T16:30:00Z",
  "runtime": {
    "python_version": "3.11.15",
    "torch_installed": true,
    "cuda_available": true,
    "gpu_name": "NVIDIA GeForce RTX 4050 Laptop GPU",
    "vram_total_mb": 6141,
    "da3_package_available": true,
    "ffmpeg_available": true
  }
}
```

---

## 3. System & AI Model Capabilities (Phase 2)

### `GET /api/v1/system/capabilities`
Returns detailed GPU/VRAM telemetry, storage disk usage, FFmpeg binary status, and currently resident model in VRAM.

### `GET /api/v1/models`
Lists the three approved Depth Anything 3 configurations, local checkpoint cache presence in `storage/models/`, parameter counts, and recommended resolution bounds for 6 GB VRAM.

**Response `200 OK`:**
```json
{
  "resident_model_id": null,
  "models": [
    {
      "id": "depth-anything/DA3-SMALL",
      "preset": "da3-small",
      "label": "DA3 Small (Fast & Temporal)",
      "backbone": "vits",
      "params_millions": 80,
      "supports_confidence": true,
      "supports_temporal_attention": true,
      "cached_locally": false,
      "default_process_res": 504,
      "allowed_process_res": [378, 504, 644, 756, 896, 1008],
      "recommended_vram_mb": 1800
    },
    {
      "id": "depth-anything/DA3-BASE",
      "preset": "da3-base",
      "label": "DA3 Base (Balanced Studio)",
      "backbone": "vitb",
      "params_millions": 120,
      "supports_confidence": true,
      "supports_temporal_attention": true,
      "cached_locally": false,
      "default_process_res": 504,
      "allowed_process_res": [378, 504, 644, 756, 896, 1008],
      "recommended_vram_mb": 2600
    },
    {
      "id": "depth-anything/DA3MONO-LARGE",
      "preset": "da3mono-large",
      "label": "DA3 Mono Large (Maximum Detail)",
      "backbone": "vitl",
      "params_millions": 335,
      "supports_confidence": false,
      "supports_temporal_attention": false,
      "cached_locally": false,
      "default_process_res": 504,
      "allowed_process_res": [378, 504, 644, 756, 896],
      "recommended_vram_mb": 3900
    }
  ]
}
```

### `POST /api/v1/models/unload`
Explicitly unloads any resident model from GPU VRAM and runs `torch.cuda.empty_cache()`.

---

## 4. Authentication & User Settings (Phase 1)

Local SQLite-backed accounts with optional local single-user studio bootstrap.

- `POST /api/v1/auth/register` — `{ email, display_name, password }` -> `201 Created` `{ access_token, token_type, user }`
- `POST /api/v1/auth/login` — `{ email, password }` -> `200 OK` `{ access_token, token_type, user }`
- `GET /api/v1/auth/me` — Returns authenticated user profile & workspace preferences
- `PATCH /api/v1/settings` — Updates default DA3 model, default colormap, default `process_res`, and auto-unload timeout

---

## 5. Projects & Media Assets (Phase 1)

### Projects
- `GET /api/v1/projects?search=&media_type=&page=1&page_size=24` — Paginated project cards with thumbnail URLs and latest depth status
- `POST /api/v1/projects` — `{ name, description? }` -> `201 Created` `ProjectRead`
- `GET /api/v1/projects/{project_id}` — Full project state including media assets, active depth map metadata, and non-destructive adjustments
- `PATCH /api/v1/projects/{project_id}` — Rename/archive project
- `DELETE /api/v1/projects/{project_id}` — Deletes project DB rows and cascades cleanup of associated `storage/` files

### Media Ingestion & Streaming
- `POST /api/v1/projects/{project_id}/media` (`multipart/form-data`, `file`)
  - Validates MIME & magic bytes:
    - Images: `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/tiff`
    - Videos: `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`
  - Extracts dimensions, duration, FPS, frame count, and generates thumbnail in `storage/thumbnails/`.
  - Returns `201 Created` `MediaAssetRead`.
- `GET /api/v1/media/{media_id}/source` — Streams original source media (supports HTTP `Range` requests for video scrubbing)
- `GET /api/v1/media/{media_id}/thumbnail` — Streams cached WebP/PNG thumbnail
- `DELETE /api/v1/media/{media_id}` — Removes media asset and cached depth artifacts

---

## 6. Depth Estimation, Non-Destructive Adjustments & Cache Streaming (Phases 2–4)

### Canonical Non-Destructive Adjustment Schema (`DepthAdjustments`)

```json
{
  "colormap": "inferno",
  "invert": false,
  "near_clip": 0.0,
  "far_clip": 1.0,
  "gamma": 1.0,
  "contrast": 1.0,
  "brightness": 0.0,
  "edge_refinement": 0.0,
  "bilateral_sigma_color": 0.08,
  "bilateral_sigma_space": 3.0,
  "temporal_smoothing": 0.25
}
```

### Endpoints
- `POST /api/v1/media/{media_id}/depth-jobs`
  - Enqueues a GPU depth estimation job without blocking the HTTP thread.
  - **Request Body:**
    ```json
    {
      "model_id": "depth-anything/DA3-BASE",
      "process_res": 504,
      "normalization_mode": "percentile_1_99",
      "video_options": {
        "start_sec": 0.0,
        "end_sec": null,
        "target_fps": null,
        "chunk_size": 6,
        "chunk_overlap": 2,
        "temporal_align": true
      }
    }
    ```
  - **Response `202 Accepted`:** `JobRead` (`status: "queued"`)
- `GET /api/v1/media/{media_id}/depth-maps` — Lists generated raw depth caches (e.g., compare `DA3-SMALL` vs `DA3MONO-LARGE` on the same asset)
- `GET /api/v1/depth-maps/{depth_map_id}/raw-16bit` — Streams lossless 16-bit grayscale PNG (`uint16`) to power instant 60 FPS client-side HTML5 2D Canvas LUT grading
- `GET /api/v1/depth-maps/{depth_map_id}/confidence` — Streams 8-bit confidence map PNG when available (`DA3-SMALL` / `DA3-BASE`)
- `GET /api/v1/depth-maps/{depth_map_id}/frames/{frame_index}/raw-16bit` — Streams 16-bit depth frame for interactive video frame scrubbing
- `PUT /api/v1/projects/{project_id}/adjustments` — Persists non-destructive `DepthAdjustments` JSON in SQLite (zero GPU re-inference)

---

## 7. Background Jobs & Export Deliverables (Phases 2 & 5)

### Job Lifecycle State Machine
`queued` -> `running` -> `completed` | `failed` | `cancelled`

### Job Endpoints
- `GET /api/v1/jobs?project_id=&status=` — Lists active and recent background jobs (`depth_image`, `depth_video`, `export_image`, `export_video`, `model_download`)
- `GET /api/v1/jobs/{job_id}` — Returns `status`, `stage`, `progress_pct` (`0.0..100.0`), `processed_frames`, `total_frames`, `eta_seconds`, `vram_peak_mb`, and `result_ref`
- `GET /api/v1/jobs/{job_id}/events` — Server-Sent Events (`text/event-stream`) live progress feed
- `POST /api/v1/jobs/{job_id}/cancel` — Triggers cooperative cancellation token and cleans `storage/temp/<job_id>/`

### Export Endpoints
- `POST /api/v1/exports`
  - **Request Body:**
    ```json
    {
      "project_id": "prj_01...",
      "depth_map_id": "dmap_01...",
      "format": "png_16bit",
      "layout": "depth_only",
      "apply_adjustments": true,
      "video_codec": "h264",
      "crf": 18,
      "preserve_audio": false
    }
    ```
  - Supported `format` enum: `png_8bit`, `png_16bit`, `tiff_16bit`, `mp4_h264`, `png_sequence_zip`
  - Supported `layout` enum: `depth_only`, `side_by_side_horizontal`, `side_by_side_vertical`
  - **Response `202 Accepted`:** `JobRead`
- `GET /api/v1/exports/{export_id}/download` — Streams final file with `Content-Disposition: attachment`
