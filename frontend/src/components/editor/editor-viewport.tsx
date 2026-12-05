"use client";

import {
  Columns2,
  Eye,
  Film,
  Grid,
  Hand,
  ImageIcon,
  Layers,
  Loader2,
  Maximize,
  Maximize2,
  Minimize,
  MoveHorizontal,
  SplitSquareHorizontal,
  UploadCloud,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  type WheelEvent,
} from "react";
import { useDropzone } from "react-dropzone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { resolveApiAssetUrl } from "@/lib/api/client";
import { renderGradedDepthToCanvas } from "@/lib/depth-luts";
import { useEditorStore, type ViewportMode } from "@/stores/editor-store";
import { cn } from "@/lib/utils";
import type { DepthAdjustments, MediaAssetRead, ProjectMediaType } from "@/types/api";

const DEV_FIXTURE_DEPTH_URL = "/demo/hero-corridor-depth.jpg";

interface GradedDepthCanvasProps {
  depthUrl: string;
  adjustments: DepthAdjustments;
  className?: string;
}

function GradedDepthCanvas({
  depthUrl,
  adjustments,
  className,
}: GradedDepthCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bufferRef = useRef<{
    url: string;
    width: number;
    height: number;
    lum: Uint8Array;
  } | null>(null);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const img = new window.Image();
    img.crossOrigin = "use-credentials";
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      const maxDim = 1024;
      const scale = Math.min(
        1,
        maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
      );
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));

      const scratch = document.createElement("canvas");
      scratch.width = width;
      scratch.height = height;
      const sctx = scratch.getContext("2d", { willReadFrequently: true });
      if (!sctx) return;
      sctx.drawImage(img, 0, 0, width, height);
      const rgba = sctx.getImageData(0, 0, width, height).data;
      const lum = new Uint8Array(width * height);
      for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
        lum[i] = Math.round(
          0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]
        );
      }

      bufferRef.current = { url: depthUrl, width, height, lum };
      setLoadedUrl(depthUrl);
    };
    img.src = depthUrl;

    return () => {
      cancelled = true;
    };
  }, [depthUrl]);

  useEffect(() => {
    const buf = bufferRef.current;
    const canvas = canvasRef.current;
    if (!buf || buf.url !== depthUrl || !canvas) return;
    renderGradedDepthToCanvas(canvas, buf.lum, buf.width, buf.height, adjustments);
  }, [depthUrl, loadedUrl, adjustments]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`Graded ${adjustments.colormap} depth map`}
      className={cn("block h-full w-full object-contain", className)}
    />
  );
}

interface EditorViewportProps {
  projectMediaType: ProjectMediaType;
  sourceAsset: MediaAssetRead | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  isUploading: boolean;
  uploadError: string | null;
  isGeneratingDepth?: boolean;
  onFileDropped: (file: File) => void;
  onImportDepthMap: () => void;
  onGenerateDepth?: () => void;
}

