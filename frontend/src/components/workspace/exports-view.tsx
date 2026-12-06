"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  FileArchive,
  FileCode2,
  Film,
  ImageIcon,
  Loader2,
  Search,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  ApiClientError,
  deleteExportRecord,
  fetchExports,
  getExportDownloadUrl,
  getExportMetadataDownloadUrl,
  getExportThumbnailUrl,
} from "@/lib/api/client";
import type { ExportRecordRead } from "@/types/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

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

const FORMAT_LABELS: Record<string, string> = {
  png_16bit: "16-Bit Grayscale PNG",
  png_gray8: "8-Bit Grayscale PNG",
  png_color: "Colorized PNG",
  png_8bit: "8-Bit PNG",
  tiff_16bit: "16-Bit TIFF",
  jpeg: "JPEG",
  npy_float32: "Raw Float32 .npy",
  mp4_h264: "MP4 (H.264)",
  webm_vp9: "WebM (VP9)",
  png_sequence_zip: "PNG Sequence ZIP",
};

type ExportCategoryFilter = "all" | "image" | "video" | "raw";

export function ExportsView() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<ExportCategoryFilter>("all");
  const [deletingExport, setDeletingExport] = useState<ExportRecordRead | null>(
    null
  );

  const exportsQuery = useQuery({
    queryKey: ["exports"],
    queryFn: fetchExports,
  });

  const deleteMutation = useMutation({
    mutationFn: (exportId: string) => deleteExportRecord(exportId),
    onSuccess: () => {
      setDeletingExport(null);
      void queryClient.invalidateQueries({ queryKey: ["exports"] });
      void queryClient.invalidateQueries({ queryKey: ["settings", "storage"] });
    },
  });

  const filteredItems = useMemo(() => {
    const items = exportsQuery.data?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (q) {
        const hay = `${item.filename} ${item.project_name ?? ""} ${item.export_format}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const isVideo =
        item.export_format === "mp4_h264" ||
        item.export_format === "webm_vp9" ||
        item.export_format === "png_sequence_zip";
      const isRaw = item.export_format === "npy_float32";
      if (category === "video" && !isVideo) return false;
      if (category === "raw" && !isRaw) return false;
      if (category === "image" && (isVideo || isRaw)) return false;
      return true;
    });
  }, [exportsQuery.data?.items, search, category]);

  const totalBytes = useMemo(
    () =>
      (exportsQuery.data?.items ?? []).reduce(
        (acc, item) => acc + item.file_size_bytes,
        0
      ),
    [exportsQuery.data?.items]
  );

  return (
    <section className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-z-border pb-6 sm:flex-row sm:items-end">
        <div className="space-y-1.5">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-z-accent">
            WORKSPACE / DELIVERABLES
          </p>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.03em] text-z-text-primary sm:text-3xl">
            Exports
          </h1>
          <p className="text-sm text-z-text-secondary">
            High-precision 8/16-bit PNGs, colorized depth maps, JPEGs, raw float32 NumPy predictions, MP4/WebM videos, and frame sequences.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs text-z-text-secondary tabular-nums">
          <Badge variant="default">
            {exportsQuery.data?.total ?? 0} Deliverables
          </Badge>
          <Badge variant="outline">{formatBytes(totalBytes)}</Badge>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col gap-3 rounded-lg border border-z-border bg-z-surface p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-z-text-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search exports by filename, project, or format..."
            aria-label="Search exports"
            className="h-9 w-full rounded-md border border-z-border bg-z-bg pl-9 pr-3 text-sm text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "All" },
              { id: "image", label: "Visual Images" },
              { id: "video", label: "Video / ZIP" },
              { id: "raw", label: "Raw Float32" },
            ] as const
          ).map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(tab.id)}
                className={`h-8 rounded-md border px-3 font-mono text-[11px] uppercase transition-colors cursor-pointer ${
                  active
                    ? "border-z-accent bg-z-elevated text-z-accent"
                    : "border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Content */}
      {exportsQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-60 animate-pulse rounded-lg border border-z-border bg-z-surface"
            />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-z-border bg-z-surface/50 px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-z-border bg-z-bg text-z-text-muted">
            <Download className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="font-display text-lg font-medium text-z-text-primary">
            {(exportsQuery.data?.total ?? 0) === 0
              ? "No exports generated yet"
              : "No exports match your filter"}
          </h2>
          <p className="max-w-md text-xs leading-relaxed text-z-text-secondary">
            Open any image or video project in the studio editor and press{" "}
            <kbd className="rounded border border-z-border bg-z-bg px-1.5 py-0.5 font-mono text-[10px] text-z-accent">
              Ctrl + E
            </kbd>{" "}
            to export deliverables.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((exp) => {
            const isVideo =
              exp.export_format === "mp4_h264" ||
              exp.export_format === "webm_vp9";
            const isZip = exp.export_format === "png_sequence_zip";
            const isRaw = exp.export_format === "npy_float32";
            const thumbUrl = exp.has_thumbnail
              ? getExportThumbnailUrl(exp.id)
              : null;

            return (
              <article
                key={exp.id}
                className="flex flex-col overflow-hidden rounded-lg border border-z-border bg-z-surface transition-colors hover:border-z-border-strong"
              >
                {/* Thumbnail Preview */}
                <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-z-border bg-z-bg">
                  {thumbUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={thumbUrl}
                      alt={`${exp.filename} preview`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-z-text-muted">
                      {isVideo ? (
                        <Film className="h-6 w-6" aria-hidden="true" />
                      ) : isZip ? (
                        <FileArchive className="h-6 w-6" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="h-6 w-6" aria-hidden="true" />
                      )}
                      <span className="font-mono text-[10px] uppercase tracking-[0.12em]">
                        {FORMAT_LABELS[exp.export_format] ?? exp.export_format}
                      </span>
                    </div>
                  )}

                  <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap gap-1.5">
                    <Badge variant={isRaw ? "outline" : "accent"}>
                      {FORMAT_LABELS[exp.export_format] ?? exp.export_format}
                    </Badge>
                  </div>
                </div>

                {/* Metadata & Actions */}
                <div className="flex flex-1 flex-col justify-between gap-4 p-4">
                  <div className="space-y-1.5">
                    <p
                      title={exp.filename}
                      className="truncate font-display text-sm font-medium text-z-text-primary"
                    >
                      {exp.filename}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-z-text-secondary tabular-nums">
                      <span>{formatBytes(exp.file_size_bytes)}</span>
                      {exp.width && exp.height ? (
                        <>
                          <span aria-hidden="true">&bull;</span>
                          <span>
                            {exp.width}×{exp.height}
                          </span>
                        </>
                      ) : null}
                      {exp.duration_seconds ? (
                        <>
                          <span aria-hidden="true">&bull;</span>
                          <span>{exp.duration_seconds.toFixed(1)}s</span>
                        </>
                      ) : null}
                    </div>
                    <p className="font-mono text-[10px] text-z-text-muted tabular-nums">
                      Created {formatDate(exp.created_at)}
                    </p>
                    {exp.project_name ? (
                      <Link
                        href={`/editor/${exp.project_id}`}
                        className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.08em] text-z-text-secondary hover:text-z-accent"
                      >
                        Project: {exp.project_name}
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-z-border pt-3">
                    <div className="flex items-center gap-1.5">
                      <Button variant="primary" size="sm" asChild>
                        <a
                          href={getExportDownloadUrl(exp.id)}
                          download={exp.filename}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          Download
                        </a>
                      </Button>

                      {exp.has_metadata ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          asChild
                          title="Download companion metadata JSON"
                        >
                          <a
                            href={getExportMetadataDownloadUrl(exp.id)}
                            download={`${exp.filename}.metadata.json`}
                          >
                            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                            JSON
                          </a>
                        </Button>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        deleteMutation.reset();
                        setDeletingExport(exp);
                      }}
                      aria-label={`Delete export ${exp.filename}`}
                      title="Delete export"
                      className="flex h-8 w-8 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-error/15 hover:text-z-error cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingExport)}
        onClose={() => setDeletingExport(null)}
        eyebrow="CONFIRM DELETE"
        title="Delete Export Deliverable?"
        description="Removes this exported file from local storage. Your project, source media, and cached depth maps remain untouched."
      >
        <div className="space-y-4">
          {deletingExport ? (
            <div className="rounded border border-z-border bg-z-bg p-3 font-mono text-xs text-z-text-primary">
              {deletingExport.filename} ({formatBytes(deletingExport.file_size_bytes)})
            </div>
          ) : null}

          {deleteMutation.isError ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded border border-z-error/40 bg-z-error/10 p-3 text-xs text-z-error"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {deleteMutation.error instanceof ApiClientError
                  ? deleteMutation.error.message
                  : "Failed to delete export."}
              </span>
            </div>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-z-border pt-4">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDeletingExport(null)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={deleteMutation.isPending || !deletingExport}
              onClick={() => {
                if (deletingExport) {
                  deleteMutation.mutate(deletingExport.id);
                }
              }}
              className="bg-z-error text-white hover:bg-z-error/90"
            >
              {deleteMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete Export
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
