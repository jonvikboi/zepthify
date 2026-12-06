# RTX 4050 (6 GB VRAM) Depth Estimation, Post-Processing & Benchmark Guide

## 1. Hardware & Execution Profile
- **GPU:** NVIDIA GeForce RTX 4050 Laptop GPU (Ada Lovelace `SM89`, `6140 MiB` total dedicated VRAM; `~5026–5080 MiB` free alongside Windows DWM & desktop apps)
- **Runtime:** Python `3.11.15`, PyTorch `2.11.0+cu128`, CUDA `12.8`, native `torch.bfloat16` autocast (`torch.cuda.is_bf16_supported() == True`)
- **Attention Backend:** Native PyTorch CUDA `F.scaled_dot_product_attention` (`infer_gs=False` strictly enforced — zero 3D Gaussian Splatting or point-cloud overhead)
- **Concurrency & Residency Policy:**
  - Batch size: **`1`** (`(1, 1, 3, H_proc, W_proc)`)
  - Active GPU jobs: **`1` sequential worker** (`threading.Lock` + bounded `JobManager` queue)
  - Resident GPU checkpoints: **`1` model at a time** — switching models moves the prior checkpoint to CPU, clears references, runs `gc.collect()`, and calls `torch.cuda.empty_cache()` + `torch.cuda.ipc_collect()`.
  - Consent-gated fallback: On `CUDA_UNAVAILABLE` or `VRAM_EXHAUSTED`, Zepthify never silently changes model, resolution, or compute device; it returns a structured `suggested_retry` (`requires_user_consent: true`) so the user can review and confirm.

---

## 2. Depth Anything 3 Output Convention & Shared Normalization

### Raw Model Output vs Display Convention
- All approved Depth Anything 3 checkpoints (`DA3-SMALL`, `DA3-BASE`, `DA3MONO-LARGE`) use `activation="exp"` in `model/dpt.py`, outputting positive depth distance `Z > 0` (`float32`, shape `(N, H, W)`), where **smaller `Z` = NEAR** and **larger `Z` = FAR**.
- `DA3MONO-LARGE` (`use_sky_head=True`) additionally outputs a boolean `sky` mask marking infinite-distance sky pixels; `DA3-SMALL` and `DA3-BASE` (`DualDPT`) output a `conf` confidence tensor.
- **Separation of Raw Output & Display Grading:**
  1. Non-finite/non-positive values (`NaN`, `±Inf`, `<= 0`) are sanitized, and the untouched prediction is saved as a `float32` NumPy array (`storage/cache/depth/<project_id>/<depth_id>_raw.npy`, plus optional `_aux.npz` for `sky`/`conf`).
  2. For Zepthify's **near-white (`1.0` / `255` / `65535`) and far-black (`0.0` / `0`)** display convention, positive distance `Z` is converted to inverse depth / proximity `1.0 / max(Z, 1e-6)` (matching official `depth_anything_3/utils/visualize.py`), pinning `sky` pixels to the minimum non-sky proximity, and upsampling via bicubic interpolation (`cv2.INTER_CUBIC`) to exact EXIF-corrected original dimensions `(W_orig, H_orig)`.
  3. Both a lossless **16-bit base proximity PNG (`_norm16.png`)** and a configurable **robust percentile (`[1%, 99%]` default) 8-bit grayscale preview (`_gray8.png`)** (+ optional colorized preview `_color.png`) are cached locally.

### Shared 7-Step Post-Processing Adjustment Order
Both browser 2D Canvas preview (`frontend/src/lib/depth-luts.ts`) and backend full-resolution export (`backend/app/processing/image/luts.py`) apply adjustments in the exact same order without rerunning AI inference:
1. **Percentile Normalization** (`[p_low, p_high]` stretch when `percentile_norm = true`, else full `[0, 1]` range)
2. **Gaussian Smoothing** (separable Gaussian kernel / `cv2.GaussianBlur` with `sigma = gaussian_smoothing`)
3. **Edge-Preserving Filtering** (spatial-range bilateral filter / `cv2.bilateralFilter` blended by `edge_refinement`)
4. **Near & Far Clipping** (`clip((field - near_clip) / max(far_clip - near_clip, 0.01), 0, 1)`)
5. **Gamma Transfer Curve** (`v ** (1.0 / gamma)`)
6. **Contrast & Brightness** (`clip((v - 0.5) * contrast + 0.5 + brightness, 0, 1)`)
7. **Inversion & Lookup Table** (`invert` flip + shared 256-entry RGB LUTs for `grayscale`, `inferno`, `magma`, `plasma`, `viridis`, `turbo`, `coolwarm`; continuous `uint16` `0..65535` preserved for `png_16bit` / `tiff_16bit` grayscale exports).