export function EditorViewport({
  projectMediaType,
  sourceAsset,
  videoRef,
  isUploading,
  uploadError,
  isGeneratingDepth = false,
  onFileDropped,
  onImportDepthMap,
  onGenerateDepth,
}: EditorViewportProps) {
  const viewportRootRef = useRef<HTMLDivElement>(null);
  const splitBoxRef = useRef<HTMLDivElement>(null);

  const viewMode = useEditorStore((s) => s.viewMode);
  const setViewMode = useEditorStore((s) => s.setViewMode);
  const zoom = useEditorStore((s) => s.zoom);
  const setZoom = useEditorStore((s) => s.setZoom);
  const zoomIn = useEditorStore((s) => s.zoomIn);
  const zoomOut = useEditorStore((s) => s.zoomOut);
  const panX = useEditorStore((s) => s.panX);
  const panY = useEditorStore((s) => s.panY);
  const setPan = useEditorStore((s) => s.setPan);
  const fitToScreen = useEditorStore((s) => s.fitToScreen);
  const actualSize = useEditorStore((s) => s.actualSize);
  const splitPosition = useEditorStore((s) => s.splitPosition);
  const setSplitPosition = useEditorStore((s) => s.setSplitPosition);
  const checkerboard = useEditorStore((s) => s.checkerboard);
  const toggleCheckerboard = useEditorStore((s) => s.toggleCheckerboard);
  const adjustments = useEditorStore((s) => s.adjustments);
  const activeDepthResultId = useEditorStore((s) => s.activeDepthResultId);
  const useDevFixtureDepth = useEditorStore((s) => s.useDevFixtureDepth);
  const setUseDevFixtureDepth = useEditorStore((s) => s.setUseDevFixtureDepth);

  // Video sync hooks
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const trimStart = useEditorStore((s) => s.trimStart);
  const trimEnd = useEditorStore((s) => s.trimEnd);
  const setVideoMeta = useEditorStore((s) => s.setVideoMeta);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const setIsPlaying = useEditorStore((s) => s.setIsPlaying);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [actualPixelMode, setActualPixelMode] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, origX: 0, origY: 0 });
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const sourceUrl = sourceAsset
    ? resolveApiAssetUrl(`/api/v1/media/${sourceAsset.id}/source`)
    : null;

  const activeDepthUrl = useDevFixtureDepth
    ? DEV_FIXTURE_DEPTH_URL
    : activeDepthResultId
      ? resolveApiAssetUrl(`/api/v1/depth-results/${activeDepthResultId}/preview`)
      : null;

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    multiple: false,
    disabled: isUploading,
    accept:
      projectMediaType === "video"
        ? {
            "video/mp4": [".mp4"],
            "video/quicktime": [".mov"],
            "video/webm": [".webm"],
            "video/x-matroska": [".mkv"],
          }
        : {
            "image/jpeg": [".jpg", ".jpeg"],
            "image/png": [".png"],
            "image/webp": [".webp"],
            "image/tiff": [".tif", ".tiff"],
            "image/heic": [".heic"],
          },
    onDrop: (acceptedFiles) => {
      if (acceptedFiles[0]) {
        onFileDropped(acceptedFiles[0]);
      }
    },
  });

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Keep HTML5 <video> synced with Zustand playback state
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = playbackRate;
    if (isPlaying) {
      void video.play().catch(() => setIsPlaying(false));
    } else {
      video.pause();
    }
  }, [isPlaying, playbackRate, videoRef, setIsPlaying]);

  const toggleFullscreen = useCallback(async () => {
    if (!viewportRootRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await viewportRootRef.current.requestFullscreen();
    }
  }, []);

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!sourceAsset) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    setActualPixelMode(false);
    setZoom(zoom * factor);
  };

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!sourceAsset || isDraggingSplit) return;
    if (event.button !== 0 && event.button !== 1) return;
    setIsPanning(true);
    panStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      origX: panX,
      origY: panY,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    const dx = event.clientX - panStartRef.current.x;
    const dy = event.clientY - panStartRef.current.y;
    setPan(panStartRef.current.origX + dx, panStartRef.current.origY + dy);
  };

  const handleStagePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (isPanning) {
      setIsPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  };

  const updateSplitFromClientX = (clientX: number) => {
    const box = splitBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0) return;
    setSplitPosition(((clientX - rect.left) / rect.width) * 100);
  };

  const handleSplitKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 3;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSplitPosition(splitPosition - step);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setSplitPosition(splitPosition + step);
    }
  };

  const renderSourceElement = () => {
    if (!sourceUrl || !sourceAsset) return null;

    if (projectMediaType === "video") {
      return (
        <video
          ref={videoRef}
          src={sourceUrl}
          crossOrigin="use-credentials"
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            const vid = e.currentTarget;
            setVideoMeta(vid.duration || 0, sourceAsset.fps ?? 30);
          }}
          onTimeUpdate={(e) => {
            const vid = e.currentTarget;
            if (trimEnd > 0 && vid.currentTime >= trimEnd) {
              vid.currentTime = trimStart;
              if (!isPlaying) vid.pause();
            }
            setCurrentTime(vid.currentTime);
          }}
          onEnded={() => setIsPlaying(false)}
          className="block h-full w-full object-contain"
        />
      );
    }

    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={sourceUrl}
        crossOrigin="use-credentials"
        alt={sourceAsset.original_filename}
        draggable={false}
        className="block h-full w-full object-contain"
      />
    );
  };

  const renderMissingDepthNotice = () => (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-z-bg/95 p-6 text-center">
      <Layers className="h-6 w-6 text-z-text-muted" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-display text-sm font-medium text-z-text-primary">
          {isGeneratingDepth ? "Generating Depth Map..." : "No depth map attached yet"}
        </p>
        <p className="max-w-xs text-xs leading-relaxed text-z-text-secondary">
          {projectMediaType === "image"
            ? "Run local Depth Anything 3 inference, import an external depth map, or enable the labeled Dev Fixture."
            : "Import an existing depth map PNG/JPG or enable the explicitly labeled Dev Fixture."}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {projectMediaType === "image" && onGenerateDepth ? (
          <Button
            variant="primary"
            size="sm"
            disabled={isGeneratingDepth}
            onClick={onGenerateDepth}
          >
            {isGeneratingDepth ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Inferring...
              </>
            ) : (
              "Generate Depth"
            )}
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" onClick={onImportDepthMap}>
          Import Depth Map
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setUseDevFixtureDepth(true)}
        >
          Enable Dev Fixture
        </Button>
      </div>
    </div>
  );

  const VIEW_MODES: readonly {
    id: ViewportMode;
    label: string;
    icon: typeof Eye;
  }[] = [
    { id: "original", label: "Original", icon: Eye },
    { id: "depth", label: "Depth", icon: Layers },
    { id: "side-by-side", label: "Side-by-Side", icon: Columns2 },
    { id: "split", label: "Split", icon: SplitSquareHorizontal },
  ];

  const checkerboardStyle = checkerboard
    ? {
        backgroundImage:
          "linear-gradient(45deg, #16161A 25%, transparent 25%), linear-gradient(-45deg, #16161A 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #16161A 75%), linear-gradient(-45deg, transparent 75%, #16161A 75%)",
        backgroundSize: "20px 20px",
        backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
      }
    : undefined;

  return (
    <section
      ref={viewportRootRef}
      aria-label="Central depth studio viewport"
      className="relative flex h-full min-h-0 flex-col bg-z-bg"
    >
      {/* Viewport Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-z-border bg-z-surface/90 px-3 py-1.5 select-none">
        {/* View Mode Segmented Switcher */}
        <div
          role="group"
          aria-label="Viewport comparison mode"
          className="inline-flex items-center rounded border border-z-border bg-z-bg p-0.5"
        >
          {VIEW_MODES.map((mode) => {
            const Icon = mode.icon;
            const active = viewMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                aria-pressed={active}
                onClick={() => setViewMode(mode.id)}
                title={mode.label}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded px-2 font-mono text-[10px] uppercase tracking-[0.06em] transition-colors cursor-pointer",
                  active
                    ? "bg-z-elevated text-z-accent"
                    : "text-z-text-secondary hover:text-z-text-primary"
                )}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{mode.label}</span>
              </button>
            );
          })}
        </div>

        {/* Zoom, Fit, 1:1, Checkerboard, Fullscreen */}
        <div className="flex items-center gap-1">
          <div className="inline-flex items-center rounded border border-z-border bg-z-bg p-0.5">
            <button
              type="button"
              onClick={() => {
                setActualPixelMode(false);
                zoomOut();
              }}
              title="Zoom out"
              aria-label="Zoom out"
              className="flex h-7 w-7 items-center justify-center rounded text-z-text-secondary hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
            >
              <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="min-w-[46px] text-center font-mono text-[11px] text-z-text-primary tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => {
                setActualPixelMode(false);
                zoomIn();
              }}
              title="Zoom in"
              aria-label="Zoom in"
              className="flex h-7 w-7 items-center justify-center rounded text-z-text-secondary hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
            >
              <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setActualPixelMode(false);
              fitToScreen();
            }}
            title="Fit to screen (F)"
            className="inline-flex h-8 items-center gap-1 rounded border border-z-border bg-z-bg px-2 font-mono text-[10px] uppercase text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary cursor-pointer"
          >
            <Maximize2 className="h-3 w-3" aria-hidden="true" />
            <span className="hidden md:inline">Fit</span>
          </button>

          <button
            type="button"
            aria-pressed={actualPixelMode}
            onClick={() => {
              setActualPixelMode((prev) => !prev);
              actualSize();
            }}
            title="Actual-size 1:1 pixel preview"
            className={cn(
              "inline-flex h-8 items-center rounded border px-2 font-mono text-[10px] uppercase transition-colors cursor-pointer",
              actualPixelMode
                ? "border-z-accent bg-z-elevated text-z-accent"
                : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
            )}
          >
            1:1
          </button>

          <button
            type="button"
            aria-pressed={checkerboard}
            onClick={toggleCheckerboard}
            title="Toggle checkerboard background"
            aria-label="Toggle checkerboard background"
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded border transition-colors cursor-pointer",
              checkerboard
                ? "border-z-accent bg-z-elevated text-z-accent"
                : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
            )}
          >
            <Grid className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen viewport"}
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen viewport"}
            className="flex h-8 w-8 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Maximize className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Main Canvas / Dropzone Area */}
      {!sourceAsset ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div
            {...getRootProps()}
            className={cn(
              "flex w-full max-w-xl flex-col items-center justify-center gap-4 rounded-lg border border-dashed p-10 text-center transition-colors cursor-pointer",
              isDragActive
                ? "border-z-accent bg-z-accent/5"
                : "border-z-border-strong bg-z-surface/60 hover:border-z-accent/70 hover:bg-z-surface"
            )}
          >
            <input {...getInputProps()} aria-label="Upload source media" />
            <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-z-border bg-z-bg text-z-accent">
              {isUploading ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : projectMediaType === "video" ? (
                <Film className="h-5 w-5" aria-hidden="true" />
              ) : (
                <UploadCloud className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-1.5">
              <h2 className="font-display text-lg font-medium text-z-text-primary">
                {isUploading
                  ? "Uploading media to local storage..."
                  : isDragActive
                    ? `Drop ${projectMediaType} file to import`
                    : `Drop your ${projectMediaType} here, or click to browse`}
              </h2>
              <p className="text-xs text-z-text-secondary">
                {projectMediaType === "video"
                  ? "Supports MP4, MOV, WebM, and MKV. Saved locally inside storage/uploads."
                  : "Supports JPEG, PNG, WebP, TIFF, and HEIC. Saved locally inside storage/uploads."}
              </p>
            </div>
            {uploadError ? (
              <p role="alert" className="text-xs text-z-error">
                {uploadError}
              </p>
            ) : null}
            <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
              <ImageIcon className="h-3 w-3" aria-hidden="true" />
              <span>SHORTCUT: CTRL+O TO IMPORT</span>
            </div>
          </div>
        </div>
      ) : (
        <div
          onWheel={handleWheel}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerUp}
          style={checkerboardStyle}
          className={cn(
            "relative flex flex-1 items-center justify-center overflow-hidden bg-[#080809] p-4",
            isPanning ? "cursor-grabbing" : "cursor-grab"
          )}
        >
          {/* Dev Fixture Transparent Disclosure Pill */}
          {useDevFixtureDepth && viewMode !== "original" ? (
            <div className="pointer-events-none absolute left-3 top-3 z-20">
              <Badge variant="placeholder" className="border-amber-400/50 text-amber-300">
                DEV FIXTURE DEPTH · NOT AI GENERATED
              </Badge>
            </div>
          ) : null}

          {/* Pan Hint */}
          {zoom > 1 ? (
            <div className="pointer-events-none absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 rounded border border-z-border bg-z-bg/90 px-2 py-1 font-mono text-[10px] text-z-text-muted">
              <Hand className="h-3 w-3" aria-hidden="true" />
              DRAG TO PAN
            </div>
          ) : null}

          {/* Transform Container */}
          <div
            style={{
              transform: `translate(${panX}px, ${panY}px) scale(${zoom})`,
              transformOrigin: "center center",
              width:
                actualPixelMode && sourceAsset.width
                  ? `${sourceAsset.width}px`
                  : undefined,
              height:
                actualPixelMode && sourceAsset.height
                  ? `${sourceAsset.height}px`
                  : undefined,
            }}
            className={cn(
              "relative transition-transform duration-75",
              actualPixelMode
                ? "shrink-0"
                : "flex h-full w-full max-h-full max-w-full items-center justify-center"
            )}
          >
            {viewMode === "original" ? (
              <div className="relative h-full w-full overflow-hidden rounded border border-z-border bg-z-bg">
                {renderSourceElement()}
              </div>
            ) : null}

            {viewMode === "depth" ? (
              <div className="relative h-full w-full overflow-hidden rounded border border-z-border bg-z-bg">
                {activeDepthUrl ? (
                  <GradedDepthCanvas
                    depthUrl={activeDepthUrl}
                    adjustments={adjustments}
                  />
                ) : (
                  renderMissingDepthNotice()
                )}
              </div>
            ) : null}

            {viewMode === "side-by-side" ? (
              <div className="grid h-full w-full grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="relative overflow-hidden rounded border border-z-border bg-z-bg">
                  {renderSourceElement()}
                  <span className="pointer-events-none absolute left-2 top-2 rounded border border-z-border bg-z-bg/90 px-2 py-0.5 font-mono text-[10px] uppercase text-z-text-primary">
                    Original
                  </span>
                </div>
                <div className="relative overflow-hidden rounded border border-z-border bg-z-bg">
                  {activeDepthUrl ? (
                    <>
                      <GradedDepthCanvas
                        depthUrl={activeDepthUrl}
                        adjustments={adjustments}
                      />
                      <span className="pointer-events-none absolute left-2 top-2 rounded border border-z-accent/50 bg-z-bg/90 px-2 py-0.5 font-mono text-[10px] uppercase text-z-accent">
                        Depth · {adjustments.colormap}
                      </span>
                    </>
                  ) : (
                    renderMissingDepthNotice()
                  )}
                </div>
              </div>
            ) : null}

            {viewMode === "split" ? (
              <div
                ref={splitBoxRef}
                className="relative h-full w-full overflow-hidden rounded border border-z-border bg-z-bg"
              >
                {/* Right / Underlying Depth Layer */}
                <div className="absolute inset-0">
                  {activeDepthUrl ? (
                    <GradedDepthCanvas
                      depthUrl={activeDepthUrl}
                      adjustments={adjustments}
                    />
                  ) : (
                    renderMissingDepthNotice()
                  )}
                </div>

                {/* Left / Clipped Original Layer */}
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{ clipPath: `inset(0 ${100 - splitPosition}% 0 0)` }}
                >
                  {renderSourceElement()}
                </div>

                {/* Draggable Split Handle */}
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Before and after split comparison position"
                  aria-valuemin={4}
                  aria-valuemax={96}
                  aria-valuenow={Math.round(splitPosition)}
                  onKeyDown={handleSplitKeyDown}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setIsDraggingSplit(true);
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!isDraggingSplit) return;
                    e.stopPropagation();
                    updateSplitFromClientX(e.clientX);
                  }}
                  onPointerUp={(e) => {
                    e.stopPropagation();
                    setIsDraggingSplit(false);
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  }}
                  style={{ left: `${splitPosition}%` }}
                  className="absolute inset-y-0 z-20 -ml-px w-0.5 cursor-col-resize bg-z-accent"
                >
                  <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-z-accent bg-z-bg text-z-accent shadow-lg">
                    <MoveHorizontal className="h-4 w-4" aria-hidden="true" />
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
