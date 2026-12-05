"""Deterministic CPU-only Depth Anything 3 stand-in for integration tests (never touches CUDA)."""

from __future__ import annotations

import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import torch

from app.inference.manager import (
    InferenceCancelledError,
    InferenceOutOfMemoryError,
    ModelManager,
    RawDepthPrediction,
)
from app.inference.registry import suggest_reduced_retry


class FakeModelManager(ModelManager):
    """Produces a synthetic positive-distance depth ramp (left = near, right = far).

    - `process_res == 1008` simulates `torch.cuda.OutOfMemoryError` -> VRAM_EXHAUSTED.
    - `block_event` lets tests hold a job in `running_inference` to exercise cancellation.
    """

    def __init__(self, models_cache_dir: Path) -> None:
        super().__init__(models_cache_dir)
        self.predict_calls = 0
        self.block_event: threading.Event | None = None
        self.entered_inference = threading.Event()

    def validate_inference_params(
        self, *, model_id: str, process_res: int, requested_device: str
    ) -> torch.device:
        # Reuse real model/resolution validation but never require a physical GPU in tests.
        if requested_device == "cuda" and not torch.cuda.is_available():
            return super().validate_inference_params(
                model_id=model_id, process_res=process_res, requested_device="cpu"
            )
        return super().validate_inference_params(
            model_id=model_id, process_res=process_res, requested_device=requested_device
        )

    def get_memory_telemetry(self) -> dict[str, Any]:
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

    def predict_image(
        self,
        rgb_image: np.ndarray,
        *,
        model_id: str = "depth-anything/DA3-BASE",
        process_res: int = 504,
        requested_device: str = "cuda",
        on_stage: Callable[[str], None] | None = None,
        is_cancelled: Callable[[], bool] | None = None,
    ) -> RawDepthPrediction:
        self.predict_calls += 1
        if on_stage:
            on_stage("loading_model")
        self._resident_model_id = model_id
        self._resident_device = "cpu"
        if on_stage:
            on_stage("running_inference")
        self.entered_inference.set()

        if self.block_event is not None:
            self.block_event.wait(timeout=10.0)
        if is_cancelled and is_cancelled():
            raise InferenceCancelledError()

        if process_res == 1008:
            raise InferenceOutOfMemoryError(
                "CUDA out of memory (simulated).",
                suggested_retry=suggest_reduced_retry(model_id, process_res, requested_device),
            )

        h, w = rgb_image.shape[:2]
        pred_h = max(14, (h * 140) // max(h, w))
        pred_w = max(14, (w * 140) // max(h, w))
        ramp = np.linspace(1.0, 10.0, pred_w, dtype=np.float32)  # Z: near (left) -> far (right)
        depth = np.tile(ramp, (pred_h, 1))
        depth[0, 0] = np.nan  # exercise non-finite sanitization
        depth[0, 1] = np.inf

        return RawDepthPrediction(
            depth_f32=depth,
            confidence_f32=np.ones_like(depth),
            sky_mask=None,
            model_id=model_id,
            process_res=process_res,
            device_used="cpu",
            precision_dtype="float32",
            model_load_ms=1,
            inference_ms=5,
            vram_allocated_peak_mb=None,
            vram_reserved_peak_mb=None,
            vram_free_mb=None,
        )
