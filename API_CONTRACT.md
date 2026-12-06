# API_CONTRACT.md — Zepthify REST API Specification (`/api/v1`)

> **Canonical Source of Truth** between `backend/app/api/` (FastAPI + Pydantic v2) and `frontend/src/lib/api/` (TypeScript + TanStack Query). Any change to routes, status codes, query params, or payload shapes MUST update this contract first.

---

## 1. Transport, Versioning & Security Architecture

- **Base URL (Local Dev):** `http://localhost:8000` (or `http://127.0.0.1:8000` when frontend is accessed via `http://127.0.0.1:3000`)
- **API Prefix:** `/api/v1`
- **OpenAPI Docs:** `/docs` (Swagger UI), `/openapi.json`
- **Explicit CORS Policy:**
  - `allow_origins`: configured via `CORS_ORIGINS` (default `["http://localhost:3000", "http://127.0.0.1:3000"]`)
  - `allow_credentials`: `true`
  - `allow_methods`: `["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]`
  - `allow_headers`: `["Content-Type", "Accept", "X-CSRF-Token", "X-Requested-With"]`

### Session Cookie & CSRF Protection Configuration

Zepthify uses **persistent, server-managed SQLite sessions** (`sessions` table storing only SHA-256 hashes of 256-bit tokens) paired with **HttpOnly cookies** and dual **Origin + CSRF token validation**. Authentication tokens are **never** stored in `localStorage` or `sessionStorage`.

1. **Session Cookie (`zepthify_session`):** `HttpOnly=true`, `Path=/`, `Max-Age=604800` (7 days), `SameSite=Lax` (dev/same-site).
2. **CSRF Companion Cookie (`zepthify_csrf`) & Header (`X-CSRF-Token`):** Bound per server session; every authenticated state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) MUST send `X-CSRF-Token` matching the session's `csrf_token` (constant-time `hmac.compare_digest`).
3. **Origin Validation:** Every state-changing request carrying an `Origin` or `Referer` header is verified against `CORS_ORIGINS`; mismatched origins fail with `403 ORIGIN_NOT_ALLOWED`.

| Environment | Frontend Origin | Backend Origin | `SESSION_COOKIE_SECURE` | `SESSION_COOKIE_SAMESITE` | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Local Development** | `http://localhost:3000` | `http://localhost:8000` | `false` | `lax` | Matching hostname (`localhost` -> `localhost` or `127.0.0.1` -> `127.0.0.1`) preserves same-site `SameSite=Lax` cookie delivery. |
| **Production (Same-Site)** | `https://app.example.com` | `https://api.example.com` | `true` | `lax` | Set `SESSION_COOKIE_DOMAIN=.example.com` and strict HTTPS `CORS_ORIGINS`. |
| **Production (Cross-Site)** | `https://frontend.vercel.app` | `https://api.render.com` | `true` | `none` | Only when strictly cross-site over HTTPS; keep `X-CSRF-Token` + `Origin` allowlist enforced. |

### Standard Error Response Schema (`4xx` / `5xx`)

```json
{
  "error": {
    "code": "CSRF_INVALID",
    "message": "Invalid or missing CSRF token.",
    "hint": "Include the X-CSRF-Token header matching your active session."
  }
}
```

Canonical `error.code` values:
- `VALIDATION_ERROR` (`422`)
- `UNAUTHORIZED` (`401`), `INVALID_CREDENTIALS` (`401`)
- `FORBIDDEN` (`403`), `ORIGIN_NOT_ALLOWED` (`403`), `CSRF_INVALID` (`403`), `ACCOUNT_DISABLED` (`403`)
- `PROJECT_NOT_FOUND` (`404`), `MEDIA_NOT_FOUND` (`404`), `DEPTH_RESULT_NOT_FOUND` (`404`), `JOB_NOT_FOUND` (`404`), `EXPORT_NOT_FOUND` (`404`)
- `EMAIL_ALREADY_EXISTS` (`409`), `CONFLICT` (`409`)
- `UNSUPPORTED_MEDIA_TYPE` (`415`), `PAYLOAD_TOO_LARGE` (`413`), `QUEUE_FULL` (`429`)
- `MODEL_CHECKPOINT_MISSING` (`424`), `CUDA_UNAVAILABLE` (`503`), `VRAM_EXHAUSTED` (`507`)
- `FFMPEG_UNAVAILABLE` (`503`), `JOB_CANCELLED` (`409`), `WORKER_RESTARTED` (`500`), `INTERNAL_ERROR` (`500`)

