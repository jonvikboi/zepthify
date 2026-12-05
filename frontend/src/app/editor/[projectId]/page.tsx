"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Film,
  ImageIcon,
  Loader2,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { BrandMark } from "@/components/ui/brand-mark";
import { Button } from "@/components/ui/button";
import { WorkspaceGuard } from "@/components/workspace/workspace-guard";
import { ApiClientError, fetchProjectDetail } from "@/lib/api/client";

function ProjectEditorShellContent() {
  const params = useParams<{ projectId: string }>();
  const projectId = typeof params.projectId === "string" ? params.projectId : "";

  const projectQuery = useQuery({
    queryKey: ["projects", "detail", projectId],
    queryFn: () => fetchProjectDetail(projectId),
    enabled: Boolean(projectId),
    retry: false,
  });

  if (projectQuery.isLoading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-z-bg text-z-text-secondary">
        <Loader2 className="h-5 w-5 animate-spin text-z-accent" aria-hidden="true" />
        <p className="font-mono text-xs uppercase tracking-[0.12em]">
          Loading Project Workspace...
        </p>
      </div>
    );
  }

  if (projectQuery.isError || !projectQuery.data) {
    const isForbidden =
      projectQuery.error instanceof ApiClientError &&
      projectQuery.error.status === 403;
    const isNotFound =
      projectQuery.error instanceof ApiClientError &&
      projectQuery.error.status === 404;

    return (
      <div className="flex min-h-screen items-center justify-center bg-z-bg px-4">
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
              : "This project could not be loaded."}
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

  const project = projectQuery.data;
  const settings = project.editor_settings;

  return (
    <div className="flex min-h-screen flex-col bg-z-bg text-z-text-primary">
      <header className="flex h-14 items-center justify-between border-b border-z-border bg-z-surface px-4 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/projects"
            className="inline-flex items-center gap-1.5 rounded border border-z-border bg-z-bg px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-z-text-secondary transition-colors hover:border-z-border-strong hover:text-z-text-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Projects
          </Link>
          <span aria-hidden="true" className="text-z-border">/</span>
          <div className="flex items-center gap-2 min-w-0">
            {project.media_type === "video" ? (
              <Film className="h-4 w-4 shrink-0 text-z-accent" aria-hidden="true" />
            ) : (
              <ImageIcon className="h-4 w-4 shrink-0 text-z-accent" aria-hidden="true" />
            )}
            <h1 className="truncate font-display text-sm font-medium text-z-text-primary sm:text-base">
              {project.name}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Badge variant="default">{project.media_type}</Badge>
          <Badge variant={project.status === "completed" ? "accent" : "outline"}>
            {project.status}
          </Badge>
          <BrandMark showWordmark={false} className="hidden sm:inline-flex" />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-6 px-4 py-10 sm:px-6">
        <div className="rounded-lg border border-z-border bg-z-surface p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-z-border pb-5">
            <div className="space-y-1">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-z-accent">
                PROTECTED EDITOR SHELL · SQLITE VERIFIED
              </p>
              <h2 className="font-display text-2xl font-medium tracking-[-0.02em] text-z-text-primary">
                {project.name}
              </h2>
              {project.description ? (
                <p className="text-sm text-z-text-secondary">
                  {project.description}
                </p>
              ) : null}
            </div>
            <Badge variant="placeholder">ID: {project.id.slice(0, 8)}</Badge>
          </div>

          <div className="mt-6 grid gap-6 md:grid-cols-2">
            <div className="space-y-3 rounded-md border border-z-border bg-z-bg p-5">
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary">
                <SlidersHorizontal className="h-3.5 w-3.5 text-z-accent" aria-hidden="true" />
                Persisted Editor Settings
              </div>
              {settings ? (
                <dl className="grid grid-cols-2 gap-2.5 font-mono text-xs tabular-nums">
                  <div className="rounded border border-z-border bg-z-surface p-2.5">
                    <dt className="text-[10px] text-z-text-muted">MODEL</dt>
                    <dd className="mt-0.5 truncate text-z-text-primary">
                      {settings.selected_model_id.replace("depth-anything/", "")}
                    </dd>
                  </div>
                  <div className="rounded border border-z-border bg-z-surface p-2.5">
                    <dt className="text-[10px] text-z-text-muted">PROCESS RES</dt>
                    <dd className="mt-0.5 text-z-text-primary">{settings.process_res}px</dd>
                  </div>
                  <div className="rounded border border-z-border bg-z-surface p-2.5">
                    <dt className="text-[10px] text-z-text-muted">COLORMAP</dt>
                    <dd className="mt-0.5 uppercase text-z-accent">{settings.colormap}</dd>
                  </div>
                  <div className="rounded border border-z-border bg-z-surface p-2.5">
                    <dt className="text-[10px] text-z-text-muted">NEAR / FAR</dt>
                    <dd className="mt-0.5 text-z-text-primary">
                      {settings.near_clip.toFixed(2)} – {settings.far_clip.toFixed(2)}
                    </dd>
                  </div>
                </dl>
              ) : null}
            </div>

            <div className="flex flex-col justify-between gap-4 rounded-md border border-dashed border-z-border bg-z-bg p-5">
              <div className="space-y-2">
                <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-muted">
                  NEXT MILESTONE
                </p>
                <p className="text-sm leading-relaxed text-z-text-secondary">
                  Media upload, Depth Anything 3 local CUDA inference jobs, and the dockable 2D Canvas grading inspector will mount inside this verified project route in the upcoming editor phase.
                </p>
              </div>
              <Button variant="secondary" size="sm" asChild className="self-start">
                <Link href="/projects">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Return to Dashboard
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function ProjectEditorPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-z-bg font-mono text-xs uppercase tracking-[0.12em] text-z-text-secondary">
          Loading Project Workspace...
        </div>
      }
    >
      <WorkspaceGuard>
        {() => <ProjectEditorShellContent />}
      </WorkspaceGuard>
    </Suspense>
  );
}
