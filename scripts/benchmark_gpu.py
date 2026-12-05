"""Zepthify GPU benchmark for Depth Anything 3 on a 6 GB RTX 4050 Laptop GPU.

Measures for each (model, resolution) configuration across representative landscape & portrait images:
- checkpoint load time (`model_load_ms`)
- warm-up inference time (`warmup_inference_ms`, first CUDA forward pass after load)
- steady-state per-image inference time (`median`, `mean`, `min`, `max` over N timed runs, batch size 1)
- peak allocated & peak reserved CUDA memory (`peak_allocated_mb`, `peak_reserved_mb`)
- available (free) GPU memory before load and during resident execution (`free_mb_before_load`, `free_mb_resident`, `total_mb`)

Execution order follows Phase 5 governance:
1. Baseline 504px pass: DA3-SMALL @ 504px -> DA3-BASE @ 504px -> DA3MONO-LARGE @ 504px (if free VRAM permits)
2. Optional higher-resolution passes (644px, 756px) where baseline succeeded with sufficient VRAM headroom.

Usage (from repo root):
    .\\backend\\.venv\\Scripts\\python.exe scripts\\benchmark_gpu.py
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import statistics
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = REPO_ROOT / "backend"
sys.path.insert(0, str(BACKEND_ROOT))

MODELS_DIR = REPO_ROOT / "storage" / "models"
os.environ.setdefault("HF_HOME", str(MODELS_DIR))
os.environ.setdefault("HUGGINGFACE_HUB_CACHE", str(MODELS_DIR / "hub"))
os.environ.setdefault("MPLCONFIGDIR", str(REPO_ROOT / "storage" / "temp" / "matplotlib"))

import numpy as np  # noqa: E402
import torch  # noqa: E402
from PIL import Image, ImageOps  # noqa: E402

from app.inference.manager import InferenceError, ModelManager  # noqa: E402
from app.inference.registry import MODEL_SPEC_BY_ID  # noqa: E402

DEFAULT_LANDSCAPE = REPO_ROOT / "frontend" / "public" / "demo" / "hero-corridor.jpg"
DEFAULT_PORTRAIT_SOURCE = REPO_ROOT / "frontend" / "public" / "demo" / "gallery-sculpture.jpg"

MODEL_ALIASES = {
    "DA3-SMALL": "depth-anything/DA3-SMALL",
    "DA3-BASE": "depth-anything/DA3-BASE",
    "DA3MONO-LARGE": "depth-anything/DA3MONO-LARGE",
}


def _load_rgb(path: Path) -> np.ndarray:
    with Image.open(path) as img:
        return np.asarray(ImageOps.exif_transpose(img).convert("RGB"), dtype=np.uint8).copy()


def _make_portrait(rgb: np.ndarray) -> np.ndarray:
    """Return a true portrait image (3:4 aspect ratio, upscaled cleanly to 900x1200 if smaller)."""
    h, w = rgb.shape[:2]
    if h > w:
        return rgb
    target_w = max(2, int(round(h * 3 / 4)))
    x0 = max(0, (w - target_w) // 2)
    cropped = np.ascontiguousarray(rgb[:, x0 : x0 + target_w])
    pil_crop = Image.fromarray(cropped).resize((900, 1200), Image.Resampling.LANCZOS)
    return np.asarray(pil_crop, dtype=np.uint8).copy()


def _mem_info_mb() -> tuple[int, int]:
    free_b, total_b = torch.cuda.mem_get_info(0)
    return int(free_b // (1024 * 1024)), int(total_b // (1024 * 1024))


def _benchmark_single_config(
    manager: ModelManager,
    *,
    alias: str,
    model_id: str,
    res: int,
    images: dict[str, np.ndarray],
    runs: int,
    min_free_mb: int,
) -> dict[str, Any]:
    spec = MODEL_SPEC_BY_ID[model_id]
    if res not in spec.allowed_process_res:
        return {
            "model": alias,
            "model_id": model_id,
            "process_res": res,
            "status": "skipped_unsupported_res",
        }

    # Ensure previous model is unloaded before measuring clean baseline VRAM
    manager.unload_model()
    free_before, total_mb = _mem_info_mb()

    required_headroom = max(min_free_mb, int(spec.recommended_vram_mb * 0.55))
    if free_before < required_headroom:
        print(
            f"[SKIP] {alias} @ {res}px: free VRAM {free_before} MiB < safe threshold {required_headroom} MiB"
        )
        return {
            "model": alias,
            "model_id": model_id,
            "process_res": res,
            "status": "skipped_insufficient_vram",
            "free_mb_before_load": free_before,
            "total_mb": total_mb,
        }

    print(
        f"\n=== {alias} ({model_id}) @ {res}px | free VRAM before load: {free_before}/{total_mb} MiB ==="
    )

    first_img = next(iter(images.values()))
    try:
        warm = manager.predict_image(
            first_img,
            model_id=model_id,
            process_res=res,
            requested_device="cuda",
        )
    except InferenceError as exc:
        print(f"  [FAILED WARMUP] {exc.code}: {exc.message}")
        manager.unload_model()
        return {
            "model": alias,
            "model_id": model_id,
            "process_res": res,
            "status": "failed",
            "error_code": exc.code,
            "error_message": exc.message,
            "free_mb_before_load": free_before,
            "total_mb": total_mb,
        }

    free_resident, _ = _mem_info_mb()
    print(
        f"  Warm-up: load={warm.model_load_ms} ms | warmup_forward={warm.inference_ms} ms | "
        f"precision={warm.precision_dtype} | free_resident={free_resident} MiB"
    )

    per_image_metrics: dict[str, Any] = {}
    overall_peak_alloc = warm.vram_allocated_peak_mb or 0
    overall_peak_reserved = warm.vram_reserved_peak_mb or 0

    for img_label, rgb in images.items():
        timings: list[int] = []
        img_peak_alloc = 0
        img_peak_reserved = 0
        pred_shape: list[int] = []

        try:
            for _ in range(runs):
                pred = manager.predict_image(
                    rgb,
                    model_id=model_id,
                    process_res=res,
                    requested_device="cuda",
                )
                timings.append(pred.inference_ms)
                img_peak_alloc = max(img_peak_alloc, pred.vram_allocated_peak_mb or 0)
                img_peak_reserved = max(img_peak_reserved, pred.vram_reserved_peak_mb or 0)
                pred_shape = list(pred.depth_f32.shape)
        except InferenceError as exc:
            print(f"  [{img_label}] FAILED {exc.code}: {exc.message}")
            manager.unload_model()
            return {
                "model": alias,
                "model_id": model_id,
                "process_res": res,
                "status": "failed",
                "failed_on": img_label,
                "error_code": exc.code,
                "error_message": exc.message,
                "free_mb_before_load": free_before,
                "total_mb": total_mb,
            }

        overall_peak_alloc = max(overall_peak_alloc, img_peak_alloc)
        overall_peak_reserved = max(overall_peak_reserved, img_peak_reserved)
        free_after_img, _ = _mem_info_mb()

        per_image_metrics[img_label] = {
            "input_hw": [int(rgb.shape[0]), int(rgb.shape[1])],
            "output_depth_hw": pred_shape,
            "runs": runs,
            "median_ms": int(round(statistics.median(timings))),
            "mean_ms": round(statistics.mean(timings), 1),
            "min_ms": min(timings),
            "max_ms": max(timings),
            "peak_allocated_mb": img_peak_alloc,
            "peak_reserved_mb": img_peak_reserved,
            "free_mb_after": free_after_img,
        }
        print(
            f"  [{img_label}] input={rgb.shape[1]}x{rgb.shape[0]} -> pred={pred_shape[1]}x{pred_shape[0]} | "
            f"median={per_image_metrics[img_label]['median_ms']} ms "
            f"(min={min(timings)}, max={max(timings)}) | "
            f"peak_alloc={img_peak_alloc} MiB | peak_res={img_peak_reserved} MiB | free={free_after_img} MiB"
        )

    free_end, _ = _mem_info_mb()
    manager.unload_model()

    return {
        "model": alias,
        "model_id": model_id,
        "process_res": res,
        "status": "ok",
        "precision": warm.precision_dtype,
        "model_load_ms": warm.model_load_ms,
        "warmup_inference_ms": warm.inference_ms,
        "peak_allocated_mb": overall_peak_alloc,
        "peak_reserved_mb": overall_peak_reserved,
        "free_mb_before_load": free_before,
        "free_mb_resident": free_resident,
        "free_mb_end_before_unload": free_end,
        "total_mb": total_mb,
        "images": per_image_metrics,
    }


def run(args: argparse.Namespace) -> list[dict[str, Any]]:
    if not torch.cuda.is_available():
        print("CUDA is not available. Aborting GPU benchmark.")
        sys.exit(2)

    landscape = _load_rgb(Path(args.landscape))
    portrait = _make_portrait(_load_rgb(Path(args.portrait)))
    images = {
        "landscape": landscape,
        "portrait": portrait,
    }

    props = torch.cuda.get_device_properties(0)
    free0, total0 = _mem_info_mb()
    print(
        f"GPU: {props.name} | Total VRAM: {total0} MiB | Initial Free VRAM: {free0} MiB | "
        f"PyTorch: {torch.__version__} | bf16={torch.cuda.is_bf16_supported()}"
    )
    print(
        f"Representative inputs: landscape={landscape.shape[1]}x{landscape.shape[0]}, "
        f"portrait={portrait.shape[1]}x{portrait.shape[0]}"
    )

    manager = ModelManager(MODELS_DIR)
    results: list[dict[str, Any]] = []

    # 1. Mandatory 504px baseline order: DA3-SMALL -> DA3-BASE -> DA3MONO-LARGE
    baseline_res = 504
    passed_baseline_models: list[str] = []
    if baseline_res in args.resolutions:
        for alias in args.models:
            rec = _benchmark_single_config(
                manager,
                alias=alias,
                model_id=MODEL_ALIASES[alias],
                res=baseline_res,
                images=images,
                runs=args.runs,
                min_free_mb=args.min_free_mb,
            )
            results.append(rec)
            if rec.get("status") == "ok" and rec.get("free_mb_end_before_unload", 0) >= args.min_free_mb:
                passed_baseline_models.append(alias)
    else:
        passed_baseline_models = list(args.models)

    # 2. Optional higher resolutions for models that passed 504px with healthy VRAM headroom
    higher_resolutions = [r for r in args.resolutions if r != baseline_res]
    for alias in passed_baseline_models:
        for res in higher_resolutions:
            rec = _benchmark_single_config(
                manager,
                alias=alias,
                model_id=MODEL_ALIASES[alias],
                res=res,
                images=images,
                runs=args.runs,
                min_free_mb=args.min_free_mb,
            )
            results.append(rec)
            if rec.get("status") != "ok" or rec.get("free_mb_end_before_unload", 0) < args.min_free_mb:
                print(f"  Stopping higher resolutions for {alias} to preserve safe 6 GB VRAM margin.")
                break

    manager.unload_model()
    return results


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--models",
        nargs="+",
        default=["DA3-SMALL", "DA3-BASE", "DA3MONO-LARGE"],
        choices=list(MODEL_ALIASES),
    )
    parser.add_argument(
        "--resolutions",
        nargs="+",
        type=int,
        default=[504, 644, 756],
    )
    parser.add_argument("--runs", type=int, default=4, help="Timed steady-state runs per image")
    parser.add_argument(
        "--min-free-mb",
        type=int,
        default=650,
        help="Minimum free GPU memory (MiB) required to attempt higher resolutions",
    )
    parser.add_argument("--landscape", default=str(DEFAULT_LANDSCAPE))
    parser.add_argument("--portrait", default=str(DEFAULT_PORTRAIT_SOURCE))
    parser.add_argument(
        "--output",
        default=str(REPO_ROOT / "docs" / "benchmarks" / "gpu_benchmark_latest.json"),
    )
    args = parser.parse_args()

    for res in args.resolutions:
        if res % 14 != 0:
            parser.error(f"Resolution {res} is not a multiple of 14")

    started = datetime.now(timezone.utc)
    results = run(args)
    out = {
        "timestamp_utc": started.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "gpu": torch.cuda.get_device_name(0),
        "vram_total_mb": int(torch.cuda.get_device_properties(0).total_memory // (1024 * 1024)),
        "torch": torch.__version__,
        "cuda_runtime": torch.version.cuda,
        "python": platform.python_version(),
        "bf16_supported": bool(torch.cuda.is_bf16_supported()),
        "runs_per_image": args.runs,
        "results": results,
    }
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"\nBenchmark summary written to {out_path}")


if __name__ == "__main__":
    main()
