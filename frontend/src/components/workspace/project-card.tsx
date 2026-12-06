"use client";

import Link from "next/link";
import {
  Archive,
  ArrowUpRight,
  Copy,
  Film,
  ImageIcon,
  Pencil,
  Star,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { getProjectArchiveDownloadUrl, resolveApiAssetUrl } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import type { ProjectRead, ProjectStatus } from "@/types/api";

const STATUS_META: Record<
  ProjectStatus,
  { label: string; badgeVariant: "default" | "accent" | "outline" | "error"; dotClass: string }
> = {
  draft: {
    label: "Draft",
    badgeVariant: "default",
    dotClass: "bg-z-text-muted",
  },
  processing: {
    label: "Processing",
    badgeVariant: "outline",
    dotClass: "bg-amber-400",
  },
  completed: {
    label: "Completed",
    badgeVariant: "accent",
    dotClass: "bg-z-accent",
  },
  failed: {
    label: "Failed",
    badgeVariant: "error",
    dotClass: "bg-z-error",
  },
};

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

interface ProjectThumbnailProps {
  project: ProjectRead;
  compact?: boolean;
}

function ProjectThumbnail({ project, compact = false }: ProjectThumbnailProps) {
  const thumbUrl = resolveApiAssetUrl(project.thumbnail_url);
  if (thumbUrl) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={thumbUrl}
        alt={`${project.name} thumbnail`}
        className="h-full w-full object-cover"
      />
    );
  }

  const isVideo = project.media_type === "video";
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-z-bg">
      {/* Subtle monochrome depth-plane preview placeholder */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-[#27272A]/45 via-[#111113] to-[#080809]"
      />
      <div
        aria-hidden="true"
        className="z-editorial-grid absolute inset-0 opacity-35"
      />
      <div className="relative z-10 flex flex-col items-center gap-1.5 text-z-text-muted">
        {isVideo ? (
          <Film className={compact ? "h-4 w-4" : "h-6 w-6"} aria-hidden="true" />
        ) : (
          <ImageIcon className={compact ? "h-4 w-4" : "h-6 w-6"} aria-hidden="true" />
        )}
        {!compact ? (
          <span className="font-mono text-[10px] uppercase tracking-[0.14em]">
            {isVideo ? "VIDEO DEPTH · EMPTY" : "IMAGE DEPTH · EMPTY"}
          </span>
        ) : null}
      </div>
    </div>
  );
}

interface ProjectItemProps {
  project: ProjectRead;
  viewMode: "grid" | "list";
  onToggleFavourite: (project: ProjectRead) => void;
  onRename: (project: ProjectRead) => void;
  onDuplicate: (project: ProjectRead) => void;
  onDelete: (project: ProjectRead) => void;
}

