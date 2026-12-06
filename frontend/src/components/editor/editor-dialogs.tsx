"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FileCode2,
  FileUp,
  Info,
  Keyboard,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  ApiClientError,
  cancelProcessingJob,
  estimateProjectExport,
  fetchExportRecord,
  fetchJobStatus,
  fetchUserSettings,
  getExportDownloadUrl,
  getExportMetadataDownloadUrl,
  getProjectArchiveDownloadUrl,
  resolveApiAssetUrl,
  startProjectExportJob,
  subscribeToJobEvents,
} from "@/lib/api/client";
import { DEPTH_PALETTES, renderGradedDepthToCanvas } from "@/lib/depth-luts";
import { useEditorStore } from "@/stores/editor-store";
import { cn } from "@/lib/utils";
import type {
  CreateProjectExportInput,
  DepthColormap,
  DepthConvention,
  ExportLayout,
  ExportRecordRead,
  ImageExportFormat,
  ProcessingJobRead,
  ProjectMediaType,
  SuggestedRetry,
  VideoExportFormat,
  VideoQualityPreset,
  VideoStabilizationMode,
} from "@/types/api";

export const EDITOR_SHORTCUTS = [
  { keys: "Ctrl + O", description: "Import or replace source media" },
  { keys: "Ctrl + S", description: "Flush & save non-destructive settings now" },
  { keys: "Ctrl + Z", description: "Undo last adjustment or trim edit" },
  { keys: "Ctrl + Shift + Z / Ctrl + Y", description: "Redo adjustment or trim edit" },
  { keys: "Ctrl + E", description: "Open Export Deliverable dialog" },
  { keys: "\\", description: "Hold or toggle Original vs Depth comparison" },
  { keys: "Space", description: "Play / pause video playback (pan on canvas drag)" },
  { keys: "← / →", description: "Step backward / forward one video frame" },
  { keys: "F", description: "Fit media to studio viewport" },
  { keys: "Escape", description: "Close open menus, drawers, or dialogs" },
] as const;

function formatBytesHuman(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function slugifyStem(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "zepthify-depth"
  );
}