---

## 2. Health & Runtime Probe (Implemented)

### `GET /api/v1/health`
Returns service readiness and non-destructive CUDA / DA3 / FFmpeg capability flags.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "service": "zepthify-backend",
  "version": "0.2.0",
  "environment": "development",
  "timestamp": "2026-12-05T00:30:00Z",
  "runtime": {
    "python_version": "3.11.15",
    "torch_installed": true,
    "cuda_available": true,
    "gpu_name": "NVIDIA GeForce RTX 4050 Laptop GPU",
    "vram_total_mb": 6140,
    "da3_package_available": true,
    "ffmpeg_available": true
  }
}
```

---

## 3. Authentication & Server-Managed Sessions (Implemented — Phase 3)

### `POST /api/v1/auth/register`
Registers a local account (Argon2id password hashing via `pwdlib`), persists a server-managed `Session`, and sets `zepthify_session` (`HttpOnly`) + `zepthify_csrf` cookies.

- **Request:** `{ "email": "studio@example.com", "display_name": "Elena Vance", "password": "StrongPassword123!" }`
- **Response `201 Created`:**
```json
{
  "user": {
    "id": "8f2a...",
    "email": "studio@example.com",
    "display_name": "Elena Vance",
    "created_at": "2026-12-05T00:30:00Z"
  },
  "csrf_token": "9e4f..."
}
```
- **Errors:** `409 EMAIL_ALREADY_EXISTS`, `422 VALIDATION_ERROR`, `403 ORIGIN_NOT_ALLOWED`.

### `POST /api/v1/auth/login`
Verifies email + password (timing-safe Argon2id verification), opens a persistent `Session`, and issues cookies.

- **Request:** `{ "email": "studio@example.com", "password": "StrongPassword123!" }`
- **Response `200 OK`:** `{ "user": UserRead, "csrf_token": "..." }`
- **Errors:** `401 INVALID_CREDENTIALS`, `403 ACCOUNT_DISABLED`, `403 ORIGIN_NOT_ALLOWED`.

### `POST /api/v1/auth/logout`
Requires valid `zepthify_session` cookie + `X-CSRF-Token` header. Revokes the session row (`revoked_at = now`) and clears cookies.

- **Response `200 OK`:** `{ "ok": true }`

### `GET /api/v1/auth/me`
Validates the `HttpOnly` session cookie against SQLite (`sessions`), updates `last_seen_at`, and returns the current user + active `csrf_token`.

- **Response `200 OK`:** `{ "user": UserRead, "csrf_token": "..." }`
- **Errors:** `401 UNAUTHORIZED`.

---

## 4. Projects, Media Authorization & Exports (Implemented — Phase 3)

All endpoints below require an authenticated server session (`401 UNAUTHORIZED` otherwise) and strictly enforce `resource.owner_id == current_user.id` (`403 FORBIDDEN` on cross-user access). State-changing routes also require valid `Origin` + `X-CSRF-Token`.

### `GET /api/v1/projects`
Query parameters:
- `search`: optional case-insensitive project name substring
- `media_type`: `all` (default) | `image` | `video`
- `status`: `all` (default) | `draft` | `processing` | `completed` | `failed`
- `favourite_only`: `boolean` (default `false`)
- `sort_by`: `updated_at` (default) | `created_at` | `name`
- `sort_order`: `desc` (default) | `asc`

**Response `200 OK`:**
```json
{
  "items": [
    {
      "id": "c7b2...",
      "owner_id": "8f2a...",
      "name": "Brutalist Colonnade",
      "description": null,
      "media_type": "image",
      "status": "draft",
      "is_favourite": false,
      "thumbnail_url": null,
      "last_opened_at": null,
      "created_at": "2026-12-05T00:35:00Z",
      "updated_at": "2026-12-05T00:35:00Z"
    }
  ],
  "total": 1
}
```

### `POST /api/v1/projects`
Creates a project and initializes default `EditorSettings` atomically.
- **Request:** `{ "name": "Brutalist Colonnade", "media_type": "image", "description": "Optional note" }`
- **Response `201 Created`:** `ProjectRead`

### `GET /api/v1/projects/{project_id}`
Returns `ProjectDetailRead` (includes `editor_settings` and `media_assets`).
- **Errors:** `404 PROJECT_NOT_FOUND`, `403 FORBIDDEN`.

### `PATCH /api/v1/projects/{project_id}`
Updates `name`, `description`, `is_favourite`, or `status`.
- **Response `200 OK`:** `ProjectRead`

### `POST /api/v1/projects/{project_id}/duplicate`
Duplicates an owned project (`"<name> (Copy)"`, reset to `draft`) along with its `EditorSettings`.
- **Response `201 Created`:** `ProjectRead`

### `DELETE /api/v1/projects/{project_id}`
Deletes an owned project, cascading DB child rows (`media_assets`, `depth_results`, `editor_settings`, `processing_jobs`, `export_records`) and safely unlinking owned local media files.
- **Response `204 No Content`**

### `GET /api/v1/projects/{project_id}/media` & `POST /api/v1/projects/{project_id}/media`
- `GET`: Lists media assets for an owned project (`403 FORBIDDEN` on cross-user access).
- `POST` (`multipart/form-data`, `file`, optional query `replace=true`): Validates magic bytes (JPEG/PNG/WebP/TIFF/HEIC or MP4/MOV/WebM/MKV), extracts dimensions/duration/FPS, generates a JPEG thumbnail, and persists to `storage/uploads/` & `storage/thumbnails/`.

### `GET /api/v1/media/{media_id}`, `/source`, `/thumbnail`, `/strip`
- Streams metadata (including FFprobe `video_codec`, `audio_codec`, `has_audio`, `is_vfr`, `has_strip`), original source file (supports HTTP `Range` for video scrubbing), poster thumbnail, or horizontal multi-frame timeline filmstrip JPEG (`/strip`) with strict `owner_id == current_user.id` enforcement. Video uploads enforce `MAX_VIDEO_DURATION_SECONDS=60` (`422 VIDEO_TOO_LONG`).

### `POST /api/v1/projects/{project_id}/depth-results/import` & `GET /api/v1/depth-results/{depth_result_id}/preview`
- `POST /projects/{project_id}/depth-results/import?depth_convention=near_white|far_white|raw_distance_z`: Validates and imports an external depth map (`PNG` 8/16-bit, `TIFF`, `JPEG`, `WebP`, or `NumPy .npy` `float16`/`float32`/`float64`/`uint8`/`uint16` with `allow_pickle=False`). Enforces 2D shape, finite numeric values (rejecting `NaN`/`Inf` and non-positive `raw_distance_z`), aspect ratio compatibility against source media, and generates canonical `_raw.npy`/`_prox.npy` + `_norm16.png` + `_gray8.png` artifacts (`model_id: "imported/user-depth-map"`).

### `GET /api/v1/projects/{project_id}/archive` & `POST /api/v1/projects/import-archive`
- `GET /projects/{project_id}/archive?include_depth_cache=true&include_previews=true`: Streams a versioned Zepthify project archive (`.zepth.zip`, `format: "zepthify-project-archive"`, `schema_version: "1.0"`) containing `manifest.json`, source media, adjustment settings & presets, required model metadata, optional cached depth predictions, and optional preview/filmstrip images.
- `POST /projects/import-archive` (`multipart/form-data`, `file`): Validates ZIP magic bytes, schema version, path safety (rejecting `..`, leading `/`, `\`, drive colons, symlinks, special device nodes, and encrypted entries), streaming uncompressed size ceilings (`<= 550 MB` per entry, `<= 1.2 GB` total, `<= 120x` compression ratio), media magic bytes, and `.npy` safety (`allow_pickle=False`). Assigns fresh UUIDs and `owner_id = current_user.id` and returns `201 Created` (`ProjectRead`).

### `PUT /api/v1/projects/{project_id}/settings`
- Persists non-destructive `EditorSettings` (`selected_model_id`, `process_res`, `preferred_device`, `colormap`, `invert`, `near_clip`, `far_clip`, `gamma`, `contrast`, `brightness`, `percentile_norm`, `gaussian_smoothing`, `edge_refinement`, `temporal_smoothing`, `video_fps_mode`, `stabilization_mode`, `trim_start`, `trim_end`, `active_depth_result_id`, `presets`) into SQLite for debounced autosave, `keepalive` project-switch flushes, and `Ctrl+S`.

### `GET /api/v1/exports`
Returns `{ "items": ExportRecordRead[], "total": number }` scoped to `current_user.id` (includes `project_name`, `mime_type`, `width`, `height`, `duration_seconds`, `frame_count`, `has_thumbnail`, `has_metadata`).

---

## 5. Depth Anything 3 Models, Inference Jobs, SSE Progress & Deliverables (Implemented — Phases 5–7)

All routes below require an authenticated session (`401 UNAUTHORIZED` otherwise) and enforce `owner_id == current_user.id` (`403 FORBIDDEN` on cross-user access). State-changing routes also require valid `Origin` + `X-CSRF-Token`.

### `GET /api/v1/models`
Returns approved Depth Anything 3 model specs (`DA3-SMALL`, `DA3-BASE` default image model, `DA3MONO-LARGE`), supported resolution multiples of `14`, and live CUDA memory telemetry (`resident_model_id`, `allocated_mb`, `reserved_mb`, `free_mb`, `total_mb`).

### `POST /api/v1/models/unload`
Releases any resident Depth Anything 3 checkpoint from GPU VRAM (`gc.collect()` + `torch.cuda.empty_cache()`) and returns updated `GpuMemoryTelemetryRead`.

### `POST /api/v1/projects/{project_id}/depth-jobs`
Enqueues a serialized single-GPU image or video depth estimation job (`batch_size = 1`, `max_gpu_concurrency = 1`; defaults to `DA3-BASE @ 504px` for images and `DA3-SMALL @ 504px` for videos). Reuses deterministic cached predictions unless `force_recompute: true`.
- **Request:**
```json
{
  "media_asset_id": "optional-defaults-to-latest",
  "model_id": "depth-anything/DA3-SMALL",
  "process_res": 504,
  "device": "cuda",
  "percentile_low": 1.0,
  "percentile_high": 99.0,
  "fps_mode": "original",
  "stabilization_mode": "stabilized",
  "temporal_smoothing": 0.25,
  "trim_start": 0.0,
  "trim_end": null,
  "force_recompute": false
}
```
- **Response `202 Accepted`:** `ProcessingJobRead` (`progress_mode: "indeterminate"` for single images; `progress_mode: "determinate"` with live `processed_frames` / `total_frames` for videos).
- **Consent-Gated Hardware Errors:** On `CUDA_UNAVAILABLE` (`503`) or `VRAM_EXHAUSTED` (`507` / failed job), returns `suggested_retry` (`{ "requires_user_consent": true, "model_id": "...", "process_res": 378, "device": "cuda" | "cpu", "description": "..." }`) without silently mutating user settings.

### `GET /api/v1/jobs/{job_id}` & `GET /api/v1/jobs/{job_id}/events`
- `GET /jobs/{job_id}`: Returns persistent `ProcessingJobRead` (including `cache_hit`, `result_depth_id`, `result_export_id`, and `suggested_retry`).
- `GET /jobs/{job_id}/events`: Server-Sent Events (`text/event-stream`) streaming `event: progress` JSON snapshots on every stage or frame transition until terminal status.

### `POST /api/v1/jobs/{job_id}/cancel`
Cooperatively cancels a `queued` or `running` inference or export job, terminates any active FFmpeg child processes, cleans up partial cache/export files, and preserves project status.

### `GET /api/v1/projects/{project_id}/depth-results`, `GET /api/v1/depth-results/{depth_result_id}`, `/preview`, `/video-preview`, & `/strip`
- Lists or inspects `DepthResultRead` metadata (`width`, `height`, `frame_count`, `fps`, `duration_seconds`, `stabilization_mode`, `inference_ms`, `vram_peak_mb`, `device_type`, `has_video_preview`, `has_raw_video_preview`, `has_strip`).
- `/preview?variant=base|gray8|norm16|color`: Streams image depth previews or video poster frames.
- `/video-preview?mode=stabilized|raw`: Streams fast-scrub H.264 grayscale video depth previews (`HTTP Range` supported) for real-time 60 FPS browser 2D Canvas recoloring.
- `/strip`: Streams the `D1 Depth` timeline thumbnail strip JPEG.

### `POST /api/v1/projects/{project_id}/exports`, `POST /api/v1/projects/{project_id}/export-jobs`, & `POST /api/v1/projects/{project_id}/exports/estimate`
- Supported image `export_format`: `png_gray8` (8-bit single-channel grayscale PNG), `png_16bit` (16-bit `uint16` grayscale PNG strictly derived from `float32`/`uint16` depth), `png_color` (8-bit RGB LUT PNG), `png_8bit`, `tiff_16bit`, `jpeg` (`jpeg_quality: 1..100`), `npy_float32` (raw `float32` relative model prediction `.npy`, explicitly labeled non-metric).
- Supported video `export_format`: `mp4_h264`, `webm_vp9`, `png_sequence_zip` with custom `target_width`/`target_height`, `target_fps`, `quality_preset` (`high` | `balanced` | `compact`) / `crf`, `trim_start`/`trim_end`, `preserve_audio`, `output_filename`, and `include_metadata_json`.
- `POST /projects/{project_id}/exports`: Synchronous export (`201 Created` `ExportRecordRead`).
- `POST /projects/{project_id}/export-jobs`: Background export job (`202 Accepted` `ProcessingJobRead`) with live SSE progress and cooperative cancellation (`result_export_id` populated on completion).
- `POST /projects/{project_id}/exports/estimate`: Computes exact output dimensions, frame count, FPS, duration, and estimated file size range (`ExportEstimateResponse`).

### `GET /api/v1/exports/{export_id}`, `/download`, `/thumbnail`, `/metadata` & `DELETE /api/v1/exports/{export_id}`
- `GET /exports/{export_id}`: Returns `ExportRecordRead` (`403 FORBIDDEN` on cross-user access).
- `GET /exports/{export_id}/download`: Streams rendered deliverable attachment.
- `GET /exports/{export_id}/thumbnail`: Streams JPEG preview thumbnail (`image/jpeg`).
- `GET /exports/{export_id}/metadata`: Downloads companion `.metadata.json` (documents model, dimensions, adjustments, and explicit relative non-metric depth notice — never labels relative depth as meters).
- `DELETE /exports/{export_id}`: Deletes an owned export record, its deliverable file, companion metadata JSON, and thumbnail (`204 No Content`).

---

## 6. User Preferences, Storage Telemetry, Cache Management & Account Settings (Implemented — Phase 7)

### `GET /api/v1/settings` & `PUT /api/v1/settings`
Reads or updates `UserPreferences` (`default_image_model_id`, `default_video_model_id`, `default_process_res`, `preferred_device`, `default_colormap`, `default_image_export_format`, `default_video_export_format`, `default_jpeg_quality`, `default_video_quality`, `default_include_metadata`, `default_preserve_audio`, and reusable `saved_presets`). Newly created projects inherit the user's saved defaults automatically.

### `GET /api/v1/settings/storage`
Computes strictly per-user (`owner_id == current_user.id`) byte totals and item counts across `uploads`, `thumbnails`, `depth_cache`, and `exports`, plus local drive free/total capacity.

### `POST /api/v1/settings/cache/clear`
- **Request:** `{ "target": "depth_cache" | "exports" | "all_cache", "confirm": true }` (`422 CONFIRMATION_REQUIRED` when `confirm != true`).
- Deletes only `current_user.id`'s cached `DepthResult`s and/or `ExportRecord`s while preserving source `MediaAsset` uploads and strictly isolating all other users' data.

### `PATCH /api/v1/auth/account` & `POST /api/v1/auth/sessions/revoke-others`
- `PATCH /auth/account`: Updates `display_name` and/or changes account password (verifying `current_password` via Argon2id and revoking other active sessions upon password rotation).
- `POST /auth/sessions/revoke-others`: Revokes all active sessions for `current_user.id` except the current session.