export function ProjectItem({
  project,
  viewMode,
  onToggleFavourite,
  onRename,
  onDuplicate,
  onDelete,
}: ProjectItemProps) {
  const statusInfo = STATUS_META[project.status];
  const editorHref = `/editor/${project.id}`;

  if (viewMode === "list") {
    return (
      <article className="group flex flex-col gap-3 rounded-lg border border-z-border bg-z-surface p-3 transition-colors hover:border-z-border-strong sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          <Link
            href={editorHref}
            className="h-12 w-20 shrink-0 overflow-hidden rounded border border-z-border"
            aria-label={`Open ${project.name} in editor`}
          >
            <ProjectThumbnail project={project} compact />
          </Link>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={editorHref}
                className="truncate font-display text-sm font-medium text-z-text-primary transition-colors hover:text-z-accent"
              >
                {project.name}
              </Link>
              <Badge variant={statusInfo.badgeVariant}>
                <span
                  aria-hidden="true"
                  className={cn("h-1.5 w-1.5 rounded-full", statusInfo.dotClass)}
                />
                {statusInfo.label}
              </Badge>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2.5 font-mono text-[11px] text-z-text-muted tabular-nums">
              <span className="uppercase">{project.media_type}</span>
              <span aria-hidden="true">&bull;</span>
              <span>Modified {formatDate(project.updated_at)}</span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
          <button
            type="button"
            onClick={() => onToggleFavourite(project)}
            aria-label={
              project.is_favourite
                ? `Remove ${project.name} from favourites`
                : `Add ${project.name} to favourites`
            }
            aria-pressed={project.is_favourite}
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded border border-transparent transition-colors hover:bg-z-elevated cursor-pointer",
              project.is_favourite
                ? "text-z-accent"
                : "text-z-text-muted hover:text-z-text-primary"
            )}
          >
            <Star
              className="h-3.5 w-3.5"
              fill={project.is_favourite ? "currentColor" : "none"}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={() => onRename(project)}
            aria-label={`Rename ${project.name}`}
            className="flex h-8 w-8 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <a
            href={getProjectArchiveDownloadUrl(project.id)}
            download={`${project.name}.zepth.zip`}
            aria-label={`Export archive for ${project.name}`}
            title="Export Project Archive (.zepth.zip)"
            className="flex h-8 w-8 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={() => onDuplicate(project)}
            aria-label={`Duplicate ${project.name}`}
            className="flex h-8 w-8 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(project)}
            aria-label={`Delete ${project.name}`}
            className="flex h-8 w-8 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-error/15 hover:text-z-error cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <Link
            href={editorHref}
            className="ml-1 inline-flex h-8 items-center gap-1 rounded border border-z-border bg-z-bg px-2.5 font-mono text-[11px] uppercase tracking-[0.06em] text-z-text-primary transition-colors hover:border-z-accent hover:text-z-accent"
          >
            Open
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>
      </article>
    );
  }

  return (
    <article className="group flex flex-col overflow-hidden rounded-lg border border-z-border bg-z-surface transition-colors hover:border-z-border-strong">
      {/* Preview Area */}
      <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-z-border">
        <Link
          href={editorHref}
          className="block h-full w-full"
          aria-label={`Open ${project.name} in editor`}
        >
          <ProjectThumbnail project={project} />
        </Link>

        {/* Top-left Media Type */}
        <div className="pointer-events-none absolute left-3 top-3">
          <Badge variant="placeholder">{project.media_type}</Badge>
        </div>

        {/* Top-right Favourite Star */}
        <button
          type="button"
          onClick={() => onToggleFavourite(project)}
          aria-label={
            project.is_favourite
              ? `Remove ${project.name} from favourites`
              : `Add ${project.name} to favourites`
          }
          aria-pressed={project.is_favourite}
          className={cn(
            "absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded border bg-z-bg/90 transition-colors cursor-pointer",
            project.is_favourite
              ? "border-z-accent/50 text-z-accent"
              : "border-z-border text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
          )}
        >
          <Star
            className="h-3.5 w-3.5"
            fill={project.is_favourite ? "currentColor" : "none"}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Metadata & Actions */}
      <div className="flex flex-1 flex-col justify-between gap-4 p-4">
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <Link
              href={editorHref}
              className="line-clamp-1 font-display text-base font-medium tracking-[-0.01em] text-z-text-primary transition-colors hover:text-z-accent"
            >
              {project.name}
            </Link>
            <Badge variant={statusInfo.badgeVariant} className="shrink-0">
              <span
                aria-hidden="true"
                className={cn("h-1.5 w-1.5 rounded-full", statusInfo.dotClass)}
              />
              {statusInfo.label}
            </Badge>
          </div>

          {project.description ? (
            <p className="line-clamp-2 text-xs leading-relaxed text-z-text-secondary">
              {project.description}
            </p>
          ) : null}

          <p className="font-mono text-[11px] text-z-text-muted tabular-nums">
            Updated {formatDate(project.updated_at)}
          </p>
        </div>

        <div className="flex items-center justify-between border-t border-z-border pt-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onRename(project)}
              aria-label={`Rename ${project.name}`}
              title="Rename"
              className="flex h-7 w-7 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <a
              href={getProjectArchiveDownloadUrl(project.id)}
              download={`${project.name}.zepth.zip`}
              aria-label={`Export archive for ${project.name}`}
              title="Export Project Archive (.zepth.zip)"
              className="flex h-7 w-7 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => onDuplicate(project)}
              aria-label={`Duplicate ${project.name}`}
              title="Duplicate"
              className="flex h-7 w-7 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(project)}
              aria-label={`Delete ${project.name}`}
              title="Delete"
              className="flex h-7 w-7 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-error/15 hover:text-z-error cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <Link
            href={editorHref}
            className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.08em] text-z-text-primary transition-colors hover:text-z-accent"
          >
            Open Editor
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}