---

## 3. Measured RTX 4050 GPU Benchmark Results (`scripts/benchmark_gpu.py`)

> **Executed on hardware:** NVIDIA GeForce RTX 4050 Laptop GPU (`6140 MiB` total VRAM, `5080 MiB` initial free VRAM, `5026 MiB` restored after every model unload), PyTorch `2.11.0+cu128` (`bfloat16`), batch size `1`, `4` timed steady-state runs per image after warm-up (`docs/benchmarks/gpu_benchmark_latest.json`).
> - **Landscape test plate:** `1376 × 768` (`frontend/public/demo/hero-corridor.jpg`)
> - **Portrait test plate:** `900 × 1200` (`3:4` studio portrait crop from `gallery-sculpture.jpg`)

| Model | Res (`px`) | Local Load (`ms`) | Warm-Up (`ms`) | Landscape Median (`ms`) | Portrait Median (`ms`) | Peak Allocated (`MiB`) | Peak Reserved (`MiB`) | Min Free VRAM (`MiB`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **DA3-Small** | `504` | `987–1182`* | `190–202`* | `97` (`56` best) | `108` (`54` best) | `257` | `360` | `4688` |
| **DA3-Small** | `644` | `1182` | `202` | `94` | `156` | `328` | `498` | `4550` |
| **DA3-Small** | `756` | `1891` | `270` | `146` | `229` | `397` | `626` | `4422` |
| **DA3-Small** | `896` | `987` | `190` | `153` | `150` | `496` | `826` | `4222` |
| **DA3-Small** | `1008` | `1040` | `206` | `164` | `212` | `595` | `1014` | `4034` |
| **DA3-Base** *(Default)* | `504` | `2236` | `217` | `116` (`111` best) | `148` (`109` best) | `749` | `1004` | `4044` |
| **DA3-Base** | `644` | `2346` | `226` | `156` | `186` | `897` | `1284` | `3764` |
| **DA3-Base** | `756` | `2656` | `251` | `162` | `223` | `1030` | `1586` | `3462` |
| **DA3-Base** | `896` | `1995` | `265` | `211` | `344` | `1225` | `1988` | `3060` |
| **DA3-Base** | `1008` | `2146` | `292` | `242` | `353` | `1407` | `2340` | `2708` |
| **DA3Mono-Large** | `504` | `3410–5529` | `166` | `101` (`83` best) | `140` (`108` best) | `1581` | `1942` | `3106` |
| **DA3Mono-Large** | `644` | `4939` | `163` | `150` | `183` | `1647` | `2110` | `2938` |
| **DA3Mono-Large** | `756` | `3410` | `194` | `193` | `278` | `1781` | `2312` | `2736` |
| **DA3Mono-Large** | `896` | `3629` | `263` | `269` | `380` | `1970` | `2724` | `2324` |

*\*First process-wide CUDA kernel initialization on the very first run (`DA3-Small @ 504px`) adds ~`1.1–1.3 s` warm-up; subsequent warm loads run in ~`190–206 ms`.*

### Observed Hardware Limitations & Safe Bounds
1. **Why `DA3Mono-Large` is capped at `896px`:** At `896px`, `DA3Mono-Large` reserves `2724 MiB` (`2324 MiB` free remaining). Capping `DA3Mono-Large` at `896px` preserves `> 2 GB` of safety margin when browsers, displays, or video decoders share the 6 GB laptop GPU.
2. **First-time Checkpoint Download:** Uncached checkpoints download once into `storage/models/` (`DA3-Small` ~`19s`, `DA3-Base` ~`48s`, `DA3Mono-Large` ~`111s` on unauthenticated Hugging Face Hub). Subsequent runs load directly from local NVMe disk in `1.0–3.6 s` with full offline `local_files_only=True` fallback.
3. **Single-Image Indeterminate vs Video Determinate Progress:** Single-image ViT + DPT inference runs as one atomic CUDA forward pass (`progress_mode: "indeterminate"`), whereas sequential video inference reports exact frame counts (`processed_frames / total_frames`, `progress_mode: "determinate"`).

---

## 4. Video Depth Estimation, VFR-to-CFR Timing & Temporal Consistency (Phase 6)

### Incremental Decode & VFR-to-CFR Timing Conversion
- **Supported Containers:** `MP4`, `WebM`, `MOV` (and `MKV`) validated via `ffprobe` + `ffmpeg` decode sanity checks up to an initial **`60`-second** maximum duration (`MAX_VIDEO_DURATION_SECONDS=60`).
- **Incremental Streaming (`O(1)` RAM / VRAM):** `backend/app/processing/video/pipeline.py` reads one `rgb24` frame at a time from an FFmpeg stdout pipe and runs sequential `batch_size = 1` inference (`depth-anything/DA3-SMALL` at `504px` default). No GPU tensors are retained across frames (`allocated_mb` remains flat at `140 MiB` before and after multi-second clips).
- **Explicit VFR-to-CFR Conversion:** Mobile and screen-recorded clips frequently use Variable Frame Rate (VFR). During FFmpeg decoding, Zepthify applies `-fps_mode cfr -vf fps=<effective_fps>` (`original`, `24`, `15`, or `12` FPS), mapping frame `k` deterministically to wall-clock timestamp `trim_start + k / effective_fps`. This preserves exact clip duration `(trim_end - trim_start)` and synchronization with the original audio stream (`was_vfr_converted` recorded in `manifest.json`).
- **Intermediate Frame Cache:** Lossless 16-bit per-frame inverse-depth PNGs + luma thumbnails + dual fast-scrub grayscale H.264 previews (`_preview_stab.mp4` and `_preview_raw.mp4`) are stored under `storage/cache/depth/<project_id>/`, so changing colormaps, tonal adjustments, or switching between `Stabilized` and `Raw (Unstabilized)` never reruns Depth Anything 3.

### Scene-Aware Temporal Consistency & Remaining Monocular Limitations
`backend/app/processing/video/stabilizer.py` (`TemporalDepthStabilizer`) mitigates frame-to-frame monocular scale drift via four stages:
1. **Scene-Cut Reset:** Combines downsampled `64×36` luma MAD and 16-bin histogram L1 distance (`scene_cut_threshold = 0.28`) to reset temporal state immediately at shot cuts (preventing cross-shot ghosting).
2. **Low-Motion Affine Scale-Shift Alignment:** Matches median/IQR inverse depth on static background pixels (`|ΔY| < 0.08`) against the prior aligned frame, gently damped (`0.90`) toward unity to prevent multi-second camera-dolly drift.
3. **Rolling Shot-Level Percentile Normalization:** Smooths `[p1, p99]` bounds over time (`alpha = 0.20`) so small objects entering/exiting frame edges do not cause global brightness pumping.
4. **Motion-Gated Bilateral Temporal EMA:** Applies `temporal_smoothing` weighted by `exp(-(ΔY/σ_y)^2 - (ΔD/σ_d)^2)` so static backgrounds stabilize while moving foreground subjects snap cleanly without ghost trails or lag.

**Remaining Artifacts & Honest Limitations:**
- Monocular per-frame inference does not solve 3D multi-view geometry: fast disocclusions, reflective/transparent surfaces, heavy motion blur, or scenes dominated by a single large moving subject (>80% of frame) can still exhibit subtle local depth shimmer or scale shifts.
- Users can toggle **Raw (Unstabilized)** at any time in both the live viewport and final video exports (`MP4`, `WebM`, `PNG Sequence ZIP`) to inspect or deliver unmediated per-frame DA3 predictions.

### Measured RTX 4050 Video Benchmark Results (`scripts/benchmark_video_gpu.py`)

> Executed on NVIDIA GeForce RTX 4050 Laptop GPU (`DA3-SMALL @ 504px`, `bfloat16`, `batch_size = 1`, raw data in `docs/benchmarks/video_gpu_benchmark_latest.json`):

| Test Clip | Container & Aspect | FPS (`src -> proc`) | Frames | Duration (`src -> exp`) | DA3 Mean (`ms/f`) | Pipeline (`fps`) | Alloc Before -> After (`MiB`) | Peak Alloc / Res (`MiB`) | Scene Cuts |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `landscape_16x9_mp4_24fps_cut` | MP4 `1280×720` (`16:9` + AAC) | `24 -> 24` | `48` | `2.0s -> 2.0s` | `142.2` | `4.00` | `140 -> 140` | `225 / 288` | `[0, 24]` |
| `portrait_9x16_webm_30fps` | WebM `720×1280` (`9:16`) | `30 -> 30` | `45` | `1.5s -> 1.5s` | `78.6` | `5.89` | `140 -> 140` | `225 / 288` | `[0]` |
| `classic_4x3_mov_15fps` | MOV `640×480` (`4:3`) | `15 -> 15` | `30` | `2.0s -> 2.0s` | `83.1` | `6.63` | `140 -> 140` | `257 / 360` | `[0]` |
| `landscape_reduced_30_to_15fps` | MP4 `1280×720` (`16:9` + AAC) | `30 -> 15` | `30` | `2.0s -> 2.0s` | `69.2` | `6.64` | `140 -> 140` | `225 / 360` | `[0]` |