export function ShortcutsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="KEYBOARD REFERENCE"
      title="Editor Shortcuts"
      description="Shortcuts automatically pause whenever a text field or input has focus."
    >
      <div className="space-y-4">
        <div className="divide-y divide-z-border rounded-md border border-z-border bg-z-bg">
          {EDITOR_SHORTCUTS.map((item) => (
            <div
              key={item.keys}
              className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs"
            >
              <span className="text-z-text-secondary">{item.description}</span>
              <kbd className="rounded border border-z-border bg-z-surface px-2 py-0.5 font-mono text-[11px] text-z-accent">
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase text-z-text-muted">
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
            OPTICAL STUDIO BINDINGS
          </span>
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

type ResolutionPreset = "original" | "1080p" | "720p" | "480p" | "custom";

const IMAGE_FORMAT_OPTIONS: readonly {
  id: ImageExportFormat;
  label: string;
  ext: string;
  badge: string;
  isRaw: boolean;
  description: string;
}[] = [
  {
    id: "png_16bit",
    label: "16-Bit Grayscale PNG",
    ext: ".png",
    badge: "UINT16",
    isRaw: false,
    description: "65,536-level normalized visual depth derived from float32 source.",
  },
  {
    id: "png_gray8",
    label: "8-Bit Grayscale PNG",
    ext: ".png",
    badge: "UINT8 L",
    isRaw: false,
    description: "Lossless 8-bit single-channel visual depth map.",
  },
  {
    id: "png_color",
    label: "Colorized PNG",
    ext: ".png",
    badge: "SRGB LUT",
    isRaw: false,
    description: "8-bit RGB depth map rendered with the selected color palette.",
  },
  {
    id: "jpeg",
    label: "JPEG (Quality Control)",
    ext: ".jpg",
    badge: "JPEG",
    isRaw: false,
    description: "Compact visual depth map with configurable compression quality.",
  },
  {
    id: "npy_float32",
    label: "Raw Float32 NumPy",
    ext: ".npy",
    badge: "RAW F32",
    isRaw: true,
    description: "Untouched float32 relative model prediction (NOT physical meters).",
  },
  {
    id: "tiff_16bit",
    label: "16-Bit Lossless TIFF",
    ext: ".tiff",
    badge: "VFX TIFF",
    isRaw: false,
    description: "16-bit compositing deliverable for Nuke / DaVinci / AE.",
  },
];

const VIDEO_FORMAT_OPTIONS: readonly {
  id: VideoExportFormat;
  label: string;
  ext: string;
  note: string;
}[] = [
  { id: "mp4_h264", label: "MP4 (H.264)", ext: ".mp4", note: "Universal CFR" },
  { id: "webm_vp9", label: "WebM (VP9)", ext: ".webm", note: "Open Web Codec" },
  {
    id: "png_sequence_zip",
    label: "PNG Sequence (.zip)",
    ext: ".zip",
    note: "Lossless Frame Archive",
  },
];

export function ExportDialog({
  open,
  projectId,
  projectName,
  mediaType,
  sourceWidth,
  sourceHeight,
  sourceDuration,
  sourceFps,
  hasAudio = false,
  activeDepthResultId,
  hasDepthResult,
  onClose,
}: {
  open: boolean;
  projectId: string;
  projectName: string;
  mediaType: ProjectMediaType;
  sourceWidth: number | null;
  sourceHeight: number | null;
  sourceDuration?: number | null;
  sourceFps?: number | null;
  hasAudio?: boolean;
  activeDepthResultId: string | null;
  hasDepthResult: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const adjustments = useEditorStore((s) => s.adjustments);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const editorTrimStart = useEditorStore((s) => s.trimStart);
  const editorTrimEnd = useEditorStore((s) => s.trimEnd);

  const prefsQuery = useQuery({
    queryKey: ["settings", "preferences"],
    queryFn: fetchUserSettings,
    enabled: open,
    staleTime: 30_000,
  });

  const [selectedImageFormat, setSelectedImageFormat] =
    useState<ImageExportFormat | null>(null);
  const [selectedVideoFormat, setSelectedVideoFormat] =
    useState<VideoExportFormat | null>(null);
  const [layout, setLayout] = useState<ExportLayout>("depth_only");
  const [paletteOverride, setPaletteOverride] = useState<"editor" | DepthColormap>("editor");
  const [resPreset, setResPreset] = useState<ResolutionPreset>("original");
  const [customWidth, setCustomWidth] = useState<string>("");
  const [customHeight, setCustomHeight] = useState<string>("");
  const [jpegQualityOverride, setJpegQualityOverride] = useState<number | null>(null);
  const [videoQualityOverride, setVideoQualityOverride] =
    useState<VideoQualityPreset | null>(null);
  const [fpsChoice, setFpsChoice] = useState<string>("original");
  const [trimStartOverride, setTrimStartOverride] = useState<string>("");
  const [trimEndOverride, setTrimEndOverride] = useState<string>("");
  const [videoOutputMode, setVideoOutputMode] =
    useState<VideoStabilizationMode | null>(null);
  const [preserveAudioOverride, setPreserveAudioOverride] = useState<boolean | null>(
    null
  );
  const [includeMetaOverride, setIncludeMetaOverride] = useState<boolean | null>(null);
  const [customFilename, setCustomFilename] = useState<string>("");

  const [activeExportJob, setActiveExportJob] = useState<ProcessingJobRead | null>(null);
  const [lastExport, setLastExport] = useState<ExportRecordRead | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [decodedPreview, setDecodedPreview] = useState<{
    depthId: string;
    lum: Uint8Array;
    w: number;
    h: number;
  } | null>(null);
  const sseCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      sseCleanupRef.current?.();
      sseCleanupRef.current = null;
    };
  }, []);

  // Load 8-bit preview luminance asynchronously for live HTML5 2D Canvas preview
  useEffect(() => {
    if (!open || !activeDepthResultId) return;
    if (decodedPreview?.depthId === activeDepthResultId) return;

    let cancelled = false;
    const url = resolveApiAssetUrl(
      `/api/v1/depth-results/${encodeURIComponent(activeDepthResultId)}/preview?variant=base`
    );
    if (!url) return;

    const img = new Image();
    img.crossOrigin = "use-credentials";
    img.onload = () => {
      if (cancelled) return;
      const maxEdge = 320;
      const scale = Math.min(1, maxEdge / Math.max(1, img.naturalWidth, img.naturalHeight));
      const w = Math.max(2, Math.round(img.naturalWidth * scale));
      const h = Math.max(2, Math.round(img.naturalHeight * scale));
      const off = document.createElement("canvas");
      off.width = w;
      off.height = h;
      const ctx = off.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const rgba = ctx.getImageData(0, 0, w, h).data;
      const lum = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) {
        lum[i] = rgba[i * 4];
      }
      setDecodedPreview({ depthId: activeDepthResultId, lum, w, h });
    };
    img.src = url;

    return () => {
      cancelled = true;
    };
  }, [open, activeDepthResultId, decodedPreview?.depthId]);

  const prefs = prefsQuery.data;
  const imageFormat: ImageExportFormat =
    selectedImageFormat ??
    ((prefs?.default_image_export_format as ImageExportFormat | undefined) ?? "png_16bit");
  const videoFormat: VideoExportFormat =
    selectedVideoFormat ??
    ((prefs?.default_video_export_format as VideoExportFormat | undefined) ?? "mp4_h264");
  const jpegQuality = jpegQualityOverride ?? prefs?.default_jpeg_quality ?? 92;
  const videoQuality: VideoQualityPreset =
    videoQualityOverride ?? prefs?.default_video_quality ?? "balanced";
  const preserveAudio = preserveAudioOverride ?? prefs?.default_preserve_audio ?? true;
  const includeMetadataJson =
    includeMetaOverride ?? prefs?.default_include_metadata ?? false;
  const effectiveVideoMode = videoOutputMode ?? aiConfig.stabilization_mode;

  const effectiveColormap: DepthColormap = useMemo(() => {
    if (mediaType === "image") {
      if (imageFormat === "png_gray8" || imageFormat === "png_16bit") {
        return "grayscale";
      }
      if (
        imageFormat === "png_color" &&
        paletteOverride === "editor" &&
        (adjustments.colormap === "grayscale" ||
          adjustments.colormap === "grayscale-inverted")
      ) {
        return "inferno";
      }
    }
    return paletteOverride === "editor" ? adjustments.colormap : paletteOverride;
  }, [mediaType, imageFormat, paletteOverride, adjustments.colormap]);

  const effectiveLayout: ExportLayout =
    mediaType === "image" && imageFormat === "npy_float32" ? "depth_only" : layout;

  // Render live 2D Canvas preview whenever adjustments, format, or palette change
  useEffect(() => {
    if (!open || !decodedPreview || !previewCanvasRef.current) return;
    if (mediaType === "image" && imageFormat === "npy_float32") {
      // Raw float32 preview: render unadjusted linear grayscale to distinguish from graded visual depth
      renderGradedDepthToCanvas(
        previewCanvasRef.current,
        decodedPreview.lum,
        decodedPreview.w,
        decodedPreview.h,
        {
          colormap: "grayscale",
          invert: false,
          near_clip: 0,
          far_clip: 1,
          gamma: 1,
          contrast: 1,
          brightness: 0,
          percentile_norm: false,
          gaussian_smoothing: 0,
          edge_refinement: 0,
        }
      );
      return;
    }
    renderGradedDepthToCanvas(
      previewCanvasRef.current,
      decodedPreview.lum,
      decodedPreview.w,
      decodedPreview.h,
      {
        ...adjustments,
        colormap: effectiveColormap,
      }
    );
  }, [open, decodedPreview, mediaType, imageFormat, adjustments, effectiveColormap]);

  // Compute target_width / target_height from resolution preset
  const computedTargetDims = useMemo(() => {
    const sw = sourceWidth ?? 1280;
    const sh = sourceHeight ?? 720;
    if (resPreset === "original") {
      return { width: null as number | null, height: null as number | null };
    }
    if (resPreset === "custom") {
      const cw = parseInt(customWidth, 10);
      const ch = parseInt(customHeight, 10);
      return {
        width: Number.isFinite(cw) && cw >= 16 ? cw : sw,
        height: Number.isFinite(ch) && ch >= 16 ? ch : sh,
      };
    }
    const maxEdgeMap: Record<Exclude<ResolutionPreset, "original" | "custom">, number> = {
      "1080p": 1920,
      "720p": 1280,
      "480p": 854,
    };
    const cap = maxEdgeMap[resPreset];
    const scale = Math.min(1, cap / Math.max(1, sw, sh));
    const evenW = Math.max(16, Math.round(sw * scale) & ~1);
    const evenH = Math.max(16, Math.round(sh * scale) & ~1);
    return { width: evenW, height: evenH };
  }, [resPreset, customWidth, customHeight, sourceWidth, sourceHeight]);

  const maxClipDur = sourceDuration && sourceDuration > 0 ? sourceDuration : editorTrimEnd || 10;
  const parsedTrimStart =
    trimStartOverride.trim() !== "" ? parseFloat(trimStartOverride) : editorTrimStart;
  const parsedTrimEnd =
    trimEndOverride.trim() !== ""
      ? parseFloat(trimEndOverride)
      : editorTrimEnd > 0
        ? editorTrimEnd
        : maxClipDur;

  const activeExtension = useMemo(() => {
    if (mediaType === "video") {
      return VIDEO_FORMAT_OPTIONS.find((f) => f.id === videoFormat)?.ext ?? ".mp4";
    }
    return IMAGE_FORMAT_OPTIONS.find((f) => f.id === imageFormat)?.ext ?? ".png";
  }, [mediaType, videoFormat, imageFormat]);

  const defaultFilenamePlaceholder = useMemo(() => {
    const stem = slugifyStem(projectName);
    if (mediaType === "video") {
      return `${stem}-depth-${effectiveColormap}`;
    }
    if (imageFormat === "npy_float32") return `${stem}-raw-depth-float32`;
    if (imageFormat === "png_16bit") return `${stem}-depth-16bit`;
    if (imageFormat === "png_gray8") return `${stem}-depth-gray8`;
    return `${stem}-depth-${effectiveColormap}`;
  }, [projectName, mediaType, imageFormat, effectiveColormap]);

  const exportPayload: CreateProjectExportInput = useMemo(
    () => ({
      depth_result_id: activeDepthResultId,
      export_format: mediaType === "video" ? videoFormat : imageFormat,
      layout: effectiveLayout,
      output_mode: effectiveVideoMode,
      temporal_smoothing: aiConfig.temporal_smoothing,
      preserve_audio: preserveAudio,
      jpeg_quality: jpegQuality,
      quality_preset: videoQuality,
      target_width: computedTargetDims.width,
      target_height: computedTargetDims.height,
      target_fps:
        mediaType === "video" && fpsChoice !== "original"
          ? parseFloat(fpsChoice)
          : null,
      trim_start:
        mediaType === "video" && Number.isFinite(parsedTrimStart)
          ? Math.max(0, parsedTrimStart)
          : null,
      trim_end:
        mediaType === "video" && Number.isFinite(parsedTrimEnd) && parsedTrimEnd > 0
          ? parsedTrimEnd
          : null,
      output_filename: customFilename.trim() || null,
      include_metadata_json: includeMetadataJson,
      adjustments: {
        ...adjustments,
        colormap: effectiveColormap,
      },
    }),
    [
      activeDepthResultId,
      mediaType,
      videoFormat,
      imageFormat,
      effectiveLayout,
      effectiveVideoMode,
      aiConfig.temporal_smoothing,
      preserveAudio,
      jpegQuality,
      videoQuality,
      computedTargetDims,
      fpsChoice,
      parsedTrimStart,
      parsedTrimEnd,
      customFilename,
      includeMetadataJson,
      adjustments,
      effectiveColormap,
    ]
  );

  const estimateQuery = useQuery({
    queryKey: ["exports", "estimate", projectId, exportPayload],
    queryFn: () => estimateProjectExport(projectId, exportPayload),
    enabled: open && hasDepthResult,
    staleTime: 4_000,
    retry: false,
  });

  const handleCompletedJob = async (job: ProcessingJobRead) => {
    setActiveExportJob(job);
    if (job.status === "completed" && job.result_export_id) {
      try {
        const record = await fetchExportRecord(job.result_export_id);
        setLastExport(record);
        setExportError(null);
        void queryClient.invalidateQueries({ queryKey: ["exports"] });
        const link = document.createElement("a");
        link.href = getExportDownloadUrl(record.id);
        link.download = record.filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } catch (err) {
        setExportError(
          err instanceof ApiClientError
            ? err.message
            : "Export finished, but record metadata could not be retrieved."
        );
      }
    } else if (job.status === "failed") {
      setExportError(job.error_message ?? "Export rendering failed.");
    } else if (job.status === "cancelled") {
      setExportError(null);
    }
  };

  const startExportMutation = useMutation({
    mutationFn: () => startProjectExportJob(projectId, exportPayload),
    onMutate: () => {
      setExportError(null);
      setLastExport(null);
    },
    onSuccess: (createdJob) => {
      setActiveExportJob(createdJob);
      sseCleanupRef.current?.();

      const pollFallback = async () => {
        for (let i = 0; i < 240; i++) {
          await new Promise((r) => window.setTimeout(r, 300));
          try {
            const polled = await fetchJobStatus(createdJob.id);
            if (
              polled.status === "completed" ||
              polled.status === "failed" ||
              polled.status === "cancelled"
            ) {
              await handleCompletedJob(polled);
              return;
            }
            setActiveExportJob(polled);
          } catch {
            return;
          }
        }
      };

      sseCleanupRef.current = subscribeToJobEvents(
        createdJob.id,
        (updated) => {
          if (
            updated.status === "completed" ||
            updated.status === "failed" ||
            updated.status === "cancelled"
          ) {
            void handleCompletedJob(updated);
          } else {
            setActiveExportJob(updated);
          }
        },
        () => {
          void pollFallback();
        }
      );
    },
    onError: (err) => {
      setExportError(
        err instanceof ApiClientError ? err.message : "Failed to start export job."
      );
    },
  });

  const cancelExportMutation = useMutation({
    mutationFn: (jobId: string) => cancelProcessingJob(jobId),
    onSuccess: (cancelled) => {
      setActiveExportJob(cancelled);
      if (cancelled.status === "cancelled") {
        sseCleanupRef.current?.();
        sseCleanupRef.current = null;
      }
    },
  });

  const isExportRunning =
    activeExportJob?.status === "queued" || activeExportJob?.status === "running";
  const canStartExport =
    hasDepthResult && !startExportMutation.isPending && !isExportRunning;
  const isRawNumpy = mediaType === "image" && imageFormat === "npy_float32";
  const estimate = estimateQuery.data;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      eyebrow="EXPORT DELIVERABLE · ZERO RE-INFERENCE"
      title={`Export "${projectName}"`}
      description="Renders deterministically from cached high-precision depth predictions using the studio LUT & FFmpeg pipeline."
    >
      <div className="space-y-5">
        {/* Top Row: Live Preview + Output Estimate */}
        <div className="grid gap-4 md:grid-cols-12">
          {/* Live 2D Canvas Preview */}
          <div className="flex flex-col justify-between rounded-md border border-z-border bg-z-bg p-3 md:col-span-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
                {isRawNumpy ? "Raw Array Preview" : "Live Graded Preview"}
              </span>
              <Badge variant={isRawNumpy ? "outline" : "accent"} className="text-[9px]">
                {isRawNumpy ? "RAW FLOAT32" : effectiveColormap.toUpperCase()}
              </Badge>
            </div>
            <div className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded border border-z-border bg-z-surface">
              {activeDepthResultId && decodedPreview ? (
                <canvas
                  ref={previewCanvasRef}
                  aria-label="Live export depth preview"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <span className="px-3 text-center font-mono text-[10px] uppercase text-z-text-muted">
                  {hasDepthResult ? "Loading Preview..." : "No Cached Depth Map"}
                </span>
              )}
            </div>
            <p className="mt-2 font-mono text-[10px] leading-snug text-z-text-muted">
              {isRawNumpy
                ? "Exports uncalibrated relative model depth values (not meters)."
                : "Normalized relative visual depth map (near-white / LUT graded, not meters)."}
            </p>
          </div>

          {/* Format Selection */}
          <div className="space-y-3 md:col-span-7">
            <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
              {mediaType === "video"
                ? "Video Container & Codec"
                : "Image / Scientific Depth Format"}
            </span>
            {mediaType === "video" ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {VIDEO_FORMAT_OPTIONS.map((fmt) => {
                  const active = videoFormat === fmt.id;
                  return (
                    <button
                      key={fmt.id}
                      type="button"
                      disabled={isExportRunning}
                      aria-pressed={active}
                      onClick={() => setSelectedVideoFormat(fmt.id)}
                      className={cn(
                        "rounded border p-2.5 text-left transition-colors cursor-pointer disabled:opacity-50",
                        active
                          ? "border-z-accent bg-z-elevated"
                          : "border-z-border bg-z-bg hover:border-z-border-strong"
                      )}
                    >
                      <div className="font-mono text-xs font-medium text-z-text-primary">
                        {fmt.label}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-z-text-muted">
                        {fmt.note}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {IMAGE_FORMAT_OPTIONS.map((fmt) => {
                  const active = imageFormat === fmt.id;
                  return (
                    <button
                      key={fmt.id}
                      type="button"
                      disabled={isExportRunning}
                      aria-pressed={active}
                      onClick={() => setSelectedImageFormat(fmt.id)}
                      className={cn(
                        "rounded border p-2.5 text-left transition-colors cursor-pointer disabled:opacity-50",
                        active
                          ? "border-z-accent bg-z-elevated"
                          : "border-z-border bg-z-bg hover:border-z-border-strong"
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-xs font-medium text-z-text-primary">
                          {fmt.label}
                        </span>
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 font-mono text-[9px]",
                            fmt.isRaw
                              ? "bg-amber-400/15 text-amber-300"
                              : "bg-z-surface text-z-text-muted"
                          )}
                        >
                          {fmt.badge}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-z-text-muted">
                        {fmt.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            {isRawNumpy ? (
              <div className="flex items-start gap-2 rounded border border-amber-400/35 bg-amber-400/10 p-2.5 text-[11px] leading-snug text-amber-200">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                <span>
                  <strong>Raw Model Prediction (.npy):</strong> Exports 32-bit floating-point relative depth values directly from the cached prediction without visual clipping or LUTs. Values are uncalibrated relative depth, never physical meters.
                </span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Configuration Grid: Resolution, Palette, Layout, Quality, FPS, Trim */}
        <div className="grid gap-3 rounded-md border border-z-border bg-z-bg p-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {/* Output Resolution */}
          <div className="space-y-1.5">
            <label
              htmlFor="export-res-preset"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Output Resolution
            </label>
            <select
              id="export-res-preset"
              disabled={isExportRunning}
              value={resPreset}
              onChange={(e) => {
                const next = e.target.value as ResolutionPreset;
                setResPreset(next);
                if (next === "custom" && !customWidth && !customHeight) {
                  setCustomWidth(String(sourceWidth ?? 1280));
                  setCustomHeight(String(sourceHeight ?? 720));
                }
              }}
              className="h-8 w-full rounded border border-z-border bg-z-surface px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
            >
              <option value="original">
                Original ({sourceWidth && sourceHeight ? `${sourceWidth}×${sourceHeight}` : "Auto"})
              </option>
              <option value="1080p">1080p (Max 1920px)</option>
              <option value="720p">720p (Max 1280px)</option>
              <option value="480p">480p (Max 854px)</option>
              <option value="custom">Custom Width × Height</option>
            </select>
            {resPreset === "custom" ? (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <input
                  type="number"
                  min={16}
                  max={mediaType === "video" ? 4096 : 12000}
                  value={customWidth}
                  onChange={(e) => setCustomWidth(e.target.value)}
                  placeholder="Width"
                  aria-label="Custom output width"
                  className="h-7 rounded border border-z-border bg-z-surface px-2 font-mono text-xs text-z-text-primary tabular-nums focus:border-z-accent focus:outline-none"
                />
                <input
                  type="number"
                  min={16}
                  max={mediaType === "video" ? 4096 : 12000}
                  value={customHeight}
                  onChange={(e) => setCustomHeight(e.target.value)}
                  placeholder="Height"
                  aria-label="Custom output height"
                  className="h-7 rounded border border-z-border bg-z-surface px-2 font-mono text-xs text-z-text-primary tabular-nums focus:border-z-accent focus:outline-none"
                />
              </div>
            ) : null}
          </div>

          {/* Palette Selection */}
          <div className="space-y-1.5">
            <label
              htmlFor="export-palette"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Color Palette
            </label>
            <select
              id="export-palette"
              disabled={
                isExportRunning ||
                isRawNumpy ||
                (mediaType === "image" &&
                  (imageFormat === "png_gray8" || imageFormat === "png_16bit"))
              }
              value={paletteOverride}
              onChange={(e) =>
                setPaletteOverride(e.target.value as "editor" | DepthColormap)
              }
              className="h-8 w-full rounded border border-z-border bg-z-surface px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none disabled:opacity-50 cursor-pointer"
            >
              <option value="editor">
                Editor Active ({adjustments.colormap})
              </option>
              {DEPTH_PALETTES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          {/* Layout Selection */}
          <div className="space-y-1.5">
            <label
              htmlFor="export-layout"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Composition Layout
            </label>
            <select
              id="export-layout"
              disabled={isExportRunning || isRawNumpy}
              value={effectiveLayout}
              onChange={(e) => setLayout(e.target.value as ExportLayout)}
              className="h-8 w-full rounded border border-z-border bg-z-surface px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none disabled:opacity-50 cursor-pointer"
            >
              <option value="depth_only">Depth Map Only (1:1)</option>
              <option value="side_by_side">Side-by-Side (RGB + Depth)</option>
            </select>
          </div>

          {/* Quality Controls */}
          {mediaType === "image" && imageFormat === "jpeg" ? (
            <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase text-z-text-muted">
                <label htmlFor="export-jpeg-quality">JPEG Quality</label>
                <span className="text-z-accent tabular-nums">{jpegQuality}%</span>
              </div>
              <input
                id="export-jpeg-quality"
                type="range"
                min={10}
                max={100}
                step={1}
                disabled={isExportRunning}
                value={jpegQuality}
                onChange={(e) => setJpegQualityOverride(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-z-elevated accent-[#B5F36D]"
              />
            </div>
          ) : null}

          {mediaType === "video" ? (
            <>
              {/* Video FPS */}
              <div className="space-y-1.5">
                <label
                  htmlFor="export-video-fps"
                  className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                >
                  Output Frame Rate
                </label>
                <select
                  id="export-video-fps"
                  disabled={isExportRunning}
                  value={fpsChoice}
                  onChange={(e) => setFpsChoice(e.target.value)}
                  className="h-8 w-full rounded border border-z-border bg-z-surface px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                >
                  <option value="original">
                    Cached FPS ({sourceFps ? `${sourceFps.toFixed(1)} fps` : "Original"})
                  </option>
                  <option value="30">30 FPS</option>
                  <option value="24">24 FPS</option>
                  <option value="15">15 FPS</option>
                  <option value="12">12 FPS</option>
                </select>
              </div>

              {/* Video Quality Preset */}
              <div className="space-y-1.5">
                <label
                  htmlFor="export-video-quality"
                  className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                >
                  Encoding Quality
                </label>
                <select
                  id="export-video-quality"
                  disabled={isExportRunning || videoFormat === "png_sequence_zip"}
                  value={videoQuality}
                  onChange={(e) =>
                    setVideoQualityOverride(e.target.value as VideoQualityPreset)
                  }
                  className="h-8 w-full rounded border border-z-border bg-z-surface px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none disabled:opacity-50 cursor-pointer"
                >
                  <option value="high">High (Master Low-CRF)</option>
                  <option value="balanced">Balanced (Studio Default)</option>
                  <option value="compact">Compact (Smaller File)</option>
                </select>
              </div>

              {/* Temporal Mode */}
              <div className="space-y-1.5">
                <label
                  htmlFor="export-temporal-mode"
                  className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                >
                  Temporal Mode
                </label>
                <select
                  id="export-temporal-mode"
                  disabled={isExportRunning}
                  value={effectiveVideoMode}
                  onChange={(e) =>
                    setVideoOutputMode(e.target.value as VideoStabilizationMode)
                  }
                  className="h-8 w-full rounded border border-z-border bg-z-surface px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                >
                  <option value="stabilized">Stabilized (Scale-Shift + EMA)</option>
                  <option value="raw">Raw (Per-Frame Unstabilized)</option>
                </select>
              </div>

              {/* Video Trim Range */}
              <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
                  <span>Trim Sub-Range (Seconds within Cached Clip)</span>
                  <span className="tabular-nums">
                    Max {maxClipDur.toFixed(2)}s
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex items-center gap-2 rounded border border-z-border bg-z-surface px-2.5 py-1">
                    <span className="font-mono text-[10px] text-z-text-muted">IN</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      max={Math.max(0, maxClipDur - 0.1)}
                      disabled={isExportRunning}
                      value={
                        trimStartOverride !== ""
                          ? trimStartOverride
                          : editorTrimStart.toFixed(2)
                      }
                      onChange={(e) => setTrimStartOverride(e.target.value)}
                      aria-label="Export trim start seconds"
                      className="w-full bg-transparent font-mono text-xs text-z-text-primary tabular-nums focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2 rounded border border-z-border bg-z-surface px-2.5 py-1">
                    <span className="font-mono text-[10px] text-z-text-muted">OUT</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0.1}
                      max={maxClipDur}
                      disabled={isExportRunning}
                      value={
                        trimEndOverride !== ""
                          ? trimEndOverride
                          : (editorTrimEnd > 0 ? editorTrimEnd : maxClipDur).toFixed(2)
                      }
                      onChange={(e) => setTrimEndOverride(e.target.value)}
                      aria-label="Export trim end seconds"
                      className="w-full bg-transparent font-mono text-xs text-z-text-primary tabular-nums focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Filename + Companion Metadata & Audio Toggles */}
        <div className="grid gap-3 rounded-md border border-z-border bg-z-bg p-3.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="export-filename"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Output Filename
            </label>
            <div className="flex items-center overflow-hidden rounded border border-z-border bg-z-surface focus-within:border-z-accent">
              <input
                id="export-filename"
                type="text"
                disabled={isExportRunning}
                value={customFilename}
                onChange={(e) => setCustomFilename(e.target.value)}
                placeholder={defaultFilenamePlaceholder}
                maxLength={140}
                className="h-8 flex-1 bg-transparent px-2.5 font-mono text-xs text-z-text-primary placeholder:text-z-text-muted focus:outline-none"
              />
              <span className="border-l border-z-border bg-z-elevated px-2.5 py-1.5 font-mono text-[11px] text-z-accent">
                {activeExtension}
              </span>
            </div>
          </div>

          <div className="flex flex-col justify-center gap-2 pt-1">
            <label className="flex items-center justify-between gap-2 text-xs text-z-text-secondary cursor-pointer">
              <span>Include companion metadata JSON</span>
              <input
                type="checkbox"
                disabled={isExportRunning}
                checked={includeMetadataJson}
                onChange={(e) => setIncludeMetaOverride(e.target.checked)}
                className="h-4 w-4 accent-[#B5F36D]"
              />
            </label>

            {mediaType === "video" && hasAudio && videoFormat !== "png_sequence_zip" ? (
              <label className="flex items-center justify-between gap-2 text-xs text-z-text-secondary cursor-pointer">
                <span>Preserve original audio stream</span>
                <input
                  type="checkbox"
                  disabled={isExportRunning}
                  checked={preserveAudio}
                  onChange={(e) => setPreserveAudioOverride(e.target.checked)}
                  className="h-4 w-4 accent-[#B5F36D]"
                />
              </label>
            ) : null}
          </div>
        </div>

        {/* Reliable Estimated Export Readout */}
        {estimate ? (
          <div className="grid grid-cols-2 gap-2.5 font-mono text-xs sm:grid-cols-4">
            <div className="rounded border border-z-border bg-z-bg p-2.5">
              <div className="text-[9px] uppercase text-z-text-muted">Dimensions</div>
              <div className="mt-0.5 text-z-text-primary tabular-nums">
                {estimate.width} × {estimate.height}px
              </div>
            </div>
            <div className="rounded border border-z-border bg-z-bg p-2.5">
              <div className="text-[9px] uppercase text-z-text-muted">
                {mediaType === "video" ? "Frames & FPS" : "Data Type"}
              </div>
              <div className="mt-0.5 text-z-text-primary tabular-nums">
                {mediaType === "video"
                  ? `${estimate.frame_count}f @ ${(estimate.fps ?? 24).toFixed(1)}fps`
                  : imageFormat === "npy_float32"
                    ? "float32 (32-bit)"
                    : imageFormat === "png_16bit" || imageFormat === "tiff_16bit"
                      ? "uint16 (16-bit)"
                      : "uint8 (8-bit)"}
              </div>
            </div>
            <div className="rounded border border-z-border bg-z-bg p-2.5">
              <div className="text-[9px] uppercase text-z-text-muted">Est. File Size</div>
              <div className="mt-0.5 text-z-text-primary tabular-nums">
                ~{formatBytesHuman(estimate.estimated_min_bytes)}–
                {formatBytesHuman(estimate.estimated_max_bytes)}
              </div>
            </div>
            <div className="rounded border border-z-border bg-z-bg p-2.5">
              <div className="text-[9px] uppercase text-z-text-muted">Calibration</div>
              <div className="mt-0.5 truncate text-z-accent">Relative (Non-Metric)</div>
            </div>
          </div>
        ) : null}

        {/* Active Export Progress + Cancellation */}
        {isExportRunning && activeExportJob ? (
          <div className="space-y-2 rounded-md border border-z-accent/40 bg-z-bg p-3.5">
            <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
              <span className="inline-flex items-center gap-2 text-z-text-primary">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-z-accent" aria-hidden="true" />
                {mediaType === "video"
                  ? `Encoding Frame ${activeExportJob.processed_frames ?? 0} / ${activeExportJob.total_frames ?? 1}`
                  : "Rendering High-Precision Deliverable..."}
              </span>
              <div className="flex items-center gap-2">
                <span className="text-z-accent">
                  {Math.round(activeExportJob.progress_pct)}%
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={cancelExportMutation.isPending}
                  onClick={() => cancelExportMutation.mutate(activeExportJob.id)}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Cancel
                </Button>
              </div>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-z-elevated">
              <div
                style={{
                  width: `${Math.max(4, Math.min(100, activeExportJob.progress_pct))}%`,
                }}
                className="h-full rounded-full bg-z-accent transition-all duration-150"
              />
            </div>
          </div>
        ) : null}

        {activeExportJob?.status === "cancelled" && !isExportRunning ? (
          <div className="rounded border border-z-border bg-z-bg px-3 py-2 font-mono text-xs text-z-text-secondary">
            Export cancelled cleanly. Partial output files were removed.
          </div>
        ) : null}

        {!hasDepthResult ? (
          <p className="rounded border border-dashed border-z-border bg-z-bg p-3 text-xs text-z-text-secondary">
            Generate a Depth Anything 3 prediction or import an existing depth map before exporting.
          </p>
        ) : null}

        {exportError ? (
          <div
            role="alert"
            className="rounded border border-z-error/40 bg-z-error/10 p-3 text-xs text-z-error"
          >
            {exportError}
          </div>
        ) : null}

        {lastExport ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-z-accent/40 bg-z-accent/10 px-3.5 py-3 text-xs text-z-text-primary">
            <div className="min-w-0 space-y-0.5">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-z-accent" aria-hidden="true" />
                <span className="truncate">{lastExport.filename}</span>
              </div>
              <p className="font-mono text-[10px] text-z-text-secondary tabular-nums">
                {formatBytesHuman(lastExport.file_size_bytes)}
                {lastExport.width && lastExport.height
                  ? ` · ${lastExport.width}×${lastExport.height}px`
                  : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {includeMetadataJson || lastExport.has_metadata ? (
                <a
                  href={getExportMetadataDownloadUrl(lastExport.id)}
                  download={`${lastExport.filename}.metadata.json`}
                  className="inline-flex items-center gap-1 rounded border border-z-border bg-z-surface px-2.5 py-1 font-mono text-[10px] uppercase text-z-text-primary hover:border-z-accent hover:text-z-accent"
                >
                  <FileCode2 className="h-3 w-3" aria-hidden="true" />
                  Metadata JSON
                </a>
              ) : null}
              <a
                href={getExportDownloadUrl(lastExport.id)}
                download={lastExport.filename}
                className="inline-flex items-center gap-1 rounded bg-z-accent px-2.5 py-1 font-mono text-[10px] font-semibold uppercase text-z-accent-ink"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                Download
              </a>
            </div>
          </div>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-z-border pt-4">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!canStartExport}
            onClick={() => startExportMutation.mutate()}
          >
            {startExportMutation.isPending || isExportRunning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {mediaType === "video" ? "Exporting Video..." : "Exporting..."}
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export
              </>
            )}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function ImportDepthDialog({
  open,
  isImporting,
  errorMessage,
  onImport,
  onClose,
}: {
  open: boolean;
  isImporting: boolean;
  errorMessage: string | null;
  onImport: (file: File, convention: DepthConvention) => void;
  onClose: () => void;
}) {
  const [convention, setConvention] = useState<DepthConvention>("near_white");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setSelectedFile(f);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="EXTERNAL DEPTH INGESTION"
      title="Import Compatible Depth Map"
      description="Validates dimensions, aspect ratio compatibility, numeric finiteness, data type, and depth polarity before caching."
    >
      <div className="space-y-4">
        <input
          ref={inputRef}
          type="file"
          accept=".png,.tif,.tiff,.jpg,.jpeg,.webp,.npy,image/png,image/tiff,image/jpeg,image/webp"
          onChange={handleFileChange}
          className="hidden"
          aria-hidden="true"
        />

        <div className="space-y-2">
          <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
            1. Select Depth Map File (8/16-Bit PNG, TIFF, JPEG, WebP, or Float32 .npy)
          </span>
          <div className="flex items-center justify-between gap-3 rounded-md border border-dashed border-z-border bg-z-bg p-3.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-z-text-primary">
                {selectedFile ? selectedFile.name : "No depth file selected"}
              </p>
              <p className="font-mono text-[10px] text-z-text-muted">
                {selectedFile
                  ? formatBytesHuman(selectedFile.size)
                  : "Supports uint8, uint16, float16, float32, float64"}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => inputRef.current?.click()}
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
              Browse
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
            2. Source Depth Convention
          </span>
          <div className="space-y-1.5">
            {(
              [
                {
                  id: "near_white",
                  title: "Near = Bright / Higher Values (Standard Proximity)",
                  desc: "Foreground objects have brighter pixels or higher numeric values.",
                },
                {
                  id: "far_white",
                  title: "Far = Bright / Higher Values (Z-Pass / Mist)",
                  desc: "Background / distant surfaces are brighter; inverted to studio convention.",
                },
                {
                  id: "raw_distance_z",
                  title: "Raw Positive Depth Z > 0 (DA3 / Relative Z .npy)",
                  desc: "Strictly positive uncalibrated Z values converted via inverse proximity (1/Z).",
                },
              ] as const
            ).map((opt) => {
              const active = convention === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setConvention(opt.id)}
                  className={cn(
                    "w-full rounded border p-2.5 text-left transition-colors cursor-pointer",
                    active
                      ? "border-z-accent bg-z-elevated"
                      : "border-z-border bg-z-bg hover:border-z-border-strong"
                  )}
                >
                  <div className="font-mono text-xs font-medium text-z-text-primary">
                    {opt.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-z-text-secondary">
                    {opt.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="rounded border border-z-error/40 bg-z-error/10 p-3 text-xs text-z-error"
          >
            {errorMessage}
          </div>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-z-border pt-4">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!selectedFile || isImporting}
            onClick={() => {
              if (selectedFile) {
                onImport(selectedFile, convention);
              }
            }}
          >
            {isImporting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Validating...
              </>
            ) : (
              <>
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                Validate &amp; Import
              </>
            )}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function ProjectArchiveDialog({
  open,
  projectId,
  projectName,
  hasDepthResult,
  onClose,
}: {
  open: boolean;
  projectId: string;
  projectName: string;
  hasDepthResult: boolean;
  onClose: () => void;
}) {
  const [includeDepthCache, setIncludeDepthCache] = useState(true);
  const [includePreviews, setIncludePreviews] = useState(true);

  const archiveUrl = getProjectArchiveDownloadUrl(projectId, {
    includeDepthCache,
    includePreviews,
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="PORTABLE PROJECT ARCHIVE · SCHEMA V1.0"
      title={`Archive "${projectName}"`}
      description="Packages project metadata, source media, adjustment settings, model metadata, and optional cached depth tensors into a portable .zepth.zip archive."
    >
      <div className="space-y-4">
        <div className="space-y-2.5 rounded-md border border-z-border bg-z-bg p-3.5">
          <label className="flex items-start justify-between gap-3 text-xs text-z-text-primary cursor-pointer">
            <div>
              <div className="font-medium">Include cached depth results</div>
              <p className="mt-0.5 text-[11px] text-z-text-secondary">
                {hasDepthResult
                  ? "Allows reopening this archive on any Zepthify instance without rerunning Depth Anything 3 inference."
                  : "No cached depth outputs exist in this project yet."}
              </p>
            </div>
            <input
              type="checkbox"
              checked={includeDepthCache}
              disabled={!hasDepthResult}
              onChange={(e) => setIncludeDepthCache(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#B5F36D]"
            />
          </label>

          <label className="flex items-start justify-between gap-3 border-t border-z-border pt-2.5 text-xs text-z-text-primary cursor-pointer">
            <div>
              <div className="font-medium">Include preview &amp; filmstrip thumbnails</div>
              <p className="mt-0.5 text-[11px] text-z-text-secondary">
                Bundles fast JPEG/PNG thumbnails for instant gallery and timeline display.
              </p>
            </div>
            <input
              type="checkbox"
              checked={includePreviews}
              onChange={(e) => setIncludePreviews(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#B5F36D]"
            />
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-z-border pt-4">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" asChild>
            <a
              href={archiveUrl}
              download={`${slugifyStem(projectName)}.zepth.zip`}
              onClick={() => {
                window.setTimeout(onClose, 250);
              }}
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              Download .zepth.zip
            </a>
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function InferenceRetryDialog({
  open,
  errorCode,
  errorMessage,
  suggestedRetry,
  isRetrying,
  onConfirmRetry,
  onClose,
}: {
  open: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  suggestedRetry: SuggestedRetry | null;
  isRetrying: boolean;
  onConfirmRetry: (retry: SuggestedRetry) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="EXPLICIT HARDWARE CONSENT REQUIRED"
      title={
        errorCode === "CUDA_UNAVAILABLE"
          ? "CUDA Accelerator Unavailable"
          : "GPU Memory Limit Reached (6 GB Budget)"
      }
      description="Zepthify never downgrades your model, resolution, or device silently. Review and confirm below if you want to retry with adjusted settings."
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-md border border-z-error/40 bg-z-error/10 p-3.5 text-xs text-z-text-primary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-z-error" aria-hidden="true" />
          <div className="space-y-1">
            <div className="font-mono text-[11px] uppercase text-z-error">
              {errorCode ?? "INFERENCE_ERROR"}
            </div>
            <p className="leading-relaxed text-z-text-secondary">
              {errorMessage ?? "Inference could not complete with the current hardware budget."}
            </p>
          </div>
        </div>

        {suggestedRetry ? (
          <div className="space-y-2 rounded-md border border-z-border bg-z-bg p-3.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-z-accent">
                Proposed Retry Configuration
              </span>
              <Badge variant="outline">REQUIRES CONSENT</Badge>
            </div>
            <p className="text-xs text-z-text-primary">{suggestedRetry.description}</p>
            <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-[11px] text-z-text-secondary tabular-nums">
              <div className="rounded border border-z-border bg-z-surface px-2.5 py-1.5">
                <div className="text-[9px] uppercase text-z-text-muted">Model</div>
                <div className="truncate text-z-text-primary">
                  {suggestedRetry.model_id.replace("depth-anything/", "")}
                </div>
              </div>
              <div className="rounded border border-z-border bg-z-surface px-2.5 py-1.5">
                <div className="text-[9px] uppercase text-z-text-muted">Resolution</div>
                <div className="text-z-text-primary">{suggestedRetry.process_res}px</div>
              </div>
              <div className="rounded border border-z-border bg-z-surface px-2.5 py-1.5">
                <div className="text-[9px] uppercase text-z-text-muted">Device</div>
                <div className="uppercase text-z-text-primary">{suggestedRetry.device}</div>
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-z-border pt-4">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Keep Current Settings
          </Button>
          {suggestedRetry ? (
            <Button
              variant="primary"
              size="sm"
              disabled={isRetrying}
              onClick={() => onConfirmRetry(suggestedRetry)}
            >
              {isRetrying ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Retrying...
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Apply &amp; Retry Inference
                </>
              )}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
