"""Domain 4 — Single-resident Depth Anything 3 GPU lifecycle & inference manager.

Strict Domain 4 Rules (AGENTS.md):
- Zero HTTP (FastAPI) or database (SQLAlchemy) imports.
- Maximum 1 resident checkpoint on GPU VRAM at a time.
- Maximum 1 active GPU forward pass at a time (batch size = 1).
- Never silently switch model, resolution, or compute device; surface structured
  user-consent retry suggestions on CUDA unavailability or VRAM exhaustion.
"""

from __future__ import annotations

import gc
import os
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import torch

from app.inference.registry import (
    DA3_PATCH_MULTIPLE,
    DEFAULT_IMAGE_MODEL_ID,
    get_model_spec,
    suggest_reduced_retry,
)


class InferenceError(Exception):
    """Structured inference failure with error code and optional consent retry payload."""

    def __init__(
        self,
        *,
        code: str,
        message: str,
        hint: str | None = None,
        suggested_retry: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.hint = hint
        self.suggested_retry = suggested_retry


class InferenceValidationError(InferenceError):
    """Invalid model ID, resolution multiple, or image array."""

    def __init__(self, message: str, hint: str | None = None) -> None:
        super().__init__(code="VALIDATION_ERROR", message=message, hint=hint)


class InferenceDeviceUnavailableError(InferenceError):
    """Requested CUDA device is unavailable; requires explicit user consent to use CPU."""

    def __init__(
        self,
        message: str,
        *,
        suggested_retry: dict[str, Any],
        hint: str | None = None,
    ) -> None:
        super().__init__(
            code="CUDA_UNAVAILABLE",
            message=message,
            hint=hint,
            suggested_retry=suggested_retry,
        )


class InferenceOutOfMemoryError(InferenceError):
    """CUDA VRAM exhausted; cache reclaimed and explicit lower-setting retry offered."""

    def __init__(
        self,
        message: str,
        *,
        suggested_retry: dict[str, Any],
        hint: str | None = None,
    ) -> None:
        super().__init__(
            code="VRAM_EXHAUSTED",
            message=message,
            hint=hint,
            suggested_retry=suggested_retry,
        )


class InferenceCheckpointError(InferenceError):
    """Checkpoint could not be loaded or downloaded from local cache / Hugging Face Hub."""

    def __init__(self, message: str, hint: str | None = None) -> None:
        super().__init__(code="MODEL_CHECKPOINT_MISSING", message=message, hint=hint)


class InferenceCancelledError(InferenceError):
    """Inference job cooperatively cancelled by user."""

    def __init__(self, message: str = "Inference cancelled by user.") -> None:
        super().__init__(code="JOB_CANCELLED", message=message)


@dataclass(frozen=True)
class RawDepthPrediction:
    """Validated raw Depth Anything 3 output for a single image (B=1, N=1)."""

    depth_f32: np.ndarray  # Shape (H_pred, W_pred), float32 positive distance Z > 0
    confidence_f32: np.ndarray | None  # Shape (H_pred, W_pred), float32 if DualDPT
    sky_mask: np.ndarray | None  # Shape (H_pred, W_pred), bool if Mono-Large sky head
    model_id: str
    process_res: int
    device_used: str
    precision_dtype: str
    model_load_ms: int
    inference_ms: int
    vram_allocated_peak_mb: int | None
    vram_reserved_peak_mb: int | None
    vram_free_mb: int | None


def _is_oom_exception(exc: BaseException) -> bool:
    if isinstance(exc, torch.cuda.OutOfMemoryError):
        return True
    if isinstance(exc, RuntimeError) and "out of memory" in str(exc).lower():
        return True
    return False


class ModelManager:
    """Thread-safe single-resident Depth Anything 3 model lifecycle & inference manager."""

    def __init__(self, models_cache_dir: Path) -> None:
        self._models_cache_dir = models_cache_dir.resolve()
        self._gpu_lock = threading.Lock()
        self._model: Any = None
        self._resident_model_id: str | None = None
        self._resident_device: str | None = None

    @property
    def resident_model_id(self) -> str | None:
        return self._resident_model_id

    @property
    def resident_device(self) -> str | None:
        return self._resident_device

    def get_memory_telemetry(self) -> dict[str, Any]:
        """Inspect live CUDA VRAM allocation, reservation, and free headroom."""
        cuda_ok = bool(torch.cuda.is_available())
        if not cuda_ok or torch.cuda.device_count() == 0:
            return {
                "cuda_available": False,
                "gpu_name": None,
                "bf16_supported": False,
                "resident_model_id": self._resident_model_id,
                "resident_device": self._resident_device,
                "allocated_mb": None,
                "reserved_mb": None,
                "free_mb": None,
                "total_mb": None,
            }

        props = torch.cuda.get_device_properties(0)
        allocated_mb = int(torch.cuda.memory_allocated(0) // (1024 * 1024))
        reserved_mb = int(torch.cuda.memory_reserved(0) // (1024 * 1024))
        free_bytes, total_bytes = torch.cuda.mem_get_info(0)
        return {
            "cuda_available": True,
            "gpu_name": props.name,
            "bf16_supported": bool(torch.cuda.is_bf16_supported()),
            "resident_model_id": self._resident_model_id,
            "resident_device": self._resident_device,
            "allocated_mb": allocated_mb,
            "reserved_mb": reserved_mb,
            "free_mb": int(free_bytes // (1024 * 1024)),
            "total_mb": int(total_bytes // (1024 * 1024)),
        }

    def unload_model(self) -> dict[str, Any]:
        """Explicitly release any resident model and reclaim unused CUDA cache."""
        with self._gpu_lock:
            self._unload_locked()
        return self.get_memory_telemetry()

    def _unload_locked(self) -> None:
        """Release model references and reclaim CUDA cache (caller MUST hold _gpu_lock)."""
        if self._model is not None:
            try:
                self._model.to("cpu")
                if hasattr(self._model, "device"):
                    self._model.device = torch.device("cpu")
            except Exception:
                pass
            self._model = None

        self._resident_model_id = None
        self._resident_device = None
        gc.collect()

        if torch.cuda.is_available():
            try:
                torch.cuda.synchronize()
            except Exception:
                pass
            torch.cuda.empty_cache()
            if hasattr(torch.cuda, "ipc_collect"):
                torch.cuda.ipc_collect()

    def validate_inference_params(
        self,
        *,
        model_id: str,
        process_res: int,
        requested_device: str,
    ) -> torch.device:
        """Validate model_id, resolution multiple of 14, and explicit device availability."""
        spec = get_model_spec(model_id)
        if spec is None:
            raise InferenceValidationError(
                f"Unsupported Depth Anything 3 model '{model_id}'.",
                hint=(
                    "Supported models: depth-anything/DA3-SMALL, "
                    "depth-anything/DA3-BASE, depth-anything/DA3MONO-LARGE."
                ),
            )

        if process_res % DA3_PATCH_MULTIPLE != 0:
            raise InferenceValidationError(
                f"Inference resolution ({process_res}px) must be a multiple of {DA3_PATCH_MULTIPLE}.",
                hint=f"Allowed resolutions for {spec.label}: {', '.join(str(r) for r in spec.allowed_process_res)}.",
            )

        if process_res not in spec.allowed_process_res:
            raise InferenceValidationError(
                f"Resolution {process_res}px is outside safe 6 GB VRAM bounds for {spec.label}.",
                hint=f"Select one of: {', '.join(str(r) for r in spec.allowed_process_res)}.",
            )

        normalized_dev = requested_device.lower().strip()
        if normalized_dev not in ("cuda", "cpu"):
            raise InferenceValidationError(f"Unsupported compute device '{requested_device}'.")

        if normalized_dev == "cuda" and not torch.cuda.is_available():
            raise InferenceDeviceUnavailableError(
                "CUDA GPU acceleration is not available in the current runtime.",
                hint="Confirm to retry on CPU, or verify your NVIDIA CUDA driver.",
                suggested_retry=suggest_reduced_retry(
                    model_id,
                    process_res,
                    "cuda",
                    reason="cuda_unavailable",
                ),
            )

        return torch.device(normalized_dev)

    def _ensure_model_loaded_locked(
        self,
        model_id: str,
        target_device: torch.device,
        process_res_for_hint: int,
    ) -> int:
        """Ensure exactly `model_id` is resident on `target_device` (caller holds _gpu_lock)."""
        if (
            self._model is not None
            and self._resident_model_id == model_id
            and self._resident_device == target_device.type
        ):
            return 0

        # Single-resident model policy: unload any previous checkpoint first
        if self._model is not None:
            self._unload_locked()

        self._models_cache_dir.mkdir(parents=True, exist_ok=True)
        os.environ.setdefault("HF_HOME", str(self._models_cache_dir))
        os.environ.setdefault(
            "HUGGINGFACE_HUB_CACHE", str(self._models_cache_dir / "hub")
        )

        load_start = time.perf_counter()
        try:
            from depth_anything_3.api import DepthAnything3

            try:
                model = DepthAnything3.from_pretrained(
                    model_id,
                    cache_dir=str(self._models_cache_dir),
                )
            except Exception as dl_exc:
                if _is_oom_exception(dl_exc):
                    raise
                # Offline local-first fallback when checkpoint is already cached on disk
                model = DepthAnything3.from_pretrained(
                    model_id,
                    cache_dir=str(self._models_cache_dir),
                    local_files_only=True,
                )
            model = model.to(target_device)
            model.device = target_device
            model.eval()
        except Exception as exc:
            self._unload_locked()
            if _is_oom_exception(exc):
                raise InferenceOutOfMemoryError(
                    f"Not enough free GPU VRAM to load {model_id.replace('depth-anything/', '')}.",
                    hint="Close GPU-heavy apps or confirm a smaller model / lower resolution retry.",
                    suggested_retry=suggest_reduced_retry(
                        model_id,
                        process_res_for_hint,
                        target_device.type,
                        reason="vram_exhausted",
                    ),
                ) from exc
            raise InferenceCheckpointError(
                f"Failed to load checkpoint '{model_id}': {exc}",
                hint="Verify internet connectivity on first checkpoint download or check storage/models/.",
            ) from exc

        self._model = model
        self._resident_model_id = model_id
        self._resident_device = target_device.type
        return int(round((time.perf_counter() - load_start) * 1000))

    def predict_image(
        self,
        rgb_image: np.ndarray,
        *,
        model_id: str = DEFAULT_IMAGE_MODEL_ID,
        process_res: int = 504,
        requested_device: str = "cuda",
        on_stage: Callable[[str], None] | None = None,
        is_cancelled: Callable[[], bool] | None = None,
    ) -> RawDepthPrediction:
        """Run serialized single-image Depth Anything 3 inference (B=1, N=1, infer_gs=False)."""
        if (
            rgb_image.ndim != 3
            or rgb_image.shape[2] != 3
            or rgb_image.shape[0] < 2
            or rgb_image.shape[1] < 2
        ):
            raise InferenceValidationError(
                "Expected decoded 3-channel RGB image array with dimensions >= 2x2."
            )

        target_device = self.validate_inference_params(
            model_id=model_id,
            process_res=process_res,
            requested_device=requested_device,
        )

        with self._gpu_lock:
            if is_cancelled and is_cancelled():
                raise InferenceCancelledError()

            if on_stage:
                on_stage("loading_model")

            model_load_ms = self._ensure_model_loaded_locked(
                model_id=model_id,
                target_device=target_device,
                process_res_for_hint=process_res,
            )

            if is_cancelled and is_cancelled():
                raise InferenceCancelledError()

            if on_stage:
                on_stage("running_inference")

            imgs_gpu: torch.Tensor | None = None
            raw_output: dict[str, torch.Tensor] | None = None

            try:
                if target_device.type == "cuda":
                    torch.cuda.reset_peak_memory_stats(target_device)
                    torch.cuda.synchronize(target_device)

                infer_start = time.perf_counter()

                # Sequential single-image preprocessing (avoids spawning 8-thread pool per image)
                imgs_cpu, _, _ = self._model.input_processor(
                    [rgb_image],
                    None,
                    None,
                    process_res,
                    "upper_bound_resize",
                    num_workers=1,
                    sequential=True,
                )
                # Batch size = 1, views N = 1 -> shape (1, 1, 3, H_proc, W_proc)
                imgs_gpu = imgs_cpu.to(target_device, non_blocking=True)[None].float()

                with torch.inference_mode():
                    if target_device.type == "cuda":
                        use_bf16 = bool(torch.cuda.is_bf16_supported())
                        autocast_dtype = torch.bfloat16 if use_bf16 else torch.float16
                        precision_label = "bfloat16" if use_bf16 else "float16"
                        with torch.autocast(device_type="cuda", dtype=autocast_dtype):
                            raw_output = self._model.model(
                                imgs_gpu,
                                None,
                                None,
                                [],
                                False,  # infer_gs=False strictly enforced
                                False,
                                "saddle_balanced",
                            )
                    else:
                        precision_label = "float32"
                        raw_output = self._model.model(
                            imgs_gpu,
                            None,
                            None,
                            [],
                            False,  # infer_gs=False strictly enforced
                            False,
                            "saddle_balanced",
                        )

                    prediction = self._model.output_processor(raw_output)

                if target_device.type == "cuda":
                    torch.cuda.synchronize(target_device)

                inference_ms = int(round((time.perf_counter() - infer_start) * 1000))

                vram_alloc_peak: int | None = None
                vram_res_peak: int | None = None
                vram_free: int | None = None
                if target_device.type == "cuda":
                    vram_alloc_peak = int(
                        torch.cuda.max_memory_allocated(target_device) // (1024 * 1024)
                    )
                    vram_res_peak = int(
                        torch.cuda.max_memory_reserved(target_device) // (1024 * 1024)
                    )
                    free_b, _ = torch.cuda.mem_get_info(target_device)
                    vram_free = int(free_b // (1024 * 1024))

                depth_arr = np.asarray(prediction.depth[0], dtype=np.float32).copy()
                conf_arr = (
                    np.asarray(prediction.conf[0], dtype=np.float32).copy()
                    if getattr(prediction, "conf", None) is not None
                    else None
                )
                sky_arr = (
                    np.asarray(prediction.sky[0], dtype=bool).copy()
                    if getattr(prediction, "sky", None) is not None
                    else None
                )

            except InferenceError:
                raise
            except Exception as exc:
                if _is_oom_exception(exc):
                    imgs_gpu = None
                    raw_output = None
                    gc.collect()
                    if torch.cuda.is_available():
                        torch.cuda.empty_cache()
                    raise InferenceOutOfMemoryError(
                        (
                            f"CUDA out of memory while running "
                            f"{model_id.replace('depth-anything/', '')} at {process_res}px."
                        ),
                        hint="Confirm a lower resolution or smaller model retry below.",
                        suggested_retry=suggest_reduced_retry(
                            model_id,
                            process_res,
                            target_device.type,
                            reason="vram_exhausted",
                        ),
                    ) from exc
                raise InferenceError(
                    code="INFERENCE_FAILED",
                    message=f"Depth Anything 3 inference failed: {exc}",
                ) from exc
            finally:
                imgs_gpu = None
                raw_output = None

            if is_cancelled and is_cancelled():
                raise InferenceCancelledError()

            return RawDepthPrediction(
                depth_f32=depth_arr,
                confidence_f32=conf_arr,
                sky_mask=sky_arr,
                model_id=model_id,
                process_res=process_res,
                device_used=target_device.type,
                precision_dtype=precision_label,
                model_load_ms=model_load_ms,
                inference_ms=inference_ms,
                vram_allocated_peak_mb=vram_alloc_peak,
                vram_reserved_peak_mb=vram_res_peak,
                vram_free_mb=vram_free,
            )


_singleton_lock = threading.Lock()
_singleton_manager: ModelManager | None = None


def get_model_manager(models_cache_dir: Path) -> ModelManager:
    """Return process-wide ModelManager singleton bound to models_cache_dir."""
    global _singleton_manager
    with _singleton_lock:
        if _singleton_manager is None:
            _singleton_manager = ModelManager(models_cache_dir=models_cache_dir)
        return _singleton_manager
