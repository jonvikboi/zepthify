"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, Loader2, X } from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
} from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { EditorBottomBar } from "@/components/editor/editor-bottom-bar";
import {
  ExportDialog,
  ImportDepthDialog,
  InferenceRetryDialog,
  ProjectArchiveDialog,
  ShortcutsDialog,
} from "@/components/editor/editor-dialogs";
import { EditorLeftPanel } from "@/components/editor/editor-left-panel";
import { EditorRightInspector } from "@/components/editor/editor-right-inspector";
import { EditorTopBar } from "@/components/editor/editor-top-bar";
import { EditorViewport } from "@/components/editor/editor-viewport";
import { Button } from "@/components/ui/button";
import {
  ApiClientError,
  cancelProcessingJob,
  fetchJobStatus,
  fetchProjectDetail,
  flushEditorSettingsKeepalive,
  importProjectDepthMap,
  saveEditorSettings,
  startProjectDepthJob,
  subscribeToJobEvents,
  updateProject,
  uploadProjectMedia,
} from "@/lib/api/client";
import { useEditorStore } from "@/stores/editor-store";
import type {
  DepthConvention,
  ProcessingJobRead,
  StartDepthJobInput,
  SuggestedRetry,
} from "@/types/api";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  return target.isContentEditable;
}

const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";

function subscribeDesktopMedia(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
  mql.addEventListener("change", callback);
  return () => mql.removeEventListener("change", callback);
}

