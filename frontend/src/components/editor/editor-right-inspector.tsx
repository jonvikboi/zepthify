"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Film,
  Loader2,
  Palette,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  fetchBackendHealth,
  fetchUserSettings,
  updateUserSettings,
} from "@/lib/api/client";
import { DEPTH_PALETTES, getPaletteCssGradient } from "@/lib/depth-luts";
import {
  DEFAULT_ADJUSTMENTS,
  STUDIO_BUILTIN_PRESETS,
  useEditorStore,
} from "@/stores/editor-store";
import { cn } from "@/lib/utils";
import type {
  DepthAdjustments,
  MediaAssetRead,
  ProcessingJobRead,
  ProjectMediaType,
  VideoFpsMode,
} from "@/types/api";

const DA3_MODELS = [
  {
    id: "depth-anything/DA3-SMALL",
    tier: "Fast",
    name: "DA3-Small",
    imageSpec: "ViT-S · 80M · DualDPT",
    videoSpec: "ViT-S · 80M · Video Default",
    maxImageRes: 1008,
    maxVideoRes: 1008,
  },
  {
    id: "depth-anything/DA3-BASE",
    tier: "Balanced",
    name: "DA3-Base",
    imageSpec: "ViT-B · 120M · Image Default",
    videoSpec: "ViT-B · 120M · DualDPT",
    maxImageRes: 1008,
    maxVideoRes: 1008,
  },
  {
    id: "depth-anything/DA3MONO-LARGE",
    tier: "High Quality",
    name: "DA3Mono-Large",
    imageSpec: "ViT-L · 335M · Monocular",
    videoSpec: "ViT-L · 335M · Max 756px Video",
    maxImageRes: 896,
    maxVideoRes: 756,
  },
] as const;

const PROCESS_RESOLUTIONS = [378, 504, 644, 756, 896, 1008] as const;

function formatJobStageLabel(job: ProcessingJobRead): string {
  if (
    job.job_type === "video_depth" &&
    job.stage === "inferring_frames" &&
    typeof job.processed_frames === "number" &&
    typeof job.total_frames === "number"
  ) {
    return `Frame ${job.processed_frames} / ${job.total_frames}`;
  }
  switch (job.stage) {
    case "queued":
      return "Queued for GPU Worker";
    case "validating_input":
      return "Validating Media";
    case "checking_cache":
      return "Checking Prediction Cache";
    case "loading_model":
      return "Loading DA3 Checkpoint";
    case "running_inference":
      return "Running DA3 Inference";
    case "inferring_frames":
      return "Inferring Video Frames";
    case "encoding_preview":
      return "Encoding H.264 Depth Previews";
    case "postprocessing":
      return "Normalizing & Previews";
    case "saving_artifacts":
      return "Saving Cached Artifacts";
    case "cancelling":
      return "Cancelling & Cleaning Up...";
    case "completed":
      return "Prediction Ready";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Failed";
    default:
      return job.stage.replace(/_/g, " ");
  }
}

function InspectorSection({
  title,
  icon: Icon,
  defaultOpen = true,
  action,
  children,
}: {
  title: string;
  icon: typeof Cpu;
  defaultOpen?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section className="border-b border-z-border">
      <div className="flex items-center justify-between px-3.5 py-2.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex flex-1 items-center gap-2 text-left cursor-pointer"
        >
          <Icon className="h-3.5 w-3.5 text-z-accent" aria-hidden="true" />
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-z-text-primary">
            {title}
          </span>
          <ChevronDown
            className={cn(
              "ml-auto h-3.5 w-3.5 text-z-text-muted transition-transform duration-150",
              !open && "-rotate-90"
            )}
            aria-hidden="true"
          />
        </button>
        {action ? <div className="ml-2">{action}</div> : null}
      </div>

      {open ? <div className="space-y-4 px-3.5 pb-4 pt-1">{children}</div> : null}
    </section>
  );
}

