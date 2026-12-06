"""Domain 6 — FFprobe / FFmpeg Video Metadata Extraction, Validation & Thumbnail Strips.

Supports MP4, WebM, MOV (and MKV) wherever the local FFmpeg/FFprobe build supports the codec.
Extracts:
- Duration (seconds)
- Frame rate (`avg_frame_rate` / `r_frame_rate` + VFR detection)
- Display dimensions (`width`, `height`, honoring 90/270-degree display rotation)
- Video & audio codec names and audio availability (`has_audio`)
- Packet/frame PTS timestamps when inspecting variable frame rate clips
- Poster JPEG thumbnail + multi-frame horizontal timeline filmstrip JPEG
"""

from __future__ import annotations

import json
import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.core.runtime import resolve_ffmpeg_binary, resolve_ffprobe_binary


class VideoProbeError(Exception):
    """Structured video probing or codec validation error."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class VideoStreamMetadata:
    width: int
    height: int
    duration_seconds: float
    fps: float
    frame_count: int
    video_codec: str
    has_audio: bool
    audio_codec: str | None
    is_vfr: bool
    sample_timestamps: list[float] = field(default_factory=list)
    poster_generated: bool = False
    strip_generated: bool = False


def _parse_rational_fps(rate_str: str | None) -> float | None:
    if not rate_str or rate_str in ("0/0", "0", "N/A"):
        return None
    if "/" in rate_str:
        parts = rate_str.split("/", 1)
        try:
            num = float(parts[0])
            den = float(parts[1])
            if den > 0 and num > 0:
                val = num / den
                return val if 0.5 <= val <= 240.0 else None
        except ValueError:
            return None
    try:
        val = float(rate_str)
        return val if 0.5 <= val <= 240.0 else None
    except ValueError:
        return None


def _parse_hms_duration(hms: str | None) -> float | None:
    """Parse HH:MM:SS.mmmmmm tag strings (common in Matroska/WebM stream tags)."""
    if not hms:
        return None
    m = re.match(r"^(\d+):(\d+):(\d+(?:\.\d+)?)", hms.strip())
    if not m:
        return None
    hours = int(m.group(1))
    mins = int(m.group(2))
    secs = float(m.group(3))
    total = hours * 3600 + mins * 60 + secs
    return total if total > 0 else None


def _extract_rotation_degrees(v_stream: dict[str, Any]) -> int:
    tags = v_stream.get("tags") or {}
    for key in ("rotate", "ROTATE"):
        if key in tags:
            try:
                return int(float(tags[key])) % 360
            except ValueError:
                pass
    for sd in v_stream.get("side_data_list") or []:
        if "rotation" in sd:
            try:
                return abs(int(round(float(sd["rotation"])))) % 360
            except ValueError:
                pass
    return 0


def extract_frame_timestamps(source_path: Path, max_packets: int = 120) -> list[float]:
    """Extract sorted presentation timestamps (seconds) via FFprobe packet inspection."""
    ffprobe_bin = resolve_ffprobe_binary()
    if not ffprobe_bin:
        return []
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts_time",
        "-read_intervals",
        f"%+#{max(1, int(max_packets))}",
        "-of",
        "json",
        str(source_path),
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, check=False)
        if proc.returncode != 0 or not proc.stdout.strip():
            return []
        data = json.loads(proc.stdout)
        pts: list[float] = []
        for pkt in data.get("packets") or []:
            raw = pkt.get("pts_time")
            if raw is not None:
                try:
                    pts.append(round(float(raw), 6))
                except ValueError:
                    pass
        return sorted(pts)
    except Exception:
        return []


def _measure_duration_via_ffmpeg_null(ffmpeg_bin: str, source_path: Path) -> float | None:
    """Fallback exact decode duration measurement for containers lacking duration headers (e.g. raw WebM)."""
    cmd = [
        ffmpeg_bin,
        "-nostdin",
        "-v",
        "info",
        "-i",
        str(source_path),
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=False)
    stderr = proc.stderr or ""
    matches = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", stderr)
    if not matches:
        return None
    h, m, s = matches[-1]
    dur = int(h) * 3600 + int(m) * 60 + float(s)
    return dur if dur > 0 else None


def probe_and_validate_video(
    source_path: Path,
    *,
    max_duration_seconds: float = 60.0,
    inspect_timestamps: bool = False,
) -> VideoStreamMetadata:
    """Validate video container/codec with FFprobe + FFmpeg and extract stream metadata."""
    ffmpeg_bin = resolve_ffmpeg_binary()
    ffprobe_bin = resolve_ffprobe_binary()
    if not ffmpeg_bin:
        raise VideoProbeError(
            "FFMPEG_UNAVAILABLE",
            "FFmpeg is not available on this machine. Run scripts/setup-backend.ps1.",
        )
    if not ffprobe_bin:
        raise VideoProbeError(
            "FFMPEG_UNAVAILABLE",
            "FFprobe is not available on this machine. Run scripts/setup-backend.ps1.",
        )

    probe_cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(source_path),
    ]
    proc = subprocess.run(probe_cmd, capture_output=True, text=True, timeout=20, check=False)
    if proc.returncode != 0 or not proc.stdout.strip():
        detail = (proc.stderr or "Unreadable container").strip().splitlines()[:1]
        msg = detail[0] if detail else "Unreadable container"
        raise VideoProbeError(
            "VALIDATION_ERROR",
            f"FFprobe could not parse video container: {msg}",
        )

    try:
        info = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise VideoProbeError("VALIDATION_ERROR", "FFprobe returned malformed metadata.") from exc

    streams: list[dict[str, Any]] = info.get("streams") or []
    fmt: dict[str, Any] = info.get("format") or {}

    video_streams = [s for s in streams if s.get("codec_type") == "video"]
    if not video_streams:
        raise VideoProbeError("VALIDATION_ERROR", "Uploaded file contains no video stream.")

    # Choose primary non-attached-pic video stream
    v_stream = next(
        (
            s
            for s in video_streams
            if not (s.get("disposition") or {}).get("attached_pic", 0)
        ),
        video_streams[0],
    )
    audio_streams = [s for s in streams if s.get("codec_type") == "audio"]

    raw_w = int(v_stream.get("width") or 0)
    raw_h = int(v_stream.get("height") or 0)
    if raw_w < 2 or raw_h < 2:
        raise VideoProbeError("VALIDATION_ERROR", "Invalid video dimensions.")

    rot = _extract_rotation_degrees(v_stream)
    if rot in (90, 270):
        width, height = raw_h, raw_w
    else:
        width, height = raw_w, raw_h

    video_codec = str(v_stream.get("codec_name") or "unknown").lower()
    has_audio = len(audio_streams) > 0
    audio_codec = (
        str(audio_streams[0].get("codec_name") or "").lower() or None
        if has_audio
        else None
    )

    avg_fps = _parse_rational_fps(v_stream.get("avg_frame_rate"))
    r_fps = _parse_rational_fps(v_stream.get("r_frame_rate"))
    fps = avg_fps or r_fps or 30.0

    is_vfr = False
    if avg_fps and r_fps and max(avg_fps, r_fps) > 0:
        rel_diff = abs(avg_fps - r_fps) / max(avg_fps, r_fps)
        if rel_diff > 0.03:
            is_vfr = True

    # Duration resolution across MP4, MOV, and WebM
    duration: float | None = None
    for cand in (v_stream.get("duration"), fmt.get("duration")):
        if cand is not None and cand != "N/A":
            try:
                val = float(cand)
                if val > 0:
                    duration = val
                    break
            except ValueError:
                pass

    if duration is None:
        tags = v_stream.get("tags") or {}
        fmt_tags = fmt.get("tags") or {}
        duration = _parse_hms_duration(
            tags.get("DURATION") or tags.get("duration") or fmt_tags.get("DURATION")
        )

    if duration is None:
        duration = _measure_duration_via_ffmpeg_null(ffmpeg_bin, source_path)

    if duration is None or duration <= 0.02:
        raise VideoProbeError(
            "VALIDATION_ERROR",
            "Could not determine a valid positive duration for the uploaded video.",
        )

    if duration > max_duration_seconds + 0.05:
        raise VideoProbeError(
            "VIDEO_TOO_LONG",
            (
                f"Video duration ({duration:.1f}s) exceeds the maximum allowed "
                f"duration of {int(max_duration_seconds)}s."
            ),
        )

    nb_frames_raw = v_stream.get("nb_frames")
    frame_count: int | None = None
    if nb_frames_raw and str(nb_frames_raw).isdigit():
        parsed_nb = int(nb_frames_raw)
        if parsed_nb > 0:
            frame_count = parsed_nb
    if frame_count is None:
        frame_count = max(1, int(round(duration * fps)))

    # Verify FFmpeg can actually decode the first frame of this codec
    decode_check = subprocess.run(
        [
            ffmpeg_bin,
            "-nostdin",
            "-v",
            "error",
            "-i",
            str(source_path),
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    if decode_check.returncode != 0:
        err_line = (decode_check.stderr or "Unsupported video codec").strip().splitlines()[:1]
        detail_msg = err_line[0] if err_line else "Unsupported video codec"
        raise VideoProbeError(
            "UNSUPPORTED_MEDIA_TYPE",
            f"Unsupported or corrupt video codec '{video_codec}': {detail_msg}",
        )

    timestamps: list[float] = []
    if inspect_timestamps or is_vfr:
        timestamps = extract_frame_timestamps(source_path, max_packets=60)
        if len(timestamps) >= 4 and not is_vfr:
            deltas = [
                timestamps[i + 1] - timestamps[i]
                for i in range(len(timestamps) - 1)
                if timestamps[i + 1] > timestamps[i]
            ]
            if deltas:
                min_dt, max_dt = min(deltas), max(deltas)
                if max_dt > 0 and (max_dt - min_dt) / max_dt > 0.15:
                    is_vfr = True

    return VideoStreamMetadata(
        width=width,
        height=height,
        duration_seconds=round(duration, 3),
        fps=round(fps, 3),
        frame_count=frame_count,
        video_codec=video_codec,
        has_audio=has_audio,
        audio_codec=audio_codec,
        is_vfr=is_vfr,
        sample_timestamps=timestamps,
    )


def generate_video_poster_and_strip(
    source_path: Path,
    poster_path: Path,
    strip_path: Path,
    *,
    duration_seconds: float,
    max_poster_dim: int = 480,
    tile_count: int = 10,
    tile_height: int = 84,
) -> tuple[bool, bool]:
    """Render a poster frame JPEG and a horizontal timeline filmstrip JPEG via FFmpeg."""
    ffmpeg_bin = resolve_ffmpeg_binary()
    if not ffmpeg_bin:
        return False, False

    poster_path.parent.mkdir(parents=True, exist_ok=True)
    strip_path.parent.mkdir(parents=True, exist_ok=True)

    seek_sec = min(max(0.0, duration_seconds * 0.1), max(0.0, duration_seconds - 0.05))
    poster_vf = (
        f"scale='min({max_poster_dim},iw)':'min({max_poster_dim},ih)'"
        ":force_original_aspect_ratio=decrease"
    )
    subprocess.run(
        [
            ffmpeg_bin,
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-ss",
            f"{seek_sec:.3f}",
            "-i",
            str(source_path),
            "-frames:v",
            "1",
            "-vf",
            poster_vf,
            "-q:v",
            "4",
            str(poster_path),
        ],
        capture_output=True,
        timeout=20,
        check=False,
    )

    tiles = max(4, min(16, int(tile_count)))
    safe_dur = max(0.25, float(duration_seconds))
    sample_fps = tiles / safe_dur
    strip_vf = f"fps={sample_fps:.5f},scale=-2:{int(tile_height)},tile={tiles}x1"
    subprocess.run(
        [
            ffmpeg_bin,
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-i",
            str(source_path),
            "-frames:v",
            "1",
            "-vf",
            strip_vf,
            "-q:v",
            "5",
            str(strip_path),
        ],
        capture_output=True,
        timeout=30,
        check=False,
    )

    return poster_path.is_file(), strip_path.is_file()