function getDesktopSnapshot(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function getDesktopServerSnapshot(): boolean {
  return true;
}

interface RetryPromptState {
  errorCode: string;
  errorMessage: string;
  suggestedRetry: SuggestedRetry;
}

export function EditorWorkspace({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const isDesktop = useSyncExternalStore(
    subscribeDesktopMedia,
    getDesktopSnapshot,
    getDesktopServerSnapshot
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const depthInputRef = useRef<HTMLInputElement | null>(null);
  const replaceModeRef = useRef(false);
  const sseUnsubRef = useRef<(() => void) | null>(null);

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importDepthOpen, setImportDepthOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [mobileLeftOpen, setMobileLeftOpen] = useState(false);
  const [mobileRightOpen, setMobileRightOpen] = useState(false);

  const [liveJob, setLiveJob] = useState<ProcessingJobRead | null>(null);
  const [jobErrorMsg, setJobErrorMsg] = useState<string | null>(null);
  const [retryPrompt, setRetryPrompt] = useState<RetryPromptState | null>(null);

  // Zustand store selectors & actions
  const adjustments = useEditorStore((s) => s.adjustments);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const setAiConfig = useEditorStore((s) => s.setAiConfig);
  const presets = useEditorStore((s) => s.presets);
  const isDirty = useEditorStore((s) => s.isDirty);
  const trimStart = useEditorStore((s) => s.trimStart);
  const trimEnd = useEditorStore((s) => s.trimEnd);
  const activeDepthResultId = useEditorStore((s) => s.activeDepthResultId);
  const hydrateFromServer = useEditorStore((s) => s.hydrateFromServer);
  const setSaveStatus = useEditorStore((s) => s.setSaveStatus);
  const markSaved = useEditorStore((s) => s.markSaved);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const fitToScreen = useEditorStore((s) => s.fitToScreen);
  const togglePlaying = useEditorStore((s) => s.togglePlaying);
  const stepFrames = useEditorStore((s) => s.stepFrames);
  const setActiveDepthResultId = useEditorStore((s) => s.setActiveDepthResultId);
  const setUseDevFixtureDepth = useEditorStore((s) => s.setUseDevFixtureDepth);
  const setViewMode = useEditorStore((s) => s.setViewMode);

  const projectQuery = useQuery({
    queryKey: ["projects", "detail", projectId],
    queryFn: () => fetchProjectDetail(projectId),
    enabled: Boolean(projectId),
    retry: false,
  });

  const project = projectQuery.data ?? null;
  const sourceAsset =
    project && project.media_assets.length > 0
      ? project.media_assets[project.media_assets.length - 1]
      : null;
  const depthResults = project?.depth_results ?? [];
  const processingJobs = project?.processing_jobs ?? [];

  const latestServerJob =
    processingJobs.length > 0 ? processingJobs[processingJobs.length - 1] : null;
  const activeJob = liveJob ?? latestServerJob;

  // Clean up any open SSE stream on unmount
  useEffect(() => {
    return () => {
      sseUnsubRef.current?.();
      sseUnsubRef.current = null;
    };
  }, []);

  const handleTerminalJobUpdate = useCallback(
    (job: ProcessingJobRead) => {
      setLiveJob(job);
      if (job.status === "completed") {
        setJobErrorMsg(null);
        setUseDevFixtureDepth(false);
        if (job.result_depth_id) {
          setActiveDepthResultId(job.result_depth_id);
        }
        if (useEditorStore.getState().viewMode === "original") {
          setViewMode("split");
        }
        void queryClient.invalidateQueries({
          queryKey: ["projects", "detail", projectId],
        });
        void queryClient.invalidateQueries({ queryKey: ["projects"] });
      } else if (job.status === "failed") {
        const msg = job.error_message ?? "Depth inference failed.";
        setJobErrorMsg(msg);
        if (job.suggested_retry) {
          setRetryPrompt({
            errorCode: job.error_code ?? "VRAM_EXHAUSTED",
            errorMessage: msg,
            suggestedRetry: job.suggested_retry,
          });
        }
        void queryClient.invalidateQueries({
          queryKey: ["projects", "detail", projectId],
        });
        void queryClient.invalidateQueries({ queryKey: ["projects"] });
      } else if (job.status === "cancelled") {
        setJobErrorMsg(null);
        void queryClient.invalidateQueries({
          queryKey: ["projects", "detail", projectId],
        });
        void queryClient.invalidateQueries({ queryKey: ["projects"] });
      }
    },
    [
      projectId,
      queryClient,
      setActiveDepthResultId,
      setUseDevFixtureDepth,
      setViewMode,
    ]
  );

  const attachJobProgressStream = useCallback(
    (jobId: string) => {
      sseUnsubRef.current?.();

      const pollUntilTerminal = async () => {
        for (let attempt = 0; attempt < 120; attempt++) {
          await new Promise((r) => window.setTimeout(r, 400));
          try {
            const polled = await fetchJobStatus(jobId);
            if (
              polled.status === "completed" ||
              polled.status === "failed" ||
              polled.status === "cancelled"
            ) {
              handleTerminalJobUpdate(polled);
              return;
            }
            setLiveJob(polled);
          } catch {
            return;
          }
        }
      };

      sseUnsubRef.current = subscribeToJobEvents(
        jobId,
        (updated) => {
          if (
            updated.status === "completed" ||
            updated.status === "failed" ||
            updated.status === "cancelled"
          ) {
            handleTerminalJobUpdate(updated);
          } else {
            setLiveJob(updated);
          }
        },
        () => {
          void pollUntilTerminal();
        }
      );
    },
    [handleTerminalJobUpdate]
  );

  // If user reloads page while a server job is queued/running, attach SSE listener
  const serverRunningJobId =
    latestServerJob &&
    (latestServerJob.status === "queued" || latestServerJob.status === "running")
      ? latestServerJob.id
      : null;

  useEffect(() => {
    if (!serverRunningJobId) return;
    attachJobProgressStream(serverRunningJobId);
  }, [serverRunningJobId, attachJobProgressStream]);

  // Hydrate Zustand store once server project detail loads
  useEffect(() => {
    if (!project) return;
    hydrateFromServer(
      project.id,
      project.media_type,
      project.editor_settings,
      project.depth_results.map((d) => d.id)
    );
  }, [project, hydrateFromServer]);

  // Flush any pending unsaved editor settings when switching projects, unmounting, or closing tab
  useEffect(() => {
    const flushIfDirty = () => {
      const snap = useEditorStore.getState();
      if (snap.projectId === projectId && snap.isDirty) {
        flushEditorSettingsKeepalive(projectId, {
          selected_model_id: snap.aiConfig.selected_model_id,
          process_res: snap.aiConfig.process_res,
          preferred_device: snap.aiConfig.preferred_device,
          video_fps_mode: snap.aiConfig.video_fps_mode,
          stabilization_mode: snap.aiConfig.stabilization_mode,
          temporal_smoothing: snap.aiConfig.temporal_smoothing,
          trim_start: snap.trimStart,
          trim_end: snap.trimEnd,
          active_depth_result_id: snap.activeDepthResultId,
          colormap: snap.adjustments.colormap,
          invert: snap.adjustments.invert,
          near_clip: snap.adjustments.near_clip,
          far_clip: snap.adjustments.far_clip,
          gamma: snap.adjustments.gamma,
          contrast: snap.adjustments.contrast,
          brightness: snap.adjustments.brightness,
          percentile_norm: snap.adjustments.percentile_norm,
          gaussian_smoothing: snap.adjustments.gaussian_smoothing,
          edge_refinement: snap.adjustments.edge_refinement,
          presets: snap.presets,
        });
      }
    };
    window.addEventListener("pagehide", flushIfDirty);
    return () => {
      window.removeEventListener("pagehide", flushIfDirty);
      flushIfDirty();
    };
  }, [projectId]);

  const updateMetadataMutation = useMutation({
    mutationFn: (payload: { name?: string; description?: string }) =>
      updateProject(projectId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["projects", "detail", projectId],
      });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const saveSettingsMutation = useMutation({
    mutationFn: () =>
      saveEditorSettings(projectId, {
        selected_model_id: aiConfig.selected_model_id,
        process_res: aiConfig.process_res,
        preferred_device: aiConfig.preferred_device,
        video_fps_mode: aiConfig.video_fps_mode,
        stabilization_mode: aiConfig.stabilization_mode,
        temporal_smoothing: aiConfig.temporal_smoothing,
        trim_start: trimStart,
        trim_end: trimEnd,
        active_depth_result_id: activeDepthResultId,
        colormap: adjustments.colormap,
        invert: adjustments.invert,
        near_clip: adjustments.near_clip,
        far_clip: adjustments.far_clip,
        gamma: adjustments.gamma,
        contrast: adjustments.contrast,
        brightness: adjustments.brightness,
        percentile_norm: adjustments.percentile_norm,
        gaussian_smoothing: adjustments.gaussian_smoothing,
        edge_refinement: adjustments.edge_refinement,
        presets,
      }),
    onMutate: () => {
      setSaveStatus("saving");
    },
    onSuccess: () => {
      markSaved();
      void queryClient.invalidateQueries({
        queryKey: ["projects", "detail", projectId],
      });
    },
    onError: () => {
      setSaveStatus("error");
    },
  });

  const triggerSaveNow = useCallback(() => {
    if (!project) return;
    saveSettingsMutation.mutate();
  }, [project, saveSettingsMutation]);

  // Debounced autosave (900ms after last non-destructive edit)
  useEffect(() => {
    if (!project || !isDirty) return;
    const timer = window.setTimeout(() => {
      saveSettingsMutation.mutate();
    }, 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    project?.id,
    isDirty,
    adjustments,
    aiConfig,
    trimStart,
    trimEnd,
    activeDepthResultId,
    presets,
  ]);

  const uploadMediaMutation = useMutation({
    mutationFn: ({ file, replace }: { file: File; replace: boolean }) =>
      uploadProjectMedia(projectId, file, replace),
    onSuccess: () => {
      setLiveJob(null);
      setJobErrorMsg(null);
      void queryClient.invalidateQueries({
        queryKey: ["projects", "detail", projectId],
      });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const importDepthMutation = useMutation({
    mutationFn: ({
      file,
      convention,
    }: {
      file: File;
      convention: DepthConvention;
    }) => importProjectDepthMap(projectId, file, convention),
    onSuccess: (createdDepth) => {
      setImportDepthOpen(false);
      setUseDevFixtureDepth(false);
      setActiveDepthResultId(createdDepth.id, false);
      setViewMode("split");
      void queryClient.invalidateQueries({
        queryKey: ["projects", "detail", projectId],
      });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const startDepthJobMutation = useMutation({
    mutationFn: (input: StartDepthJobInput) =>
      startProjectDepthJob(projectId, input),
    onMutate: () => {
      setJobErrorMsg(null);
    },
    onSuccess: (createdJob) => {
      setRetryPrompt(null);
      setLiveJob(createdJob);
      attachJobProgressStream(createdJob.id);
      void queryClient.invalidateQueries({
        queryKey: ["projects", "detail", projectId],
      });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setJobErrorMsg(err.message);
        if (err.suggestedRetry) {
          setRetryPrompt({
            errorCode: err.code,
            errorMessage: err.message,
            suggestedRetry: err.suggestedRetry,
          });
        }
      } else {
        setJobErrorMsg("Failed to start depth inference job.");
      }
    },
  });

  const cancelJobMutation = useMutation({
    mutationFn: (jobId: string) => cancelProcessingJob(jobId),
    onSuccess: (updatedJob) => {
      setLiveJob(updatedJob);
      if (updatedJob.status === "cancelled") {
        sseUnsubRef.current?.();
        sseUnsubRef.current = null;
        void queryClient.invalidateQueries({
          queryKey: ["projects", "detail", projectId],
        });
      }
    },
  });

  const handleGenerateDepth = useCallback(() => {
    if (!sourceAsset) return;
    const colorizePreview =
      adjustments.colormap !== "grayscale" &&
      adjustments.colormap !== "grayscale-inverted"
        ? adjustments.colormap
        : null;
    startDepthJobMutation.mutate({
      media_asset_id: sourceAsset.id,
      model_id: aiConfig.selected_model_id,
      process_res: aiConfig.process_res,
      device: aiConfig.preferred_device,
      percentile_low: 1.0,
      percentile_high: 99.0,
      colorize_preview_colormap: colorizePreview,
      fps_mode: aiConfig.video_fps_mode,
      stabilization_mode: aiConfig.stabilization_mode,
      temporal_smoothing: aiConfig.temporal_smoothing,
      trim_start: trimStart,
      trim_end: trimEnd > 0 ? trimEnd : null,
      force_recompute: false,
    });
  }, [
    sourceAsset,
    adjustments.colormap,
    aiConfig,
    trimStart,
    trimEnd,
    startDepthJobMutation,
  ]);

  const handleConfirmConsentRetry = useCallback(
    (retry: SuggestedRetry) => {
      // Only update user settings AFTER explicit confirmation in InferenceRetryDialog
      setAiConfig({
        selected_model_id: retry.model_id,
        process_res: retry.process_res,
        preferred_device: retry.device,
      });
      startDepthJobMutation.mutate({
        media_asset_id: sourceAsset?.id ?? null,
        model_id: retry.model_id,
        process_res: retry.process_res,
        device: retry.device,
        percentile_low: 1.0,
        percentile_high: 99.0,
        fps_mode: aiConfig.video_fps_mode,
        stabilization_mode: aiConfig.stabilization_mode,
        temporal_smoothing: aiConfig.temporal_smoothing,
        trim_start: trimStart,
        trim_end: trimEnd > 0 ? trimEnd : null,
        force_recompute: false,
      });
    },
    [
      setAiConfig,
      sourceAsset?.id,
      aiConfig.video_fps_mode,
      aiConfig.stabilization_mode,
      aiConfig.temporal_smoothing,
      trimStart,
      trimEnd,
      startDepthJobMutation,
    ]
  );

  const openMediaPicker = useCallback((replace: boolean) => {
    replaceModeRef.current = replace;
    mediaInputRef.current?.click();
  }, []);

  const openDepthPicker = useCallback(() => {
    importDepthMutation.reset();
    setImportDepthOpen(true);
  }, [importDepthMutation]);

  const handleMediaFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    uploadMediaMutation.mutate({ file, replace: replaceModeRef.current });
  };

  const handleDepthFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    importDepthMutation.mutate({ file, convention: "near_white" });
  };

  // Global Editor Keyboard Shortcuts (guarded from interfering with text inputs)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (key === "escape") {
        setShortcutsOpen(false);
        setExportOpen(false);
        setImportDepthOpen(false);
        setArchiveOpen(false);
        setRetryPrompt(null);
        setMobileLeftOpen(false);
        setMobileRightOpen(false);
        return;
      }

      if (mod && key === "s") {
        event.preventDefault();
        triggerSaveNow();
        return;
      }

      if (mod && key === "o") {
        event.preventDefault();
        openMediaPicker(Boolean(sourceAsset));
        return;
      }

      if (mod && key === "e") {
        event.preventDefault();
        setExportOpen(true);
        return;
      }

      if (isEditableElement(event.target)) {
        return;
      }

      if (mod && key === "z" && event.shiftKey) {
        event.preventDefault();
        redo();
        return;
      }

      if (mod && key === "z") {
        event.preventDefault();
        undo();
        return;
      }

      if (mod && key === "y") {
        event.preventDefault();
        redo();
        return;
      }

      if (!mod && !event.altKey && key === "f") {
        event.preventDefault();
        fitToScreen();
        return;
      }

      if (!mod && !event.altKey && event.key === "\\") {
        event.preventDefault();
        const cur = useEditorStore.getState().viewMode;
        setViewMode(cur === "original" ? "depth" : "original");
        return;
      }

      if (
        !mod &&
        !event.altKey &&
        event.code === "Space" &&
        project?.media_type === "video" &&
        sourceAsset
      ) {
        const tag = (event.target as HTMLElement | null)?.tagName.toLowerCase();
        if (tag !== "button" && tag !== "a") {
          event.preventDefault();
          togglePlaying();
        }
        return;
      }

      if (
        !mod &&
        !event.altKey &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        project?.media_type === "video" &&
        sourceAsset
      ) {
        const role = (event.target as HTMLElement | null)?.getAttribute("role");
        if (role !== "slider") {
          event.preventDefault();
          const delta = event.key === "ArrowRight" ? 1 : -1;
          stepFrames(delta);
          if (videoRef.current) {
            const fps = useEditorStore.getState().fps || 30;
            videoRef.current.currentTime = Math.max(
              0,
              videoRef.current.currentTime + delta / fps
            );
          }
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    project?.media_type,
    sourceAsset,
    triggerSaveNow,
    openMediaPicker,
    undo,
    redo,
    fitToScreen,
    setViewMode,
    togglePlaying,
    stepFrames,
  ]);

  if (projectQuery.isLoading) {
    return (
      <div className="flex h-dvh w-screen flex-col items-center justify-center gap-3 bg-z-bg text-z-text-secondary">
        <Loader2 className="h-5 w-5 animate-spin text-z-accent" aria-hidden="true" />
        <p className="font-mono text-xs uppercase tracking-[0.12em]">
          Loading Studio Workspace...
        </p>
      </div>
    );
  }

  if (projectQuery.isError || !project) {
    const isForbidden =
      projectQuery.error instanceof ApiClientError &&
      projectQuery.error.status === 403;
    const isNotFound =
      projectQuery.error instanceof ApiClientError &&
      projectQuery.error.status === 404;

    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-z-bg px-4">
        <div className="w-full max-w-md rounded-lg border border-z-border bg-z-surface p-6 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-z-error" aria-hidden="true" />
          <h1 className="mt-3 font-display text-xl font-medium text-z-text-primary">
            {isForbidden
              ? "Access Denied"
              : isNotFound
                ? "Project Not Found"
                : "Failed to Load Project"}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-z-text-secondary">
            {projectQuery.error instanceof Error
              ? projectQuery.error.message
              : "This project could not be opened."}
          </p>
          <div className="mt-5 flex justify-center">
            <Button variant="primary" size="sm" asChild>
              <Link href="/projects">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to Projects
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const acceptMediaAttr =
    project.media_type === "video"
      ? "video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv"
      : "image/jpeg,image/png,image/webp,image/tiff,image/heic,.jpg,.jpeg,.png,.webp,.tif,.tiff,.heic";

  const uploadErrorMsg =
    uploadMediaMutation.error instanceof ApiClientError
      ? uploadMediaMutation.error.message
      : uploadMediaMutation.error
        ? "Upload failed."
        : importDepthMutation.error instanceof ApiClientError
          ? importDepthMutation.error.message
          : null;

  const isJobRunning =
    activeJob?.status === "queued" || activeJob?.status === "running";

  const leftPanelElement = (
    <EditorLeftPanel
      projectMediaType={project.media_type}
      projectDescription={project.description}
      sourceAsset={sourceAsset}
      depthResults={depthResults}
      processingJobs={processingJobs}
      isUploadingMedia={uploadMediaMutation.isPending}
      isImportingDepth={importDepthMutation.isPending}
      onImportMedia={() => openMediaPicker(false)}
      onReplaceSource={() => openMediaPicker(true)}
      onImportDepthMap={openDepthPicker}
      onOpenArchive={() => setArchiveOpen(true)}
      onUpdateDescription={(description) =>
        updateMetadataMutation.mutate({ description })
      }
    />
  );

  const activeDepthResult =
    depthResults.find((d) => d.id === activeDepthResultId) ??
    (depthResults.length > 0 ? depthResults[depthResults.length - 1] : null);

  const rightPanelElement = (
    <EditorRightInspector
      projectMediaType={project.media_type}
      sourceAsset={sourceAsset}
      hasSourceMedia={Boolean(sourceAsset)}
      activeJob={activeJob}
      isStartingJob={startDepthJobMutation.isPending}
      isCancellingJob={cancelJobMutation.isPending}
      jobErrorMessage={jobErrorMsg}
      onGenerateDepth={handleGenerateDepth}
      onCancelJob={() => {
        if (activeJob) {
          cancelJobMutation.mutate(activeJob.id);
        }
      }}
    />
  );

  const viewportElement = (
    <EditorViewport
      projectMediaType={project.media_type}
      sourceAsset={sourceAsset}
      activeDepthResult={activeDepthResult}
      videoRef={videoRef}
      isUploading={uploadMediaMutation.isPending}
      uploadError={uploadErrorMsg}
      isGeneratingDepth={isJobRunning || startDepthJobMutation.isPending}
      onFileDropped={(file) =>
        uploadMediaMutation.mutate({ file, replace: Boolean(sourceAsset) })
      }
      onImportDepthMap={openDepthPicker}
      onGenerateDepth={handleGenerateDepth}
    />
  );

  const bottomElement = (
    <EditorBottomBar
      projectMediaType={project.media_type}
      projectStatus={isJobRunning ? "processing" : project.status}
      sourceAsset={sourceAsset}
      activeDepthResult={activeDepthResult}
      activeJob={activeJob}
      hasDepthResult={depthResults.length > 0}
      videoRef={videoRef}
    />
  );

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-z-bg text-z-text-primary">
      {/* Hidden Real File Pickers */}
      <input
        ref={mediaInputRef}
        type="file"
        accept={acceptMediaAttr}
        onChange={handleMediaFileChange}
        className="hidden"
        aria-hidden="true"
      />
      <input
        ref={depthInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/tiff,.png,.jpg,.jpeg,.webp,.tif,.tiff"
        onChange={handleDepthFileChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Region 1: Top Bar */}
      <EditorTopBar
        projectName={project.name}
        hasSourceMedia={Boolean(sourceAsset)}
        onRenameProject={(newName) =>
          updateMetadataMutation.mutate({ name: newName })
        }
        onImportMedia={() => openMediaPicker(false)}
        onReplaceSource={() => openMediaPicker(true)}
        onImportDepthMap={openDepthPicker}
        onOpenArchive={() => setArchiveOpen(true)}
        onSaveNow={triggerSaveNow}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onToggleLeftPanel={() => {
          setMobileRightOpen(false);
          setMobileLeftOpen((v) => !v);
        }}
        onToggleRightPanel={() => {
          setMobileLeftOpen(false);
          setMobileRightOpen((v) => !v);
        }}
      />

      {/* Single Active Layout (avoids duplicate <video> elements sharing videoRef) */}
      {isDesktop ? (
        <div className="flex min-h-0 flex-1">
          <Group orientation="horizontal" className="h-full w-full">
            {/* Region 2: Left Media / Presets / History Panel */}
            <Panel
              id="editor-left"
              defaultSize="20%"
              minSize="15%"
              maxSize="32%"
              className="min-w-0"
            >
              {leftPanelElement}
            </Panel>

            <Separator className="w-1 bg-z-border transition-colors hover:bg-z-accent/70 focus-visible:bg-z-accent cursor-col-resize" />

            {/* Regions 3 & 5: Center Viewport + Bottom Region */}
            <Panel id="editor-center" defaultSize="56%" minSize="34%" className="min-w-0">
              {project.media_type === "video" ? (
                <Group orientation="vertical" className="h-full w-full">
                  <Panel id="editor-video-viewport" defaultSize="72%" minSize="45%">
                    {viewportElement}
                  </Panel>
                  <Separator className="h-1 bg-z-border transition-colors hover:bg-z-accent/70 focus-visible:bg-z-accent cursor-row-resize" />
                  <Panel
                    id="editor-video-timeline"
                    defaultSize="28%"
                    minSize="20%"
                    maxSize="45%"
                  >
                    {bottomElement}
                  </Panel>
                </Group>
              ) : (
                <div className="flex h-full flex-col">
                  <div className="min-h-0 flex-1">{viewportElement}</div>
                  {bottomElement}
                </div>
              )}
            </Panel>

            <Separator className="w-1 bg-z-border transition-colors hover:bg-z-accent/70 focus-visible:bg-z-accent cursor-col-resize" />

            {/* Region 4: Right Collapsible Inspector */}
            <Panel
              id="editor-right"
              defaultSize="24%"
              minSize="18%"
              maxSize="36%"
              className="min-w-0"
            >
              {rightPanelElement}
            </Panel>
          </Group>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">{viewportElement}</div>
          <div
            className={
              project.media_type === "video" ? "h-44 shrink-0" : "shrink-0"
            }
          >
            {bottomElement}
          </div>
        </div>
      )}

      {/* Mobile Left Drawer */}
      {mobileLeftOpen ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Media panel drawer"
        >
          <div
            onClick={() => setMobileLeftOpen(false)}
            className="fixed inset-0 bg-z-bg/80"
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-z-border bg-z-surface shadow-2xl">
            <div className="flex h-11 items-center justify-between border-b border-z-border px-3">
              <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary">
                Media &amp; Presets
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setMobileLeftOpen(false)}
                aria-label="Close media panel"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="min-h-0 flex-1">{leftPanelElement}</div>
          </div>
        </div>
      ) : null}

      {/* Mobile Right Drawer */}
      {mobileRightOpen ? (
        <div
          className="fixed inset-0 z-50 flex justify-end lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Inspector panel drawer"
        >
          <div
            onClick={() => setMobileRightOpen(false)}
            className="fixed inset-0 bg-z-bg/80"
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full w-80 max-w-[90vw] flex-col border-l border-z-border bg-z-surface shadow-2xl">
            <div className="flex h-11 items-center justify-between border-b border-z-border px-3">
              <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary">
                Inspector
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setMobileRightOpen(false)}
                aria-label="Close inspector panel"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="min-h-0 flex-1">{rightPanelElement}</div>
          </div>
        </div>
      ) : null}

      {/* Editor Dialogs */}
      <ShortcutsDialog
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
      <ExportDialog
        open={exportOpen}
        projectId={project.id}
        projectName={project.name}
        mediaType={project.media_type}
        sourceWidth={sourceAsset?.width ?? null}
        sourceHeight={sourceAsset?.height ?? null}
        sourceDuration={sourceAsset?.duration_seconds ?? null}
        sourceFps={sourceAsset?.fps ?? null}
        hasAudio={Boolean(sourceAsset?.has_audio)}
        activeDepthResultId={activeDepthResultId}
        hasDepthResult={depthResults.length > 0}
        onClose={() => setExportOpen(false)}
      />
      <ImportDepthDialog
        open={importDepthOpen}
        isImporting={importDepthMutation.isPending}
        errorMessage={
          importDepthMutation.error instanceof ApiClientError
            ? importDepthMutation.error.message
            : importDepthMutation.error
              ? "Failed to import depth map."
              : null
        }
        onImport={(file, convention) =>
          importDepthMutation.mutate({ file, convention })
        }
        onClose={() => setImportDepthOpen(false)}
      />
      <ProjectArchiveDialog
        open={archiveOpen}
        projectId={project.id}
        projectName={project.name}
        hasDepthResult={depthResults.length > 0}
        onClose={() => setArchiveOpen(false)}
      />
      <InferenceRetryDialog
        open={Boolean(retryPrompt)}
        errorCode={retryPrompt?.errorCode ?? null}
        errorMessage={retryPrompt?.errorMessage ?? null}
        suggestedRetry={retryPrompt?.suggestedRetry ?? null}
        isRetrying={startDepthJobMutation.isPending}
        onConfirmRetry={handleConfirmConsentRetry}
        onClose={() => setRetryPrompt(null)}
      />
    </div>
  );
}
