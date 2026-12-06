"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Bookmark,
  Clock,
  FileUp,
  Film,
  FlaskConical,
  ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  fetchUserSettings,
  resolveApiAssetUrl,
  updateUserSettings,
} from "@/lib/api/client";
import { STUDIO_BUILTIN_PRESETS, useEditorStore } from "@/stores/editor-store";
import { cn } from "@/lib/utils";
import type {
  DepthResultRead,
  MediaAssetRead,
  ProcessingJobRead,
  ProjectMediaType,
} from "@/types/api";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type LeftTab = "media" | "presets" | "history";

interface EditorLeftPanelProps {
  projectMediaType: ProjectMediaType;
  projectDescription: string | null;
  sourceAsset: MediaAssetRead | null;
  depthResults: DepthResultRead[];
  processingJobs: ProcessingJobRead[];
  isUploadingMedia: boolean;
  isImportingDepth: boolean;
  onImportMedia: () => void;
  onReplaceSource: () => void;
  onImportDepthMap: () => void;
  onOpenArchive: () => void;
  onUpdateDescription: (description: string) => void;
}

export function EditorLeftPanel({
  projectMediaType,
  projectDescription,
  sourceAsset,
  depthResults,
  processingJobs,
  isUploadingMedia,
  isImportingDepth,
  onImportMedia,
  onReplaceSource,
  onImportDepthMap,
  onOpenArchive,
  onUpdateDescription,
}: EditorLeftPanelProps) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<LeftTab>("media");
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const activeDepthResultId = useEditorStore((s) => s.activeDepthResultId);
  const setActiveDepthResultId = useEditorStore((s) => s.setActiveDepthResultId);
  const useDevFixtureDepth = useEditorStore((s) => s.useDevFixtureDepth);
  const setUseDevFixtureDepth = useEditorStore((s) => s.setUseDevFixtureDepth);
  const presets = useEditorStore((s) => s.presets);
  const applyPreset = useEditorStore((s) => s.applyPreset);
  const deletePreset = useEditorStore((s) => s.deletePreset);

  const prefsQuery = useQuery({
    queryKey: ["settings", "preferences"],
    queryFn: fetchUserSettings,
    staleTime: 30_000,
  });

  const deleteGlobalPresetMutation = useMutation({
    mutationFn: (presetId: string) => {
      const existing = prefsQuery.data?.saved_presets ?? [];
      return updateUserSettings({
        saved_presets: existing.filter((p) => p.id !== presetId),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings", "preferences"] });
    },
  });

  useEffect(() => {
    if (notesDraft === null) return;
    if (notesDraft === (projectDescription ?? "")) return;
    const timer = window.setTimeout(() => {
      onUpdateDescription(notesDraft);
    }, 850);
    return () => window.clearTimeout(timer);
  }, [notesDraft, projectDescription, onUpdateDescription]);

  const effectiveNotes = notesDraft ?? projectDescription ?? "";
  const globalPresets = prefsQuery.data?.saved_presets ?? [];

  const thumbUrl = sourceAsset
    ? resolveApiAssetUrl(`/api/v1/media/${sourceAsset.id}/thumbnail`)
    : null;

  return (
    <aside
      aria-label="Media, presets, and processing history"
      className="flex h-full flex-col bg-z-surface text-z-text-primary"
    >
      {/* Compact Icon/Label Tab Bar */}
      <div
        role="tablist"
        aria-label="Left panel sections"
        className="grid shrink-0 grid-cols-3 border-b border-z-border bg-z-bg/50"
      >
        {(
          [
            { id: "media", label: "Media", icon: Layers },
            { id: "presets", label: "Presets", icon: Bookmark },
            { id: "history", label: "History", icon: Clock },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "flex items-center justify-center gap-1.5 border-b-2 py-2.5 font-mono text-[10px] uppercase tracking-[0.08em] transition-colors cursor-pointer",
                active
                  ? "border-z-accent bg-z-surface text-z-text-primary"
                  : "border-transparent text-z-text-muted hover:text-z-text-primary"
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-5 overflow-y-auto p-3.5">
        {activeTab === "media" ? (
          <>
            {/* Import / Replace Actions */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted">
                  Source Media
                </span>
                <Badge variant="default">{projectMediaType}</Badge>
              </div>

              {!sourceAsset ? (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isUploadingMedia}
                  onClick={onImportMedia}
                  className="w-full"
                >
                  {isUploadingMedia ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Uploading...
                    </>
                  ) : (
                    <>
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      Import {projectMediaType === "video" ? "Video" : "Image"}
                    </>
                  )}
                </Button>
              ) : (
                <div className="space-y-2.5 rounded-md border border-z-border bg-z-bg p-2.5">
                  {/* Thumbnail Preview */}
                  <div className="relative aspect-[16/10] w-full overflow-hidden rounded border border-z-border bg-z-surface">
                    {thumbUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={thumbUrl}
                        alt={`${sourceAsset.original_filename} thumbnail`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-z-text-muted">
                        {projectMediaType === "video" ? (
                          <Film className="h-5 w-5" />
                        ) : (
                          <ImageIcon className="h-5 w-5" />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Metadata */}
                  <div className="space-y-1">
                    <p
                      title={sourceAsset.original_filename}
                      className="truncate text-xs font-medium text-z-text-primary"
                    >
                      {sourceAsset.original_filename}
                    </p>
                    <dl className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[10px] text-z-text-secondary tabular-nums">
                      <div>
                        <dt className="inline text-z-text-muted">DIM </dt>
                        <dd className="inline">
                          {sourceAsset.width && sourceAsset.height
                            ? `${sourceAsset.width}×${sourceAsset.height}`
                            : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-z-text-muted">SIZE </dt>
                        <dd className="inline">
                          {formatFileSize(sourceAsset.file_size_bytes)}
                        </dd>
                      </div>
                      {sourceAsset.duration_seconds ? (
                        <div>
                          <dt className="inline text-z-text-muted">DUR </dt>
                          <dd className="inline">
                            {sourceAsset.duration_seconds.toFixed(1)}s
                          </dd>
                        </div>
                      ) : null}
                      {sourceAsset.fps ? (
                        <div>
                          <dt className="inline text-z-text-muted">FPS </dt>
                          <dd className="inline">
                            {sourceAsset.fps.toFixed(1)}
                            {sourceAsset.is_vfr ? " (VFR)" : ""}
                          </dd>
                        </div>
                      ) : null}
                      {sourceAsset.video_codec ? (
                        <div>
                          <dt className="inline text-z-text-muted">CODEC </dt>
                          <dd className="inline uppercase">{sourceAsset.video_codec}</dd>
                        </div>
                      ) : null}
                      {projectMediaType === "video" ? (
                        <div>
                          <dt className="inline text-z-text-muted">AUDIO </dt>
                          <dd className="inline uppercase">
                            {sourceAsset.has_audio
                              ? sourceAsset.audio_codec ?? "YES"
                              : "NONE"}
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isUploadingMedia}
                    onClick={onReplaceSource}
                    className="w-full"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    Replace Source
                  </Button>
                </div>
              )}
            </div>

            {/* Depth Map Results & Import */}
            <div className="space-y-2.5 border-t border-z-border pt-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted">
                  Depth Maps ({depthResults.length})
                </span>
              </div>

              <Button
                variant="outline"
                size="sm"
                disabled={!sourceAsset || isImportingDepth}
                onClick={onImportDepthMap}
                title={
                  sourceAsset
                    ? "Import an existing grayscale depth map PNG/JPG/WebP"
                    : "Upload source media first"
                }
                className="w-full"
              >
                {isImportingDepth ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Importing...
                  </>
                ) : (
                  <>
                    <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                    Import Depth Map
                  </>
                )}
              </Button>

              {depthResults.length > 0 ? (
                <div className="space-y-2">
                  {depthResults.map((result) => {
                    const selected =
                      !useDevFixtureDepth && activeDepthResultId === result.id;
                    const previewUrl = resolveApiAssetUrl(
                      `/api/v1/depth-results/${result.id}/preview?variant=gray8`
                    );
                    return (
                      <button
                        key={result.id}
                        type="button"
                        onClick={() => {
                          setUseDevFixtureDepth(false);
                          setActiveDepthResultId(result.id, true);
                        }}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-md border p-2 text-left transition-colors cursor-pointer",
                          selected
                            ? "border-z-accent bg-z-elevated"
                            : "border-z-border bg-z-bg hover:border-z-border-strong"
                        )}
                      >
                        {previewUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={previewUrl}
                            alt="Depth result thumbnail"
                            className="h-10 w-14 shrink-0 rounded border border-z-border object-cover"
                          />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-mono text-[11px] text-z-text-primary">
                            {result.model_id.startsWith("imported/")
                              ? "Imported Depth Map"
                              : result.model_id.replace("depth-anything/", "")}
                          </p>
                          <p className="font-mono text-[10px] text-z-text-muted tabular-nums">
                            {result.process_res}px
                            {result.frame_count
                              ? ` · ${result.frame_count}f @ ${(result.fps ?? 24).toFixed(0)}fps`
                              : result.inference_ms !== null
                                ? ` · ${result.inference_ms === 0 ? "cached" : `${result.inference_ms}ms`}`
                                : ` · ${result.normalization_mode}`}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded border border-dashed border-z-border bg-z-bg/60 p-3 text-[11px] leading-relaxed text-z-text-muted">
                  No depth maps yet. Click Generate Depth in the Right Inspector to run Depth Anything 3, or import an external depth map above.
                </p>
              )}

              {/* Explicit Opt-in Development Fixture Toggle (Honest Labeling) */}
              <div className="rounded-md border border-z-border bg-z-bg p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-z-text-secondary">
                    <FlaskConical className="h-3 w-3 text-amber-400" aria-hidden="true" />
                    Dev Fixture Depth
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={useDevFixtureDepth}
                    onClick={() => setUseDevFixtureDepth(!useDevFixtureDepth)}
                    className={cn(
                      "h-5 w-9 rounded-full border p-0.5 transition-colors cursor-pointer",
                      useDevFixtureDepth
                        ? "border-z-accent bg-z-accent/25"
                        : "border-z-border bg-z-surface"
                    )}
                  >
                    <span
                      className={cn(
                        "block h-3.5 w-3.5 rounded-full transition-transform",
                        useDevFixtureDepth
                          ? "translate-x-4 bg-z-accent"
                          : "translate-x-0 bg-z-text-muted"
                      )}
                    />
                  </button>
                </div>
                <p className="mt-1.5 text-[10px] leading-relaxed text-z-text-muted">
                  Explicitly labeled sample depth fixture for testing grading sliders before AI inference is enabled. Not AI-generated output.
                </p>
              </div>
              {/* Project Notes & Portable Archive */}
              <div className="space-y-2.5 border-t border-z-border pt-4">
                <label
                  htmlFor="editor-project-notes"
                  className="block font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted"
                >
                  Project Notes (Autosaved)
                </label>
                <textarea
                  id="editor-project-notes"
                  rows={2}
                  maxLength={1000}
                  value={effectiveNotes}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Shot notes, lens metadata, or compositing cues..."
                  className="w-full resize-none rounded border border-z-border bg-z-bg px-2.5 py-2 text-xs text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onOpenArchive}
                  className="w-full"
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  Export Project Archive (.zepth.zip)
                </Button>
              </div>
            </div>
          </>
        ) : null}

        {activeTab === "presets" ? (
          <div className="space-y-4">
            {/* Global Reusable User Presets */}
            <div className="space-y-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-z-accent">
                Reusable User Presets ({globalPresets.length})
              </p>
              {globalPresets.length === 0 ? (
                <p className="rounded border border-dashed border-z-border bg-z-bg/60 p-2.5 text-[11px] leading-relaxed text-z-text-muted">
                  Save any grading look in Right Inspector &rarr; Appearance to reuse it across all projects.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {globalPresets.map((preset) => (
                    <div
                      key={preset.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-z-border bg-z-bg p-2"
                    >
                      <button
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <p className="truncate text-xs font-medium text-z-text-primary hover:text-z-accent">
                          {preset.name}
                        </p>
                        <p className="font-mono text-[10px] uppercase text-z-text-muted">
                          {preset.colormap} &bull; γ {preset.gamma.toFixed(2)}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteGlobalPresetMutation.mutate(preset.id)}
                        aria-label={`Delete global preset ${preset.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded text-z-text-muted hover:bg-z-error/15 hover:text-z-error cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Project-Local Presets */}
            {presets.length > 0 ? (
              <div className="space-y-2 border-t border-z-border pt-3">
                <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted">
                  Project Presets ({presets.length})
                </p>
                <div className="space-y-1.5">
                  {presets.map((preset) => (
                    <div
                      key={preset.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-z-border bg-z-bg p-2"
                    >
                      <button
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <p className="truncate text-xs font-medium text-z-text-primary hover:text-z-accent">
                          {preset.name}
                        </p>
                        <p className="font-mono text-[10px] uppercase text-z-text-muted">
                          {preset.colormap} &bull; γ {preset.gamma.toFixed(2)}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePreset(preset.id)}
                        aria-label={`Delete preset ${preset.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded text-z-text-muted hover:bg-z-error/15 hover:text-z-error cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Built-in Studio Starter Presets */}
            <div className="space-y-2 border-t border-z-border pt-3">
              <p className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted">
                <Sparkles className="h-3 w-3 text-z-accent" aria-hidden="true" />
                Studio Reference Presets
              </p>
              <div className="space-y-1.5">
                {STUDIO_BUILTIN_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="flex w-full items-center justify-between gap-2 rounded-md border border-z-border bg-z-bg p-2 text-left transition-colors hover:border-z-border-strong cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-z-text-primary">
                        {preset.name}
                      </p>
                      <p className="font-mono text-[10px] uppercase text-z-text-muted">
                        {preset.colormap} &bull; γ {preset.gamma.toFixed(2)} &bull; C{" "}
                        {preset.contrast.toFixed(2)}
                      </p>
                    </div>
                    <Badge variant="outline" className="shrink-0 text-[9px]">
                      APPLY
                    </Badge>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === "history" ? (
          <div className="space-y-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted">
              Processing History ({processingJobs.length})
            </p>
            {processingJobs.length === 0 ? (
              <p className="rounded border border-dashed border-z-border bg-z-bg/60 p-3 text-xs leading-relaxed text-z-text-muted">
                No CUDA inference jobs recorded yet. Job telemetry and timings will appear here once Phase 5 AI inference is active.
              </p>
            ) : (
              <div className="space-y-2">
                {processingJobs.map((job) => (
                  <div
                    key={job.id}
                    className="rounded-md border border-z-border bg-z-bg p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] uppercase text-z-text-primary">
                        {job.job_type}
                      </span>
                      <Badge
                        variant={
                          job.status === "completed"
                            ? "accent"
                            : job.status === "failed"
                              ? "error"
                              : "default"
                        }
                      >
                        {job.status}
                      </Badge>
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-z-text-muted tabular-nums">
                      {job.stage}
                      {job.cache_hit
                        ? " · cache hit"
                        : job.job_type === "video_depth"
                          ? ` · ${job.processed_frames ?? 0}/${job.total_frames ?? 1} frames (${Math.round(job.progress_pct)}%)`
                          : job.progress_mode === "determinate"
                            ? ` · ${Math.round(job.progress_pct)}%`
                            : ""}
                    </p>
                    {job.error_message ? (
                      <p className="mt-1 text-[10px] text-z-error">
                        {job.error_message}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
