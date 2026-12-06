"use client";

import {
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import { Badge } from "@/components/ui/badge";
import { resolveApiAssetUrl } from "@/lib/api/client";
import { useEditorStore } from "@/stores/editor-store";
import { cn } from "@/lib/utils";
import type {
  DepthResultRead,
  MediaAssetRead,
  ProcessingJobRead,
  ProjectMediaType,
  ProjectStatus,
} from "@/types/api";

function formatTimecode(seconds: number, fps: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * Math.max(1, Math.round(fps)));
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

function formatRulerTick(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins > 0) {
    return `${mins}:${secs < 10 ? "0" : ""}${secs.toFixed(secs % 1 === 0 ? 0 : 1)}`;
  }
  return `${secs.toFixed(secs % 1 === 0 ? 0 : 1)}s`;
}

interface EditorBottomBarProps {
  projectMediaType: ProjectMediaType;
  projectStatus: ProjectStatus;
  sourceAsset: MediaAssetRead | null;
  activeDepthResult?: DepthResultRead | null;
  activeJob?: ProcessingJobRead | null;
  hasDepthResult: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
}

export function EditorBottomBar({
  projectMediaType,
  projectStatus,
  sourceAsset,
  activeDepthResult = null,
  activeJob = null,
  hasDepthResult,
  videoRef,
}: EditorBottomBarProps) {
  const zoom = useEditorStore((s) => s.zoom);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const adjustments = useEditorStore((s) => s.adjustments);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const isMuted = useEditorStore((s) => s.isMuted);
  const isLooping = useEditorStore((s) => s.isLooping);
  const currentTime = useEditorStore((s) => s.currentTime);
  const duration = useEditorStore((s) => s.duration);
  const fps = useEditorStore((s) => s.fps);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const trimStart = useEditorStore((s) => s.trimStart);
  const trimEnd = useEditorStore((s) => s.trimEnd);
  const timelineZoom = useEditorStore((s) => s.timelineZoom);

  const togglePlaying = useEditorStore((s) => s.togglePlaying);
  const setIsPlaying = useEditorStore((s) => s.setIsPlaying);
  const toggleMuted = useEditorStore((s) => s.toggleMuted);
  const toggleLooping = useEditorStore((s) => s.toggleLooping);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const setPlaybackRate = useEditorStore((s) => s.setPlaybackRate);
  const setTrimRange = useEditorStore((s) => s.setTrimRange);
  const setTimelineZoom = useEditorStore((s) => s.setTimelineZoom);
  const stepFrames = useEditorStore((s) => s.stepFrames);

  const trackCanvasRef = useRef<HTMLDivElement>(null);
  const [dragTarget, setDragTarget] = useState<
    "playhead" | "trim-start" | "trim-end" | null
  >(null);

  const safeDuration = Math.max(
    duration || sourceAsset?.duration_seconds || 0,
    0.05
  );
  const effectiveTrimEnd =
    trimEnd > 0.02 && trimEnd <= safeDuration ? trimEnd : safeDuration;

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(safeDuration, sec));
    setCurrentTime(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  };

  // Compute adaptive ruler ticks based on duration & timelineZoom
  const rulerTicks = useMemo(() => {
    const visibleSpan = safeDuration / Math.max(1, timelineZoom);
    let step = 0.5;
    if (visibleSpan > 40) step = 5;
    else if (visibleSpan > 20) step = 2;
    else if (visibleSpan > 8) step = 1;
    else if (visibleSpan > 3) step = 0.5;
    else step = 0.25;

    const items: { sec: number; pct: number; major: boolean }[] = [];
    const count = Math.min(240, Math.floor(safeDuration / step));
    for (let i = 0; i <= count; i++) {
      const sec = Number((i * step).toFixed(3));
      items.push({
        sec,
        pct: (sec / safeDuration) * 100,
        major: i % 2 === 0,
      });
    }
    return items;
  }, [safeDuration, timelineZoom]);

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
  const playheadPct = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));
  const trimStartPct = Math.min(100, Math.max(0, (trimStart / safeDuration) * 100));
  const trimEndPct = Math.min(
    100,
    Math.max(trimStartPct, (effectiveTrimEnd / safeDuration) * 100)
  );

  const sourceStripUrl = sourceAsset
    ? resolveApiAssetUrl(
        sourceAsset.has_strip
          ? `/api/v1/media/${sourceAsset.id}/strip`
          : `/api/v1/media/${sourceAsset.id}/thumbnail`
      )
    : null;

  const depthStripUrl =
    activeDepthResult && (activeDepthResult.has_strip || activeDepthResult.id)
      ? resolveApiAssetUrl(`/api/v1/depth-results/${activeDepthResult.id}/strip`)
      : null;

  const isVideoJobRunning =
    activeJob &&
    activeJob.job_type === "video_depth" &&
    (activeJob.status === "queued" || activeJob.status === "running");

  const currentFrameIndex = Math.max(0, Math.floor(currentTime * Math.max(1, fps)));
  const hasAudioStream = Boolean(sourceAsset?.has_audio);

  const clientXToSeconds = (clientX: number): number => {
    const el = trackCanvasRef.current;
    if (!el) return currentTime;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return currentTime;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * safeDuration;
  };

  const beginTimelineDrag = (
    target: "playhead" | "trim-start" | "trim-end",
    event: PointerEvent<HTMLElement>
  ) => {
    if (!sourceAsset) return;
    event.stopPropagation();
    setDragTarget(target);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (target === "playhead") {
      setIsPlaying(false);
      seekTo(clientXToSeconds(event.clientX));
    }
  };

  const handleTimelinePointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!dragTarget) return;
    const sec = clientXToSeconds(event.clientX);
    if (dragTarget === "playhead") {
      seekTo(sec);
    } else if (dragTarget === "trim-start") {
      setTrimRange(sec, effectiveTrimEnd);
    } else if (dragTarget === "trim-end") {
      setTrimRange(trimStart, sec);
    }
  };

  const endTimelineDrag = (event: PointerEvent<HTMLElement>) => {
    if (dragTarget) {
      setDragTarget(null);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  };

  return (
    <section
      aria-label="Video timeline and playback controls"
      className="flex h-full flex-col justify-between border-t border-z-border bg-z-surface px-3 py-2 select-none"
    >
      {/* Transport, Audio Mute, Trim, Speed & Timeline Zoom Row */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 pb-1.5">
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
                  effectiveTrimEnd,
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
            onClick={() => seekTo(effectiveTrimEnd)}
            title="Jump to Trim Out"
            aria-label="Jump to Trim Out"
            className="flex h-7 w-7 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {/* Audio Mute Toggle */}
          <button
            type="button"
            disabled={!sourceAsset || !hasAudioStream}
            aria-pressed={isMuted}
            onClick={toggleMuted}
            title={
              !sourceAsset
                ? "No video loaded"
                : !hasAudioStream
                  ? "Clip has no audio track"
                  : isMuted
                    ? "Unmute audio"
                    : "Mute audio"
            }
            aria-label={isMuted ? "Unmute audio" : "Mute audio"}
            className={cn(
              "ml-1 flex h-7 w-7 items-center justify-center rounded border transition-colors cursor-pointer disabled:opacity-35",
              isMuted
                ? "border-amber-400/50 bg-amber-400/10 text-amber-300"
                : "border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary"
            )}
          >
            {isMuted || !hasAudioStream ? (
              <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {/* Loop Playback Toggle */}
          <button
            type="button"
            disabled={!sourceAsset}
            aria-pressed={isLooping}
            onClick={toggleLooping}
            title={
              isLooping
                ? "Disable loop playback"
                : "Loop playback within trim range"
            }
            aria-label={isLooping ? "Disable loop playback" : "Enable loop playback"}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded border transition-colors cursor-pointer disabled:opacity-35",
              isLooping
                ? "border-z-accent bg-z-accent/15 text-z-accent"
                : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
            )}
          >
            <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Timecode, Frame Counter & Live Inference Telemetry */}
        <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
          <div>
            <span className="text-z-accent">{formatTimecode(currentTime, fps)}</span>
            <span className="mx-1 text-z-text-muted">/</span>
            <span className="text-z-text-secondary">
              {formatTimecode(safeDuration, fps)}
            </span>
            <span className="ml-2 text-[10px] text-z-text-muted">
              F{String(currentFrameIndex).padStart(4, "0")}
            </span>
          </div>

          {isVideoJobRunning ? (
            <span className="inline-flex items-center gap-1.5 rounded border border-z-accent/40 bg-z-accent/10 px-2 py-0.5 text-[10px] text-z-accent">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              Frame {activeJob.processed_frames ?? 0} / {activeJob.total_frames ?? 1}
            </span>
          ) : null}
        </div>

        {/* Trim In/Out + Speed + Timeline Zoom */}
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={() => setTrimRange(currentTime, effectiveTrimEnd)}
            title="Set trim start to current playhead"
            className="rounded border border-z-border bg-z-bg px-2 py-1 text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary disabled:opacity-35 cursor-pointer tabular-nums"
          >
            IN {trimStart.toFixed(2)}s
          </button>
          <button
            type="button"
            disabled={!sourceAsset}
            onClick={() => setTrimRange(trimStart, currentTime)}
            title="Set trim end to current playhead"
            className="rounded border border-z-border bg-z-bg px-2 py-1 text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary disabled:opacity-35 cursor-pointer tabular-nums"
          >
            OUT {effectiveTrimEnd.toFixed(2)}s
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

          {/* Timeline Zoom Controls */}
          <div
            role="group"
            aria-label="Timeline horizontal zoom"
            className="inline-flex items-center rounded border border-z-border bg-z-bg p-0.5"
          >
            <button
              type="button"
              disabled={timelineZoom <= 1}
              onClick={() => setTimelineZoom(timelineZoom / 1.5)}
              title="Zoom out timeline"
              aria-label="Zoom out timeline"
              className="flex h-6 w-6 items-center justify-center rounded text-z-text-secondary hover:bg-z-elevated hover:text-z-text-primary disabled:opacity-30 cursor-pointer"
            >
              <Minus className="h-3 w-3" aria-hidden="true" />
            </button>
            <span className="min-w-[36px] text-center text-[10px] text-z-text-primary tabular-nums">
              {timelineZoom.toFixed(1)}x
            </span>
            <button
              type="button"
              disabled={timelineZoom >= 8}
              onClick={() => setTimelineZoom(timelineZoom * 1.5)}
              title="Zoom in timeline"
              aria-label="Zoom in timeline"
              className="flex h-6 w-6 items-center justify-center rounded text-z-text-secondary hover:bg-z-elevated hover:text-z-text-primary disabled:opacity-30 cursor-pointer"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Zoomed Timeline Container (Ruler + Linked V1 Original & D1 Depth Tracks) */}
      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden rounded border border-z-border bg-z-bg">
        <div
          ref={trackCanvasRef}
          onPointerDown={(e) => beginTimelineDrag("playhead", e)}
          onPointerMove={handleTimelinePointerMove}
          onPointerUp={endTimelineDrag}
          onPointerCancel={endTimelineDrag}
          style={{ width: `${timelineZoom * 100}%`, minWidth: "100%" }}
          className="relative flex h-full flex-col justify-between px-2 py-1.5 cursor-pointer"
        >
          {/* Calibrated Time Ruler */}
          <div className="relative h-5 shrink-0 border-b border-z-border/80 font-mono text-[9px] text-z-text-muted tabular-nums">
            {rulerTicks.map((tick) => (
              <div
                key={tick.sec}
                style={{ left: `${tick.pct}%` }}
                className="pointer-events-none absolute top-0 flex -translate-x-1/2 flex-col items-center"
              >
                <span
                  className={cn(
                    "w-px bg-z-border-strong",
                    tick.major ? "h-2.5" : "h-1.5 opacity-60"
                  )}
                />
                {tick.major ? (
                  <span className="mt-0.5 whitespace-nowrap">
                    {formatRulerTick(tick.sec)}
                  </span>
                ) : null}
              </div>
            ))}
          </div>

          {/* Linked Tracks Area */}
          <div className="relative mt-1 flex flex-1 flex-col justify-center gap-1.5">
            {/* Trim Out-of-Bounds Shading + Draggable Trim Handles */}
            <div
              aria-hidden="true"
              style={{ width: `${trimStartPct}%` }}
              className="pointer-events-none absolute inset-y-0 left-0 z-10 bg-z-bg/80"
            />
            <div
              aria-hidden="true"
              style={{ left: `${trimEndPct}%`, right: 0 }}
              className="pointer-events-none absolute inset-y-0 z-10 bg-z-bg/80"
            />

            {/* Left Trim Handle */}
            {sourceAsset ? (
              <div
                role="slider"
                tabIndex={0}
                aria-label="Trim start time"
                aria-valuemin={0}
                aria-valuemax={Number(effectiveTrimEnd.toFixed(2))}
                aria-valuenow={Number(trimStart.toFixed(2))}
                onPointerDown={(e) => beginTimelineDrag("trim-start", e)}
                onPointerMove={handleTimelinePointerMove}
                onPointerUp={endTimelineDrag}
                style={{ left: `${trimStartPct}%` }}
                title={`Trim In: ${trimStart.toFixed(2)}s (drag to adjust)`}
                className="absolute inset-y-0 z-20 -ml-1 flex w-2 cursor-ew-resize items-center justify-center bg-amber-400/80 hover:bg-amber-300"
              >
                <span className="h-4 w-0.5 rounded bg-z-bg" />
              </div>
            ) : null}

            {/* Right Trim Handle */}
            {sourceAsset ? (
              <div
                role="slider"
                tabIndex={0}
                aria-label="Trim end time"
                aria-valuemin={Number(trimStart.toFixed(2))}
                aria-valuemax={Number(safeDuration.toFixed(2))}
                aria-valuenow={Number(effectiveTrimEnd.toFixed(2))}
                onPointerDown={(e) => beginTimelineDrag("trim-end", e)}
                onPointerMove={handleTimelinePointerMove}
                onPointerUp={endTimelineDrag}
                style={{ left: `${trimEndPct}%` }}
                title={`Trim Out: ${effectiveTrimEnd.toFixed(2)}s (drag to adjust)`}
                className="absolute inset-y-0 z-20 -ml-1 flex w-2 cursor-ew-resize items-center justify-center bg-amber-400/80 hover:bg-amber-300"
              >
                <span className="h-4 w-0.5 rounded bg-z-bg" />
              </div>
            ) : null}

            {/* V1 Original Linked Filmstrip Track */}
            <div className="relative flex h-9 items-center overflow-hidden rounded border border-z-border bg-z-surface">
              <span className="z-10 flex h-full shrink-0 items-center border-r border-z-border bg-z-bg/95 px-2 font-mono text-[10px] uppercase text-z-text-secondary">
                V1 Source
              </span>
              {sourceStripUrl ? (
                <div
                  aria-hidden="true"
                  style={{
                    backgroundImage: `url("${sourceStripUrl}")`,
                    backgroundSize: "100% 100%",
                    backgroundRepeat: "no-repeat",
                  }}
                  className="h-full flex-1 opacity-80"
                />
              ) : (
                <div className="flex flex-1 items-center px-3 font-mono text-[10px] text-z-text-muted">
                  Import an MP4, WebM, or MOV video clip (up to 60s) to populate timeline
                </div>
              )}
            </div>

            {/* D1 Depth Linked Track */}
            <div className="relative flex h-8 items-center overflow-hidden rounded border border-z-border bg-z-surface/80">
              <span className="z-10 flex h-full shrink-0 items-center border-r border-z-border bg-z-bg/95 px-2 font-mono text-[10px] uppercase text-z-accent">
                D1 Depth
              </span>
              {hasDepthResult && depthStripUrl ? (
                <div className="relative h-full flex-1 overflow-hidden">
                  <div
                    aria-hidden="true"
                    style={{
                      backgroundImage: `url("${depthStripUrl}")`,
                      backgroundSize: "100% 100%",
                      backgroundRepeat: "no-repeat",
                    }}
                    className="h-full w-full opacity-75"
                  />
                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-z-accent/40 bg-z-bg/90 px-1.5 py-0.5 font-mono text-[9px] uppercase text-z-accent">
                    {aiConfig.stabilization_mode} · {adjustments.colormap}
                  </span>
                </div>
              ) : (
                <div
                  className={cn(
                    "flex h-full flex-1 items-center px-3 font-mono text-[10px]",
                    hasDepthResult ? "text-z-accent" : "text-z-text-muted"
                  )}
                >
                  {hasDepthResult
                    ? `Linked depth map ready (${adjustments.colormap})`
                    : "Click Generate Depth in the Right Inspector to compute linked frame depth"}
                </div>
              )}
            </div>
          </div>

          {/* Playhead Needle spanning Ruler + Both Tracks */}
          <div
            aria-hidden="true"
            style={{ left: `${playheadPct}%` }}
            className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-z-accent"
          >
            <span className="absolute -left-1.5 top-0 h-2.5 w-3.5 rounded-b-sm bg-z-accent shadow" />
          </div>
        </div>
      </div>
    </section>
  );
}
