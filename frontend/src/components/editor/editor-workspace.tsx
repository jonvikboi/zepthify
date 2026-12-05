"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, Loader2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { EditorBottomBar } from "@/components/editor/editor-bottom-bar";
import { ExportDialog, ShortcutsDialog } from "@/components/editor/editor-dialogs";
import { EditorLeftPanel } from "@/components/editor/editor-left-panel";
import { EditorRightInspector } from "@/components/editor/editor-right-inspector";
import { EditorTopBar } from "@/components/editor/editor-top-bar";
import { EditorViewport } from "@/components/editor/editor-viewport";
import { Button } from "@/components/ui/button";
import {
  ApiClientError,
  fetchProjectDetail,
  importProjectDepthMap,
  saveEditorSettings,
  updateProject,
  uploadProjectMedia,
} from "@/lib/api/client";
import { useEditorStore } from "@/stores/editor-store";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  return target.isContentEditable;
}

export function EditorWorkspace({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const depthInputRef = useRef<HTMLInputElement | null>(null);
  const replaceModeRef = useRef(false);

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [mobileLeftOpen, setMobileLeftOpen] = useState(false);
  const [mobileRightOpen, setMobileRightOpen] = useState(false);

  // Zustand store selectors & actions
  const adjustments = useEditorStore((s) => s.adjustments);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const presets = useEditorStore((s) => s.presets);
  const isDirty = useEditorStore((s) => s.isDirty);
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

  // Hydrate Zustand store once server project detail loads
  useEffect(() => {
    if (!project) return;
    const latestDepthId =
      project.depth_results.length > 0
        ? project.depth_results[project.depth_results.length - 1].id
        : null;
    hydrateFromServer(project.id, project.editor_settings, latestDepthId);
  }, [project, hydrateFromServer]);

  const renameMutation = useMutation({
    mutationFn: (name: string) => updateProject(projectId, { name }),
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
  }, [project?.id, isDirty, adjustments, aiConfig, presets]);

  const uploadMediaMutation = useMutation({
    mutationFn: ({ file, replace }: { file: File; replace: boolean }) =>
      uploadProjectMedia(projectId, file, replace),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["projects", "detail", projectId],
      });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const importDepthMutation = useMutation({
    mutationFn: (file: File) => importProjectDepthMap(projectId, file),
    onSuccess: (createdDepth) => {
      setUseDevFixtureDepth(false);
      setActiveDepthResultId(createdDepth.id);
      setViewMode("split");
      void queryClient.invalidateQueries({
        queryKey: ["projects", "detail", projectId],
      });
    },
  });

  const openMediaPicker = useCallback((replace: boolean) => {
    replaceModeRef.current = replace;
    mediaInputRef.current?.click();
  }, []);

  const openDepthPicker = useCallback(() => {
    depthInputRef.current?.click();
  }, []);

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
    importDepthMutation.mutate(file);
  };

  // Global Editor Keyboard Shortcuts (guarded from interfering with text inputs)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (key === "escape") {
        setShortcutsOpen(false);
        setExportOpen(false);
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

      if (
        !mod &&
        !event.altKey &&
        event.code === "Space" &&
        project?.media_type === "video" &&
        sourceAsset
      ) {
        // Avoid hijacking Space when a button or slider is focused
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

  const leftPanelElement = (
    <EditorLeftPanel
      projectMediaType={project.media_type}
      sourceAsset={sourceAsset}
      depthResults={depthResults}
      processingJobs={processingJobs}
      isUploadingMedia={uploadMediaMutation.isPending}
      isImportingDepth={importDepthMutation.isPending}
      onImportMedia={() => openMediaPicker(false)}
      onReplaceSource={() => openMediaPicker(true)}
      onImportDepthMap={openDepthPicker}
    />
  );

  const rightPanelElement = <EditorRightInspector />;

  const viewportElement = (
    <EditorViewport
      projectMediaType={project.media_type}
      sourceAsset={sourceAsset}
      videoRef={videoRef}
      isUploading={uploadMediaMutation.isPending}
      uploadError={uploadErrorMsg}
      onFileDropped={(file) =>
        uploadMediaMutation.mutate({ file, replace: Boolean(sourceAsset) })
      }
      onImportDepthMap={openDepthPicker}
    />
  );

  const bottomElement = (
    <EditorBottomBar
      projectMediaType={project.media_type}
      projectStatus={project.status}
      sourceAsset={sourceAsset}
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
        onRenameProject={(newName) => renameMutation.mutate(newName)}
        onImportMedia={() => openMediaPicker(false)}
        onReplaceSource={() => openMediaPicker(true)}
        onImportDepthMap={openDepthPicker}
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

      {/* Desktop Resizable 5-Region Studio Layout */}
      <div className="hidden min-h-0 flex-1 lg:flex">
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

      {/* Tablet / Mobile Layout with Slide-Over Side Drawers */}
      <div className="flex min-h-0 flex-1 flex-col lg:hidden">
        <div className="min-h-0 flex-1">{viewportElement}</div>
        <div
          className={
            project.media_type === "video" ? "h-44 shrink-0" : "shrink-0"
          }
        >
          {bottomElement}
        </div>
      </div>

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
        projectName={project.name}
        mediaType={project.media_type}
        hasDepthResult={depthResults.length > 0}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}