interface PrecisionSliderProps {
  label: string;
  value: number;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  format?: (val: number) => string;
  onChange: (val: number) => void;
  onReset: () => void;
}

function PrecisionSlider({
  label,
  value,
  defaultValue,
  min,
  max,
  step,
  disabled = false,
  format = (v) => v.toFixed(2),
  onChange,
  onReset,
}: PrecisionSliderProps) {
  const isModified = Math.abs(value - defaultValue) > 0.0001;

  return (
    <div className={cn("space-y-1.5", disabled && "opacity-45")}>
      <div className="flex items-center justify-between gap-2">
        <span
          onDoubleClick={() => {
            if (!disabled) onReset();
          }}
          title="Double-click to reset"
          className="text-xs text-z-text-secondary select-none"
        >
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-z-text-primary tabular-nums">
            {format(value)}
          </span>
          <button
            type="button"
            onClick={onReset}
            disabled={disabled || !isModified}
            title={`Reset ${label}`}
            aria-label={`Reset ${label}`}
            className="flex h-5 w-5 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-elevated hover:text-z-text-primary disabled:opacity-25 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-z-elevated accent-[#B5F36D] disabled:cursor-not-allowed"
      />
    </div>
  );
}

interface EditorRightInspectorProps {
  projectMediaType: ProjectMediaType;
  sourceAsset: MediaAssetRead | null;
  hasSourceMedia: boolean;
  activeJob: ProcessingJobRead | null;
  isStartingJob: boolean;
  isCancellingJob: boolean;
  jobErrorMessage: string | null;
  onGenerateDepth: () => void;
  onCancelJob: () => void;
}

