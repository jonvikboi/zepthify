"""Domain 5/6 helper — Safe image/video probing, EXIF normalization, and thumbnail generation."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
from PIL import Image, ImageOps

# Register HEIF/HEIC support if pillow_heif is available
try:
    import pillow_heif

    pillow_heif.register_heif_opener()
except Exception:
    pass


IMAGE_MIME_TYPES = frozenset(
    {
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/tiff",
        "image/heic",
        "image/heif",
    }
)

VIDEO_MIME_TYPES = frozenset(
    {
        "video/mp4",
        "video/quicktime",
        "video/webm",
        "video/x-matroska",
    }
)

EXT_BY_MIME = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/tiff": ".tiff",
    "image/heic": ".heic",
    "image/heif": ".heif",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
    "video/x-matroska": ".mkv",
}


@dataclass(frozen=True)
class ProbedMediaMetadata:
    width: int | None
    height: int | None
    duration_seconds: float | None
    fps: float | None
    frame_count: int | None
    thumbnail_generated: bool


def sniff_mime_type(header_bytes: bytes, declared_mime: str | None, filename: str) -> str | None:
    """Validate file type using magic bytes rather than trusting extension alone."""
    if header_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if header_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(header_bytes) >= 12 and header_bytes[:4] == b"RIFF" and header_bytes[8:12] == b"WEBP":
        return "image/webp"
    if header_bytes[:4] in (b"II*\x00", b"MM\x00*"):
        return "image/tiff"
    if len(header_bytes) >= 12 and header_bytes[4:8] == b"ftyp":
        brand = header_bytes[8:12]
        if brand in (b"heic", b"heix", b"hevc", b"mif1", b"msf1"):
            return "image/heic"
        if brand == b"qt  " or filename.lower().endswith(".mov"):
            return "video/quicktime"
        return "video/mp4"
    if len(header_bytes) >= 8 and header_bytes[4:8] in (b"moov", b"wide", b"free", b"mdat"):
        if filename.lower().endswith(".mov") or declared_mime == "video/quicktime":
            return "video/quicktime"
    if header_bytes.startswith(b"\x1a\x45\xdf\xa3"):
        lower_name = filename.lower()
        if (
            b"webm" in header_bytes[:64].lower()
            or lower_name.endswith(".webm")
            or declared_mime == "video/webm"
        ):
            return "video/webm"
        return "video/x-matroska"
    return None


def probe_image_and_create_thumbnail(
    source_path: Path, thumbnail_path: Path, max_thumb_dim: int = 480
) -> ProbedMediaMetadata:
    """Inspect image dimensions and write an EXIF-oriented JPEG thumbnail."""
    with Image.open(source_path) as raw_img:
        img = ImageOps.exif_transpose(raw_img)
        width, height = img.size
        thumb = img.copy()
        thumb.thumbnail((max_thumb_dim, max_thumb_dim), Image.Resampling.LANCZOS)
        if thumb.mode not in ("RGB", "L"):
            thumb = thumb.convert("RGB")
        elif thumb.mode == "L":
            thumb = thumb.convert("RGB")
        thumbnail_path.parent.mkdir(parents=True, exist_ok=True)
        thumb.save(thumbnail_path, format="JPEG", quality=86, optimize=True)

    return ProbedMediaMetadata(
        width=width,
        height=height,
        duration_seconds=None,
        fps=None,
        frame_count=None,
        thumbnail_generated=thumbnail_path.is_file(),
    )


def probe_video_and_create_thumbnail(
    source_path: Path, thumbnail_path: Path, max_thumb_dim: int = 480
) -> ProbedMediaMetadata:
    """Inspect video metadata via OpenCV and capture a poster frame thumbnail."""
    cap = cv2.VideoCapture(str(source_path))
    if not cap.isOpened():
        raise ValueError("Unable to decode video stream.")

    try:
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)) or None
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)) or None
        fps_raw = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        fps = round(fps_raw, 3) if fps_raw > 0 else None
        frames_raw = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        frame_count = frames_raw if frames_raw > 0 else None
        duration = round(frame_count / fps_raw, 3) if (frame_count and fps_raw > 0) else None

        ok, frame = cap.read()
        thumb_ok = False
        if ok and frame is not None:
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            img = Image.fromarray(rgb)
            img.thumbnail((max_thumb_dim, max_thumb_dim), Image.Resampling.LANCZOS)
            thumbnail_path.parent.mkdir(parents=True, exist_ok=True)
            img.save(thumbnail_path, format="JPEG", quality=85, optimize=True)
            thumb_ok = thumbnail_path.is_file()
    finally:
        cap.release()

    return ProbedMediaMetadata(
        width=width,
        height=height,
        duration_seconds=duration,
        fps=fps,
        frame_count=frame_count,
        thumbnail_generated=thumb_ok,
    )
