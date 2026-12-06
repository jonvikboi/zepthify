"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Keyboard,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  ApiClientError,
  createProjectExport,
  getExportDownloadUrl,
} from "@/lib/api/client";
import { useEditorStore } from "@/stores/editor-store";
import { cn } from "@/lib/utils";
import type {
  ExportLayout,
  ExportRecordRead,
  ImageExportFormat,
  ProjectMediaType,
  SuggestedRetry,
  VideoExportFormat,
  VideoStabilizationMode,
} from "@/types/api";

const SHORTCUTS = [
  { keys: "Ctrl + O", description: "Import source media" },
  { keys: "Ctrl + S", description: "Save non-destructive settings now" },
  { keys: "Ctrl + Z", description: "Undo last adjustment" },
  { keys: "Ctrl + Shift + Z", description: "Redo adjustment" },
  { keys: "Ctrl + E", description: "Open Export dialog" },
  { keys: "Space", description: "Play / pause video playback" },
  { keys: "← / →", description: "Step backward / forward one frame" },
  { keys: "F", description: "Fit media to viewport" },
  { keys: "Escape", description: "Close open menus, drawers, or dialogs" },
] as const;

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
          {SHORTCUTS.map((item) => (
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

export function ExportDialog({
  open,
  projectId,
  projectName,
  mediaType,
  sourceWidth,
  sourceHeight,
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
  hasAudio?: boolean;
  activeDepthResultId: string | null;
  hasDepthResult: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const adjustments = useEditorStore((s) => s.adjustments);
  const aiConfig = useEditorStore((s) => s.aiConfig);

  const [imageFormat, setImageFormat] = useState<ImageExportFormat>("png_16bit");
  const [videoFormat, setVideoFormat] = useState<VideoExportFormat>("mp4_h264");
  const [layout, setLayout] = useState<ExportLayout>("depth_only");
  const [videoOutputMode, setVideoOutputMode] = useState<VideoStabilizationMode | null>(
    null
  );
  const [preserveAudio, setPreserveAudio] = useState(true);
  const [lastExport, setLastExport] = useState<ExportRecordRead | null>(null);

  const effectiveVideoMode = videoOutputMode ?? aiConfig.stabilization_mode;

  const exportMutation = useMutation({
    mutationFn: () =>
      createProjectExport(projectId, {
        depth_result_id: activeDepthResultId,
        export_format: mediaType === "video" ? videoFormat : imageFormat,
        layout,
        output_mode: effectiveVideoMode,
        temporal_smoothing: aiConfig.temporal_smoothing,
        preserve_audio: preserveAudio,
        adjustments,
      }),
    onSuccess: (record) => {
      setLastExport(record);
      void queryClient.invalidateQueries({ queryKey: ["exports"] });
      const link = document.createElement("a");
      link.href = getExportDownloadUrl(record.id);
      link.download = record.filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    },
  });

  const outWidth =
    sourceWidth && layout === "side_by_side" ? sourceWidth * 2 : sourceWidth;
  const outHeight = sourceHeight;

  const canRenderExport = hasDepthResult && !exportMutation.isPending;

  const errorMessage =
    exportMutation.error instanceof ApiClientError
      ? exportMutation.error.message
      : exportMutation.error
        ? "Export rendering failed."
        : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="EXPORT DELIVERABLE"
      title={`Export "${projectName}"`}
      description="Renders deterministically from cached depth predictions using the shared grading pipeline without rerunning DA3."
    >
      <div className="space-y-4">
        {/* Format Selection */}
        <div className="space-y-1.5">
          <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
            {mediaType === "video" ? "Video Container & Codec" : "File Format & Bit Depth"}
          </span>
          {mediaType === "video" ? (
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "mp4_h264", label: "MP4 (H.264)", note: "Universal CFR" },
                  { id: "webm_vp9", label: "WebM (VP9)", note: "Web Studio" },
                  {
                    id: "png_sequence_zip",
                    label: "PNG ZIP",
                    note: "Lossless Frames",
                  },
                ] as const
              ).map((fmt) => {
                const active = videoFormat === fmt.id;
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setVideoFormat(fmt.id)}
                    className={cn(
                      "rounded border p-2.5 text-left transition-colors cursor-pointer",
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
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "png_16bit", label: "16-Bit PNG", note: "Lossless uint16" },
                  { id: "png_8bit", label: "8-Bit PNG", note: "sRGB / Color LUT" },
                  { id: "tiff_16bit", label: "16-Bit TIFF", note: "VFX Compositing" },
                ] as const
              ).map((fmt) => {
                const active = imageFormat === fmt.id;
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setImageFormat(fmt.id)}
                    className={cn(
                      "rounded border p-2.5 text-left transition-colors cursor-pointer",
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
          )}
        </div>

        {/* Layout Selection */}
        <div className="space-y-1.5">
          <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
            Composition Layout
          </span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                {
                  id: "depth_only",
                  label: "Depth Map Only",
                  note: "1:1 aspect ratio match",
                },
                {
                  id: "side_by_side",
                  label: "Side-by-Side",
                  note: "Source RGB + Graded Depth",
                },
              ] as const
            ).map((item) => {
              const active = layout === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setLayout(item.id)}
                  className={cn(
                    "rounded border p-2.5 text-left transition-colors cursor-pointer",
                    active
                      ? "border-z-accent bg-z-elevated"
                      : "border-z-border bg-z-bg hover:border-z-border-strong"
                  )}
                >
                  <div className="font-mono text-xs font-medium text-z-text-primary">
                    {item.label}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-z-text-muted">
                    {item.note}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Video-Specific Temporal Mode & Audio Passthrough */}
        {mediaType === "video" ? (
          <div className="space-y-2.5 rounded border border-z-border bg-z-bg p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
                Temporal Consistency Output
              </span>
              <div className="inline-flex rounded border border-z-border bg-z-surface p-0.5 font-mono text-[10px]">
                <button
                  type="button"
                  onClick={() => setVideoOutputMode("stabilized")}
                  className={cn(
                    "rounded px-2 py-0.5 uppercase cursor-pointer",
                    effectiveVideoMode === "stabilized"
                      ? "bg-z-elevated text-z-accent"
                      : "text-z-text-secondary"
                  )}
                >
                  Stabilized
                </button>
                <button
                  type="button"
                  onClick={() => setVideoOutputMode("raw")}
                  className={cn(
                    "rounded px-2 py-0.5 uppercase cursor-pointer",
                    effectiveVideoMode === "raw"
                      ? "bg-z-elevated text-z-accent"
                      : "text-z-text-secondary"
                  )}
                >
                  Raw
                </button>
              </div>
            </div>

            {hasAudio && videoFormat !== "png_sequence_zip" ? (
              <label className="flex items-center justify-between gap-2 border-t border-z-border pt-2 text-xs text-z-text-secondary cursor-pointer">
                <span>Preserve original audio stream</span>
                <input
                  type="checkbox"
                  checked={preserveAudio}
                  onChange={(e) => setPreserveAudio(e.target.checked)}
                  className="h-4 w-4 accent-[#B5F36D]"
                />
              </label>
            ) : null}
          </div>
        ) : null}

        {/* Output Summary */}
        <div className="grid grid-cols-2 gap-2.5 font-mono text-xs">
          <div className="rounded border border-z-border bg-z-bg p-3">
            <div className="text-[10px] uppercase text-z-text-muted">
              Output Dimensions
            </div>
            <div className="mt-1 text-z-text-primary tabular-nums">
              {outWidth && outHeight ? `${outWidth} × ${outHeight}px` : "Original Resolution"}
            </div>
          </div>
          <div className="rounded border border-z-border bg-z-bg p-3">
            <div className="text-[10px] uppercase text-z-text-muted">
              Active Palette
            </div>
            <div className="mt-1 uppercase text-z-accent">
              {adjustments.colormap} {adjustments.invert ? "(Inverted)" : ""}
            </div>
          </div>
        </div>

        {!hasDepthResult ? (
          <p className="rounded border border-dashed border-z-border bg-z-bg p-3 text-xs text-z-text-secondary">
            Generate a Depth Anything 3 prediction first to enable export rendering.
          </p>
        ) : null}

        {errorMessage ? (
          <div
            role="alert"
            className="rounded border border-z-error/40 bg-z-error/10 p-3 text-xs text-z-error"
          >
            {errorMessage}
          </div>
        ) : null}

        {lastExport ? (
          <div className="flex items-center justify-between gap-2 rounded border border-z-accent/40 bg-z-accent/10 px-3 py-2.5 text-xs text-z-text-primary">
            <span className="inline-flex items-center gap-2 truncate font-mono text-[11px]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-z-accent" aria-hidden="true" />
              <span className="truncate">{lastExport.filename}</span>
            </span>
            <a
              href={getExportDownloadUrl(lastExport.id)}
              download={lastExport.filename}
              className="shrink-0 font-mono text-[11px] uppercase text-z-accent underline"
            >
              Download Again
            </a>
          </div>
        ) : null}

        <div className="flex justify-end gap-2 border-t border-z-border pt-4">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!canRenderExport}
            onClick={() => exportMutation.mutate()}
          >
            {exportMutation.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {mediaType === "video" ? "Muxing Video..." : "Rendering Full-Res..."}
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Render &amp; Download
              </>
            )}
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
