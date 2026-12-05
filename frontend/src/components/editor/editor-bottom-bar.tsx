"use client";

import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
} from "lucide-react";
import { useRef, type PointerEvent, type RefObject } from "react";
import { Badge } from "@/components/ui/badge";
import { resolveApiAssetUrl } from "@/lib/api/client";
import { useEditorStore } from "@/stores/editor-store";
import { cn } from "@/lib/utils";
import type { MediaAssetRead, ProjectMediaType, ProjectStatus } from "@/types/api";

function formatTimecode(seconds: number, fps: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * Math.max(1, Math.round(fps)));
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

interface EditorBottomBarProps {
  projectMediaType: ProjectMediaType;
  projectStatus: ProjectStatus;
  sourceAsset: MediaAssetRead | null;
  hasDepthResult: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
}

export function EditorBottomBar({
  projectMediaType,
  projectStatus,
  sourceAsset,
  hasDepthResult,
  videoRef,
}: EditorBottomBarProps) {
  const zoom = useEditorStore((s) => s.zoom);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const currentTime = useEditorStore((s) => s.currentTime);
  const duration = useEditorStore((s) => s.duration);
  const fps = useEditorStore((s) => s.fps);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const trimStart = useEditorStore((s) => s.trimStart);
  const trimEnd = useEditorStore((s) => s.trimEnd);

  const togglePlaying = useEditorStore((s) => s.togglePlaying);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const setPlaybackRate = useEditorStore((s) => s.setPlaybackRate);
  const setTrimRange = useEditorStore((s) => s.setTrimRange);
  const stepFrames = useEditorStore((s) => s.stepFrames);

  const trackRef = useRef<HTMLDivElement>(null);

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(duration || sec, sec));
    setCurrentTime(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  };

  // IMAGE PROJECT BOTTOM STATUS BAR
  if (projectMediaType === "image") {
    const shortModel = aiConfig.selected_model_id.replace("depth-anything/", "");
    return (
      <footer
        aria-label="Image project telemetry bar"
        className="flex h-9 shrink-0 flex-wrap items-center justify-between gap-4 border-t border-z-border bg-z-surface px-4 font-mono text-[11px] text-z-text-secondary tabular-nums select-none"
      >
        <div className="flex items-center gap-4">
          <span>
            DIM:{" "}
            <strong className="font-medium text-z-text-primary">
              {sourceAsset?.width && sourceAsset?.height
                ? `${sourceAsset.width} × ${sourceAsset.height}px`
                : "NO MEDIA"}
            </strong>
          </span>
          <span>
            ZOOM:{" "}
            <strong className="font-medium text-z-text-primary">
              {Math.round(zoom * 100)}%
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-4">
          <span>
            MODEL:{" "}
            <strong className="font-medium text-z-text-primary">
              {shortModel} ({aiConfig.process_res}px)
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            STATUS:
            <Badge
              variant={
                projectStatus === "completed"
                  ? "accent"
                  : projectStatus === "failed"
                    ? "error"
                    : "default"
              }
              className="px-1.5 py-0 text-[10px]"
            >
              {projectStatus}
            </Badge>
          </span>
        </div>
      </footer>
    );
  }

  // VIDEO PROJECT TIMELINE & PLAYBACK REGION
  const safeDuration = Math.max(duration || sourceAsset?.duration_seconds || 0, 0.001);
  const playheadPct = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));
  const trimStartPct = Math.min(100, Math.max(0, (trimStart / safeDuration) * 100));
  const trimEndPct = Math.min(
    100,
    Math.max(trimStartPct, ((trimEnd || safeDuration) / safeDuration) * 100)
  );
  const thumbUrl = sourceAsset
    ? resolveApiAssetUrl(`/api/v1/media/${sourceAsset.id}/thumbnail`)
    : null;

  const handleTrackPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!trackRef.current || !sourceAsset) return;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    seekTo(ratio * safeDuration);
  };

  return (
    <section
      aria-label="Video timeline and playback controls"
      className="flex h-full flex-col justify-between border-t border-z-border bg-z-surface px-3 py-2 select-none"
    >
      {/* Transport Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={() => seekTo(trimStart)}
            title="Jump to Trim In"
            aria-label="Jump to Trim In"
            className="flex h-7 w-7 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={() => {
              stepFrames(-1);
              if (videoRef.current) {
                videoRef.current.currentTime = Math.max(
                  trimStart,
                  currentTime - 1 / Math.max(1, fps)
                );
              }
            }}
            title="Step back 1 frame (Left Arrow)"
            aria-label="Step back 1 frame"
            className="flex h-7 w-7 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            <StepBack className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={togglePlaying}
            title="Play / Pause (Space)"
            aria-label={isPlaying ? "Pause video" : "Play video"}
            className="flex h-7 w-9 items-center justify-center rounded bg-z-accent text-z-accent-ink hover:bg-z-accent-hover disabled:opacity-35 cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={() => {
              stepFrames(1);
              if (videoRef.current) {
                videoRef.current.currentTime = Math.min(
                  trimEnd || safeDuration,
                  currentTime + 1 / Math.max(1, fps)
                );
              }
            }}
            title="Step forward 1 frame (Right Arrow)"
            aria-label="Step forward 1 frame"
            className="flex h-7 w-7 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={() => seekTo(trimEnd || safeDuration)}
            title="Jump to Trim Out"
            aria-label="Jump to Trim Out"
            className="flex h-7 w-7 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Timecode & Duration */}
        <div className="font-mono text-xs tabular-nums">
          <span className="text-z-accent">{formatTimecode(currentTime, fps)}</span>
          <span className="mx-1.5 text-z-text-muted">/</span>
          <span className="text-z-text-secondary">
            {formatTimecode(duration || sourceAsset?.duration_seconds || 0, fps)}
          </span>
        </div>

        {/* Trim In/Out Quick Set + Playback Speed */}
        <div className="flex items-center gap-2 font-mono text-[10px]">
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={() => setTrimRange(currentTime, trimEnd || safeDuration)}
            title="Set trim start to playhead"
            className="rounded border border-z-border bg-z-bg px-2 py-1 text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            IN {trimStart.toFixed(1)}s
          </button>
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={() => setTrimRange(trimStart, currentTime)}
            title="Set trim end to playhead"
            className="rounded border border-z-border bg-z-bg px-2 py-1 text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            OUT {(trimEnd || duration || 0).toFixed(1)}s
          </button>

          <select
            aria-label="Playback speed"
            value={playbackRate}
            onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
            className="h-7 rounded border border-z-border bg-z-bg px-1.5 font-mono text-[11px] text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
          >
            {[0.25, 0.5, 1, 1.5, 2].map((speed) => (
              <option key={speed} value={speed}>
                {speed}x
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Stacked Original & Depth Tracks + Seekable Playhead + Trim Window */}
      <div
        ref={trackRef}
        onPointerDown={handleTrackPointerDown}
        className="relative flex-1 space-y-1.5 overflow-hidden rounded border border-z-border bg-z-bg p-2 cursor-pointer"
      >
        {/* Trim Excluded Shading */}
        <div
          aria-hidden="true"
          style={{ width: `${trimStartPct}%` }}
          className="pointer-events-none absolute inset-y-0 left-0 z-10 bg-z-bg/75 border-r border-amber-400/70"
        />
        <div
          aria-hidden="true"
          style={{ left: `${trimEndPct}%`, right: 0 }}
          className="pointer-events-none absolute inset-y-0 z-10 bg-z-bg/75 border-l border-amber-400/70"
        />

        {/* V1 Original Filmstrip Track */}
        <div className="relative flex h-9 items-center overflow-hidden rounded border border-z-border bg-z-surface">
          <span className="z-10 flex h-full shrink-0 items-center border-r border-z-border bg-z-bg/90 px-2 font-mono text-[10px] uppercase text-z-text-secondary">
            V1 Original
          </span>
          <div className="flex h-full flex-1 overflow-hidden">
            {thumbUrl ? (
              Array.from({ length: 8 }).map((_, idx) => (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  key={idx}
                  src={thumbUrl}
                  alt=""
                  aria-hidden="true"
                  className="h-full flex-1 object-cover opacity-70"
                />
              ))
            ) : (
              <div className="flex flex-1 items-center px-3 font-mono text-[10px] text-z-text-muted">
                Import a video clip to populate timeline filmstrip
              </div>
            )}
          </div>
        </div>

        {/* D1 Depth Track */}
        <div className="relative flex h-7 items-center overflow-hidden rounded border border-z-border bg-z-surface/70">
          <span className="z-10 flex h-full shrink-0 items-center border-r border-z-border bg-z-bg/90 px-2 font-mono text-[10px] uppercase text-z-accent">
            D1 Depth
          </span>
          <div
            className={cn(
              "flex h-full flex-1 items-center px-3 font-mono text-[10px]",
              hasDepthResult ? "text-z-accent" : "text-z-text-muted"
            )}
          >
            {hasDepthResult
              ? "Depth map linked (imported / preview ready)"
              : "Awaiting Phase 5 chunked Depth Anything 3 video inference"}
          </div>
        </div>

        {/* Playhead Needle */}
        <div
          aria-hidden="true"
          style={{ left: `${playheadPct}%` }}
          className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-z-accent"
        >
          <span className="absolute -left-1.5 top-0 h-2.5 w-3.5 rounded-b-sm bg-z-accent" />
        </div>
      </div>
    </section>
  );
}