export function EditorRightInspector({
  projectMediaType,
  sourceAsset,
  hasSourceMedia,
  activeJob,
  isStartingJob,
  isCancellingJob,
  jobErrorMessage,
  onGenerateDepth,
  onCancelJob,
}: EditorRightInspectorProps) {
  const adjustments = useEditorStore((s) => s.adjustments);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const presets = useEditorStore((s) => s.presets);
  const updateAdjustment = useEditorStore((s) => s.updateAdjustment);
  const resetAdjustment = useEditorStore((s) => s.resetAdjustment);
  const resetAllAdjustments = useEditorStore((s) => s.resetAllAdjustments);
  const setAiConfig = useEditorStore((s) => s.setAiConfig);
  const saveCurrentAsPreset = useEditorStore((s) => s.saveCurrentAsPreset);
  const applyPreset = useEditorStore((s) => s.applyPreset);
  const deletePreset = useEditorStore((s) => s.deletePreset);

  const queryClient = useQueryClient();
  const [presetName, setPresetName] = useState("");
  const [saveGlobally, setSaveGlobally] = useState(true);
  const healthQuery = useQuery({
    queryKey: ["system", "health"],
    queryFn: fetchBackendHealth,
  });
  const prefsQuery = useQuery({
    queryKey: ["settings", "preferences"],
    queryFn: fetchUserSettings,
    staleTime: 30_000,
  });

  const saveGlobalPresetMutation = useMutation({
    mutationFn: (newPreset: NonNullable<ReturnType<typeof saveCurrentAsPreset>>) => {
      const existing = prefsQuery.data?.saved_presets ?? [];
      return updateUserSettings({
        saved_presets: [...existing, newPreset],
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "preferences"] });
    },
  });

  const handleSavePreset = () => {
    if (!presetName.trim()) return;
    const created = saveCurrentAsPreset(presetName);
    if (created && saveGlobally) {
      saveGlobalPresetMutation.mutate(created);
    }
    setPresetName("");
  };

  const setNumeric = <K extends keyof DepthAdjustments>(
    key: K,
    val: DepthAdjustments[K]
  ) => updateAdjustment(key, val);

  const activeModelMeta =
    DA3_MODELS.find((m) => m.id === aiConfig.selected_model_id) ?? DA3_MODELS[0];
  const modelMaxRes =
    projectMediaType === "video"
      ? activeModelMeta.maxVideoRes
      : activeModelMeta.maxImageRes;
  const allowedResolutions = PROCESS_RESOLUTIONS.filter((r) => r <= modelMaxRes);

  const isJobRunning =
    activeJob?.status === "queued" || activeJob?.status === "running";
  const canGenerate = hasSourceMedia && !isJobRunning && !isStartingJob;

  const isDeterminateVideoJob =
    isJobRunning && activeJob?.progress_mode === "determinate";

  return (
    <aside
      aria-label="Inspector controls"
      className="flex h-full flex-col overflow-y-auto bg-z-surface text-z-text-primary"
    >
      {/* 1. AI PROCESSING */}
      <InspectorSection title="AI Processing" icon={Sparkles} defaultOpen>
        <div className="space-y-2">
          <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
            Depth Anything 3 Model
          </span>
          <div className="space-y-1.5">
            {DA3_MODELS.map((model) => {
              const selected = aiConfig.selected_model_id === model.id;
              const cap =
                projectMediaType === "video"
                  ? model.maxVideoRes
                  : model.maxImageRes;
              return (
                <button
                  key={model.id}
                  type="button"
                  aria-pressed={selected}
                  disabled={isJobRunning}
                  onClick={() => {
                    const clampedRes = Math.min(aiConfig.process_res, cap);
                    setAiConfig({
                      selected_model_id: model.id,
                      process_res: clampedRes,
                    });
                  }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-md border px-3 py-2 text-left transition-colors cursor-pointer disabled:opacity-60",
                    selected
                      ? "border-z-accent bg-z-elevated"
                      : "border-z-border bg-z-bg hover:border-z-border-strong"
                  )}
                >
                  <div>
                    <span className="text-xs font-medium text-z-text-primary">
                      {model.tier}: {model.name}
                    </span>
                    <p className="font-mono text-[10px] text-z-text-muted tabular-nums">
                      {projectMediaType === "video"
                        ? model.videoSpec
                        : model.imageSpec}
                    </p>
                  </div>
                  {selected ? (
                    <span className="h-2 w-2 rounded-full bg-z-accent" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Inference Resolution & Device */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1.5">
            <label
              htmlFor="inspector-res"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Resolution
            </label>
            <select
              id="inspector-res"
              disabled={isJobRunning}
              value={aiConfig.process_res}
              onChange={(e) => setAiConfig({ process_res: Number(e.target.value) })}
              className="h-8 w-full rounded border border-z-border bg-z-bg px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none disabled:opacity-60 cursor-pointer"
            >
              {allowedResolutions.map((res) => (
                <option key={res} value={res}>
                  {res}px{res === 504 ? " (Default)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="inspector-device"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Device
            </label>
            <select
              id="inspector-device"
              disabled={isJobRunning}
              value={aiConfig.preferred_device}
              onChange={(e) =>
                setAiConfig({
                  preferred_device: e.target.value === "cpu" ? "cpu" : "cuda",
                })
              }
              className="h-8 w-full rounded border border-z-border bg-z-bg px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none disabled:opacity-60 cursor-pointer"
            >
              <option value="cuda">
                CUDA ({healthQuery.data?.runtime.cuda_available ? "RTX Ready" : "Unavailable"})
              </option>
              <option value="cpu">CPU Fallback</option>
            </select>
          </div>
        </div>

        {/* Video-Specific Processing FPS */}
        {projectMediaType === "video" ? (
          <div className="space-y-1.5">
            <label
              htmlFor="inspector-video-fps"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Processing Frame Rate
            </label>
            <select
              id="inspector-video-fps"
              disabled={isJobRunning}
              value={aiConfig.video_fps_mode}
              onChange={(e) =>
                setAiConfig({
                  video_fps_mode: e.target.value as VideoFpsMode,
                })
              }
              className="h-8 w-full rounded border border-z-border bg-z-bg px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none disabled:opacity-60 cursor-pointer"
            >
              <option value="original">
                Original FPS ({sourceAsset?.fps ? `${sourceAsset.fps.toFixed(1)} fps` : "Auto"})
              </option>
              <option value="24">24 FPS (Cinematic)</option>
              <option value="15">15 FPS (Balanced Preview)</option>
              <option value="12">12 FPS (Fast Draft)</option>
            </select>
            {sourceAsset?.is_vfr ? (
              <p className="text-[10px] leading-snug text-amber-300/90">
                Variable frame rate (VFR) detected — decoded with FFmpeg constant frame rate (CFR) timing to preserve audio/timeline sync.
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Generate Depth Button & Frame/Stage Progress + Cancellation */}
        <div className="space-y-2.5 rounded-md border border-z-border bg-z-bg p-3">
          <div className="flex gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!canGenerate}
              onClick={onGenerateDepth}
              title={
                !hasSourceMedia
                  ? `Import a source ${projectMediaType} first`
                  : "Run Depth Anything 3 inference"
              }
              className="flex-1"
            >
              {isStartingJob || isJobRunning ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  {isStartingJob ? "Queueing..." : "Inferring..."}
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Generate Depth
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={!isJobRunning || isCancellingJob}
              onClick={onCancelJob}
              title="Cancel running inference job"
              aria-label="Cancel running inference job"
              className="h-8 w-8 shrink-0"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          {/* Progress Telemetry */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 font-mono text-[10px] tabular-nums">
              <span className="truncate uppercase text-z-text-secondary">
                {activeJob
                  ? formatJobStageLabel(activeJob)
                  : hasSourceMedia
                    ? "Ready for Inference"
                    : "Awaiting Source Media"}
              </span>
              {isDeterminateVideoJob ? (
                <Badge variant="accent" className="px-1.5 py-0 text-[9px]">
                  {Math.round(activeJob.progress_pct)}%
                </Badge>
              ) : isJobRunning ? (
                <Badge variant="accent" className="px-1.5 py-0 text-[9px]">
                  ACTIVE
                </Badge>
              ) : activeJob?.status === "completed" ? (
                <Badge variant="accent" className="px-1.5 py-0 text-[9px]">
                  {activeJob.cache_hit ? "CACHE HIT" : "COMPLETED"}
                </Badge>
              ) : activeJob?.status === "failed" ? (
                <Badge variant="error" className="px-1.5 py-0 text-[9px]">
                  FAILED
                </Badge>
              ) : activeJob?.status === "cancelled" ? (
                <Badge variant="outline" className="px-1.5 py-0 text-[9px]">
                  CANCELLED
                </Badge>
              ) : (
                <Badge variant="outline" className="px-1.5 py-0 text-[9px]">
                  IDLE
                </Badge>
              )}
            </div>

            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-z-elevated">
              {isDeterminateVideoJob ? (
                <div
                  style={{ width: `${Math.max(3, Math.min(100, activeJob.progress_pct))}%` }}
                  className="h-full rounded-full bg-z-accent transition-all duration-150"
                />
              ) : isJobRunning ? (
                <div
                  aria-label="Indeterminate stage-based inference activity"
                  className="h-full w-2/5 animate-pulse rounded-full bg-z-accent"
                />
              ) : (
                <div
                  className={cn(
                    "h-full transition-all duration-200",
                    activeJob?.status === "completed"
                      ? "w-full bg-z-accent"
                      : activeJob?.status === "failed"
                        ? "w-full bg-z-error"
                        : "w-0 bg-z-accent"
                  )}
                />
              )}
            </div>

            {jobErrorMessage ? (
              <div
                role="alert"
                className="flex items-start gap-1.5 rounded border border-z-error/40 bg-z-error/10 p-2 text-[11px] leading-snug text-z-error"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{jobErrorMessage}</span>
              </div>
            ) : activeJob?.status === "completed" ? (
              <p className="inline-flex items-center gap-1.5 text-[10px] leading-relaxed text-z-text-muted">
                <CheckCircle2 className="h-3 w-3 shrink-0 text-z-accent" aria-hidden="true" />
                <span>
                  {projectMediaType === "video"
                    ? `Processed ${activeJob.processed_frames ?? 1} frames. Recoloring, grading, and switching Stabilized/Raw never rerun DA3.`
                    : "Raw float32 prediction cached locally. Visual adjustments & colormaps update instantaneously."}
                </span>
              </p>
            ) : (
              <p className="text-[10px] leading-relaxed text-z-text-muted">
                {projectMediaType === "video"
                  ? "Incremental FFmpeg decode (batch size 1, max 60s). Respects active timeline IN/OUT trim bounds."
                  : "Single-model GPU lifecycle (batch size 1). Visual edits reuse cached predictions."}
              </p>
            )}
          </div>
        </div>
      </InspectorSection>

      {/* VIDEO TEMPORAL CONSISTENCY SECTION (Video Projects Only) */}
      {projectMediaType === "video" ? (
        <InspectorSection title="Temporal Consistency" icon={Film} defaultOpen>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                { id: "stabilized", label: "Stabilized" },
                { id: "raw", label: "Raw (Unstabilized)" },
              ] as const
            ).map((opt) => {
              const active = aiConfig.stabilization_mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAiConfig({ stabilization_mode: opt.id })}
                  className={cn(
                    "rounded border px-2.5 py-2 text-center font-mono text-[10px] uppercase transition-colors cursor-pointer",
                    active
                      ? "border-z-accent bg-z-elevated text-z-accent"
                      : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <PrecisionSlider
            label="Temporal Smoothing"
            value={aiConfig.temporal_smoothing}
            defaultValue={0.25}
            min={0}
            max={0.75}
            step={0.05}
            disabled={aiConfig.stabilization_mode === "raw"}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setAiConfig({ temporal_smoothing: v })}
            onReset={() => setAiConfig({ temporal_smoothing: 0.25 })}
          />

          <p className="text-[10px] leading-relaxed text-z-text-muted">
            Combines scene-cut resets, low-motion affine scale-shift alignment, and motion-gated smoothing to reduce monocular scale flicker without ghosting on moving subjects. It does not guarantee multi-view geometric consistency — switch to Raw at any time for unstabilized per-frame predictions.
          </p>
        </InspectorSection>
      ) : null}

      {/* 2. DEPTH ADJUSTMENT */}
      <InspectorSection
        title="Depth Adjustment"
        icon={SlidersHorizontal}
        defaultOpen
        action={
          <button
            type="button"
            onClick={resetAllAdjustments}
            title="Reset all depth adjustments"
            className="font-mono text-[10px] uppercase tracking-[0.08em] text-z-text-muted transition-colors hover:text-z-accent cursor-pointer"
          >
            Reset All
          </button>
        }
      >
        <PrecisionSlider
          label="Brightness"
          value={adjustments.brightness}
          defaultValue={DEFAULT_ADJUSTMENTS.brightness}
          min={-0.5}
          max={0.5}
          step={0.01}
          format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`}
          onChange={(v) => setNumeric("brightness", v)}
          onReset={() => resetAdjustment("brightness")}
        />
        <PrecisionSlider
          label="Contrast"
          value={adjustments.contrast}
          defaultValue={DEFAULT_ADJUSTMENTS.contrast}
          min={0.2}
          max={2.5}
          step={0.02}
          onChange={(v) => setNumeric("contrast", v)}
          onReset={() => resetAdjustment("contrast")}
        />
        <PrecisionSlider
          label="Gamma"
          value={adjustments.gamma}
          defaultValue={DEFAULT_ADJUSTMENTS.gamma}
          min={0.25}
          max={3.0}
          step={0.02}
          onChange={(v) => setNumeric("gamma", v)}
          onReset={() => resetAdjustment("gamma")}
        />
        <PrecisionSlider
          label="Near Clipping"
          value={adjustments.near_clip}
          defaultValue={DEFAULT_ADJUSTMENTS.near_clip}
          min={0.0}
          max={0.95}
          step={0.01}
          onChange={(v) =>
            setNumeric("near_clip", Math.min(v, adjustments.far_clip - 0.02))
          }
          onReset={() => resetAdjustment("near_clip")}
        />
        <PrecisionSlider
          label="Far Clipping"
          value={adjustments.far_clip}
          defaultValue={DEFAULT_ADJUSTMENTS.far_clip}
          min={0.05}
          max={1.0}
          step={0.01}
          onChange={(v) =>
            setNumeric("far_clip", Math.max(v, adjustments.near_clip + 0.02))
          }
          onReset={() => resetAdjustment("far_clip")}
        />

        {/* Boolean Toggles */}
        <div className="space-y-2 border-t border-z-border pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-z-text-secondary">Invert Depth</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={adjustments.invert}
                aria-label="Invert depth"
                onClick={() => updateAdjustment("invert", !adjustments.invert)}
                className={cn(
                  "h-5 w-9 rounded-full border p-0.5 transition-colors cursor-pointer",
                  adjustments.invert
                    ? "border-z-accent bg-z-accent/25"
                    : "border-z-border bg-z-bg"
                )}
              >
                <span
                  className={cn(
                    "block h-3.5 w-3.5 rounded-full transition-transform",
                    adjustments.invert
                      ? "translate-x-4 bg-z-accent"
                      : "translate-x-0 bg-z-text-muted"
                  )}
                />
              </button>
              <button
                type="button"
                onClick={() => resetAdjustment("invert")}
                disabled={adjustments.invert === DEFAULT_ADJUSTMENTS.invert}
                aria-label="Reset invert depth"
                className="flex h-5 w-5 items-center justify-center rounded text-z-text-muted hover:text-z-text-primary disabled:opacity-25 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-z-text-secondary">
              Percentile Normalization
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={adjustments.percentile_norm}
                aria-label="Percentile normalization"
                onClick={() =>
                  updateAdjustment("percentile_norm", !adjustments.percentile_norm)
                }
                className={cn(
                  "h-5 w-9 rounded-full border p-0.5 transition-colors cursor-pointer",
                  adjustments.percentile_norm
                    ? "border-z-accent bg-z-accent/25"
                    : "border-z-border bg-z-bg"
                )}
              >
                <span
                  className={cn(
                    "block h-3.5 w-3.5 rounded-full transition-transform",
                    adjustments.percentile_norm
                      ? "translate-x-4 bg-z-accent"
                      : "translate-x-0 bg-z-text-muted"
                  )}
                />
              </button>
              <button
                type="button"
                onClick={() => resetAdjustment("percentile_norm")}
                disabled={
                  adjustments.percentile_norm === DEFAULT_ADJUSTMENTS.percentile_norm
                }
                aria-label="Reset percentile normalization"
                className="flex h-5 w-5 items-center justify-center rounded text-z-text-muted hover:text-z-text-primary disabled:opacity-25 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Smoothing Sliders */}
        <div className="space-y-3 border-t border-z-border pt-3">
          <PrecisionSlider
            label="Gaussian Smoothing"
            value={adjustments.gaussian_smoothing}
            defaultValue={DEFAULT_ADJUSTMENTS.gaussian_smoothing}
            min={0}
            max={6}
            step={0.5}
            format={(v) => `${v.toFixed(1)}px`}
            onChange={(v) => setNumeric("gaussian_smoothing", v)}
            onReset={() => resetAdjustment("gaussian_smoothing")}
          />
          <PrecisionSlider
            label="Edge-Preserving Smoothing"
            value={adjustments.edge_refinement}
            defaultValue={DEFAULT_ADJUSTMENTS.edge_refinement}
            min={0}
            max={1}
            step={0.05}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setNumeric("edge_refinement", v)}
            onReset={() => resetAdjustment("edge_refinement")}
          />
        </div>
      </InspectorSection>

      {/* 3. APPEARANCE */}
      <InspectorSection title="Appearance" icon={Palette} defaultOpen>
        {/* Palette Selector */}
        <div className="grid grid-cols-2 gap-1.5">
          {DEPTH_PALETTES.map((pal) => {
            const active = adjustments.colormap === pal.id;
            return (
              <button
                key={pal.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateAdjustment("colormap", pal.id)}
                className={cn(
                  "flex items-center gap-2 rounded border px-2.5 py-1.5 text-left font-mono text-[11px] transition-colors cursor-pointer",
                  active
                    ? "border-z-accent bg-z-elevated text-z-text-primary"
                    : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 rounded-sm border border-z-border"
                  style={{ background: getPaletteCssGradient(pal.id, false) }}
                />
                <span className="truncate">{pal.label}</span>
              </button>
            );
          })}
        </div>

        {/* Live Gradient Preview */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-z-text-muted">
            <span>Gradient Preview</span>
            <span>{adjustments.colormap}</span>
          </div>
          <div
            aria-label={`${adjustments.colormap} palette gradient preview`}
            className="h-4 w-full rounded border border-z-border"
            style={{
              background: getPaletteCssGradient(
                adjustments.colormap,
                adjustments.invert
              ),
            }}
          />
          <div className="flex justify-between font-mono text-[10px] text-z-text-muted tabular-nums">
            <span>FAR {adjustments.near_clip.toFixed(2)}</span>
            <span>NEAR {adjustments.far_clip.toFixed(2)}</span>
          </div>
        </div>

        {/* Saved Adjustment Presets */}
        <div className="space-y-2.5 border-t border-z-border pt-3">
          <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
            Saved Presets
          </span>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSavePreset();
                }
              }}
              placeholder="Preset name..."
              aria-label="New preset name"
              className="h-8 min-w-0 flex-1 rounded border border-z-border bg-z-bg px-2.5 text-xs text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!presetName.trim()}
              onClick={handleSavePreset}
              className="h-8 px-2.5"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Save
            </Button>
          </div>

          <label className="flex items-center justify-between gap-2 text-[11px] text-z-text-secondary cursor-pointer">
            <span>Reuse across all projects</span>
            <input
              type="checkbox"
              checked={saveGlobally}
              onChange={(e) => setSaveGlobally(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#B5F36D]"
            />
          </label>

          {/* Quick Studio Starter Presets */}
          <div className="flex flex-wrap gap-1 pt-0.5">
            {STUDIO_BUILTIN_PRESETS.slice(0, 3).map((bp) => (
              <button
                key={bp.id}
                type="button"
                onClick={() => applyPreset(bp)}
                className="rounded border border-z-border bg-z-bg px-2 py-1 font-mono text-[10px] text-z-text-secondary transition-colors hover:border-z-accent hover:text-z-accent cursor-pointer"
              >
                {bp.name.split(" (")[0]}
              </button>
            ))}
          </div>

          {presets.length > 0 ? (
            <div className="space-y-1.5">
              {presets.map((preset) => (
                <div
                  key={preset.id}
                  className="flex items-center justify-between gap-1.5 rounded border border-z-border bg-z-bg px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="min-w-0 flex-1 truncate text-left text-xs text-z-text-primary hover:text-z-accent cursor-pointer"
                  >
                    {preset.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => deletePreset(preset.id)}
                    aria-label={`Delete preset ${preset.name}`}
                    className="rounded p-1 text-z-text-muted hover:text-z-error cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </InspectorSection>
    </aside>
  );
}
