"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUpRight,
  Cpu,
  Download,
  Film,
  FolderOpen,
  ImageIcon,
  LayoutGrid,
  List,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ProjectItem } from "@/components/workspace/project-card";
import {
  CreateProjectDialog,
  DeleteProjectDialog,
  RenameProjectDialog,
} from "@/components/workspace/project-dialogs";
import { WorkspaceGuard } from "@/components/workspace/workspace-guard";
import {
  WorkspaceSidebar,
  type WorkspaceSection,
} from "@/components/workspace/workspace-sidebar";
import { useLogout } from "@/hooks/use-auth";
import {
  ApiClientError,
  createProject,
  deleteProject,
  duplicateProject,
  fetchBackendHealth,
  fetchExports,
  fetchProjects,
  getExportDownloadUrl,
  updateProject,
} from "@/lib/api/client";
import { cn } from "@/lib/utils";
import type {
  ProjectMediaType,
  ProjectRead,
  ProjectSortBy,
  ProjectSortOrder,
  ProjectStatus,
  UserRead,
} from "@/types/api";

type SortPreset =
  | "updated_desc"
  | "created_desc"
  | "created_asc"
  | "name_asc"
  | "name_desc";

const SORT_PRESET_MAP: Record<
  SortPreset,
  { sort_by: ProjectSortBy; sort_order: ProjectSortOrder; label: string }
> = {
  updated_desc: {
    sort_by: "updated_at",
    sort_order: "desc",
    label: "Last Modified",
  },
  created_desc: {
    sort_by: "created_at",
    sort_order: "desc",
    label: "Created (Newest)",
  },
  created_asc: {
    sort_by: "created_at",
    sort_order: "asc",
    label: "Created (Oldest)",
  },
  name_asc: {
    sort_by: "name",
    sort_order: "asc",
    label: "Name (A–Z)",
  },
  name_desc: {
    sort_by: "name",
    sort_order: "desc",
    label: "Name (Z–A)",
  },
};

function ProjectsDashboardContent({ user }: { user: UserRead }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const logoutMutation = useLogout();

  const [activeSection, setActiveSection] =
    useState<WorkspaceSection>("projects");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Query filter / sort / view state
  const [search, setSearch] = useState("");
  const [mediaFilter, setMediaFilter] = useState<"all" | ProjectMediaType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | ProjectStatus>("all");
  const [sortPreset, setSortPreset] = useState<SortPreset>("updated_desc");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  // Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createDefaultType, setCreateDefaultType] =
    useState<ProjectMediaType>("image");
  const [renamingProject, setRenamingProject] = useState<ProjectRead | null>(
    null
  );
  const [deletingProject, setDeletingProject] = useState<ProjectRead | null>(
    null
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const effectiveSort =
    activeSection === "recent"
      ? { sort_by: "updated_at" as const, sort_order: "desc" as const }
      : SORT_PRESET_MAP[sortPreset];

  const isProjectView =
    activeSection === "projects" ||
    activeSection === "recent" ||
    activeSection === "favourites";

  const projectsQuery = useQuery({
    queryKey: [
      "projects",
      {
        section: activeSection,
        search,
        mediaFilter,
        statusFilter,
        sort_by: effectiveSort.sort_by,
        sort_order: effectiveSort.sort_order,
      },
    ],
    queryFn: () =>
      fetchProjects({
        search,
        media_type: mediaFilter,
        status: statusFilter,
        favourite_only: activeSection === "favourites",
        sort_by: effectiveSort.sort_by,
        sort_order: effectiveSort.sort_order,
      }),
    enabled: isProjectView,
  });

  // Unfiltered recent 4 projects for the main "Projects" welcome strip
  const recentStripQuery = useQuery({
    queryKey: ["projects", "recent-strip"],
    queryFn: () =>
      fetchProjects({
        sort_by: "updated_at",
        sort_order: "desc",
      }),
    enabled: activeSection === "projects",
  });

  const exportsQuery = useQuery({
    queryKey: ["exports"],
    queryFn: fetchExports,
    enabled: activeSection === "exports",
  });

  const healthQuery = useQuery({
    queryKey: ["system", "health"],
    queryFn: fetchBackendHealth,
    enabled: activeSection === "settings",
  });

  const invalidateAllProjects = () => {
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
  };

  const createMutation = useMutation({
    mutationFn: (payload: {
      name: string;
      media_type: ProjectMediaType;
      description: string;
      openImmediately: boolean;
    }) =>
      createProject({
        name: payload.name,
        media_type: payload.media_type,
        description: payload.description || null,
      }),
    onSuccess: (created, variables) => {
      setActionError(null);
      setCreateOpen(false);
      invalidateAllProjects();
      if (variables.openImmediately) {
        router.push(`/editor/${created.id}`);
      }
    },
  });

  const updateMutation = useMutation({
    mutationFn: (payload: {
      projectId: string;
      name?: string;
      is_favourite?: boolean;
    }) =>
      updateProject(payload.projectId, {
        name: payload.name,
        is_favourite: payload.is_favourite,
      }),
    onSuccess: () => {
      setActionError(null);
      setRenamingProject(null);
      invalidateAllProjects();
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : "Failed to update project."
      );
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: duplicateProject,
    onSuccess: () => {
      setActionError(null);
      invalidateAllProjects();
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to duplicate project."
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteProject,
    onSuccess: () => {
      setActionError(null);
      setDeletingProject(null);
      invalidateAllProjects();
    },
  });

  const openCreateDialog = (type: ProjectMediaType) => {
    createMutation.reset();
    setCreateDefaultType(type);
    setCreateOpen(true);
  };

  const hasActiveFilters =
    search.trim().length > 0 || mediaFilter !== "all" || statusFilter !== "all";

  const clearFilters = () => {
    setSearch("");
    setMediaFilter("all");
    setStatusFilter("all");
  };

  const projects = projectsQuery.data?.items ?? [];
  const recentStripItems = (recentStripQuery.data?.items ?? []).slice(0, 3);
  const firstName = user.display_name.split(/\s+/)[0] || user.display_name;

  return (
    <div className="flex min-h-screen bg-z-bg text-z-text-primary">
      <WorkspaceSidebar
        user={user}
        activeSection={activeSection}
        onSelectSection={(sec) => {
          setActiveSection(sec);
          setActionError(null);
        }}
        onCreateClick={() => openCreateDialog("image")}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-z-border bg-z-surface/95 px-4 lg:hidden">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open workspace navigation"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <span className="font-display text-sm font-semibold capitalize text-z-text-primary">
              {activeSection}
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => openCreateDialog("image")}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New
          </Button>
        </header>

        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-6 lg:px-10 lg:py-10">
          {actionError ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-md border border-z-error/40 bg-z-error/10 px-4 py-3 text-xs text-z-error"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{actionError}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionError(null)}
                aria-label="Dismiss error"
                className="rounded p-1 hover:bg-z-error/20 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}

          {/* =============================================================== */}
          {/* PROJECTS / RECENT / FAVOURITES VIEWS                            */}
          {/* =============================================================== */}
          {isProjectView ? (
            <>
              {/* Welcome & Header */}
              <section className="flex flex-col justify-between gap-4 border-b border-z-border pb-6 sm:flex-row sm:items-end">
                <div className="space-y-1.5">
                  <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-z-accent">
                    {activeSection === "projects"
                      ? "WORKSPACE / OVERVIEW"
                      : activeSection === "recent"
                        ? "WORKSPACE / RECENT ACTIVITY"
                        : "WORKSPACE / FAVOURITES"}
                  </p>
                  <h1 className="font-display text-2xl font-semibold tracking-[-0.03em] text-z-text-primary sm:text-3xl">
                    {activeSection === "projects"
                      ? `Welcome back, ${firstName}.`
                      : activeSection === "recent"
                        ? "Recent Projects"
                        : "Favourite Projects"}
                  </h1>
                  <p className="text-sm text-z-text-secondary">
                    {activeSection === "projects"
                      ? "Create and manage local grayscale and colorized depth workspaces."
                      : activeSection === "recent"
                        ? "Ordered by latest modifications across your image and video projects."
                        : "Pinned depth projects for immediate studio access."}
                  </p>
                </div>

                <Button
                  variant="primary"
                  size="default"
                  onClick={() => openCreateDialog("image")}
                  className="self-start sm:self-end"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  New Project
                </Button>
              </section>

              {/* New Image Project & New Video Project Cards (Projects Overview) */}
              {activeSection === "projects" ? (
                <section aria-label="Create new project">
                  <div className="grid gap-4 md:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => openCreateDialog("image")}
                      className="group relative flex items-start justify-between gap-4 overflow-hidden rounded-lg border border-z-border bg-z-surface p-6 text-left transition-colors hover:border-z-accent/70 hover:bg-z-elevated/60 cursor-pointer"
                    >
                      <div className="space-y-2.5">
                        <div className="flex h-10 w-10 items-center justify-center rounded border border-z-border bg-z-bg text-z-accent transition-colors group-hover:border-z-accent/50">
                          <ImageIcon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <h2 className="font-display text-lg font-medium tracking-[-0.02em] text-z-text-primary">
                          New Image Project
                        </h2>
                        <p className="max-w-sm text-xs leading-relaxed text-z-text-secondary">
                          Estimate high-precision 16-bit grayscale and colorized depth maps from still photography.
                        </p>
                        <div className="pt-1 font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
                          DA3-SMALL · DA3-BASE · DA3MONO-LARGE
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary transition-colors group-hover:border-z-accent group-hover:bg-z-accent group-hover:text-z-accent-ink"
                      >
                        <Plus className="h-4 w-4" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openCreateDialog("video")}
                      className="group relative flex items-start justify-between gap-4 overflow-hidden rounded-lg border border-z-border bg-z-surface p-6 text-left transition-colors hover:border-z-accent/70 hover:bg-z-elevated/60 cursor-pointer"
                    >
                      <div className="space-y-2.5">
                        <div className="flex h-10 w-10 items-center justify-center rounded border border-z-border bg-z-bg text-z-accent transition-colors group-hover:border-z-accent/50">
                          <Film className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <h2 className="font-display text-lg font-medium tracking-[-0.02em] text-z-text-primary">
                          New Video Project
                        </h2>
                        <p className="max-w-sm text-xs leading-relaxed text-z-text-secondary">
                          Run chunked, temporally stabilized depth estimation across local video clips.
                        </p>
                        <div className="pt-1 font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
                          SLIDING WINDOW · SCALE-SHIFT ALIGN · 6 GB SAFE
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary transition-colors group-hover:border-z-accent group-hover:bg-z-accent group-hover:text-z-accent-ink"
                      >
                        <Plus className="h-4 w-4" />
                      </span>
                    </button>
                  </div>
                </section>
              ) : null}

              {/* Recent Projects Quick Strip (Projects Overview when items exist) */}
              {activeSection === "projects" &&
              recentStripItems.length > 0 &&
              !hasActiveFilters ? (
                <section aria-label="Recent projects" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-z-text-secondary">
                      Recent Projects
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveSection("recent")}
                      className="font-mono text-[11px] uppercase tracking-[0.08em] text-z-text-muted transition-colors hover:text-z-accent cursor-pointer"
                    >
                      View All Recent &rarr;
                    </button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {recentStripItems.map((item) => (
                      <Link
                        key={item.id}
                        href={`/editor/${item.id}`}
                        className="group flex items-center justify-between gap-3 rounded-md border border-z-border bg-z-surface px-4 py-3 transition-colors hover:border-z-border-strong hover:bg-z-elevated/60"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-display text-sm font-medium text-z-text-primary group-hover:text-z-accent">
                            {item.name}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-z-text-muted">
                            {item.media_type} &bull; {item.status}
                          </p>
                        </div>
                        <ArrowUpRight
                          className="h-4 w-4 shrink-0 text-z-text-muted group-hover:text-z-accent"
                          aria-hidden="true"
                        />
                      </Link>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Search, Filter, Sort & View Controls Toolbar */}
              <section aria-label="Project filters and controls" className="space-y-4">
                <div className="flex flex-col gap-3 rounded-lg border border-z-border bg-z-surface p-3 lg:flex-row lg:items-center lg:justify-between">
                  {/* Search Input */}
                  <div className="relative flex-1">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-z-text-muted"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search projects by name..."
                      aria-label="Search projects by name"
                      className="h-9 w-full rounded-md border border-z-border bg-z-bg pl-9 pr-3 text-sm text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
                    />
                  </div>

                  {/* Filters, Sort & View Toggle */}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter by project media type"
                      value={mediaFilter}
                      onChange={(e) =>
                        setMediaFilter(e.target.value as "all" | ProjectMediaType)
                      }
                      className="h-9 rounded-md border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                    >
                      <option value="all">All Types</option>
                      <option value="image">Image</option>
                      <option value="video">Video</option>
                    </select>

                    <select
                      aria-label="Filter by processing status"
                      value={statusFilter}
                      onChange={(e) =>
                        setStatusFilter(e.target.value as "all" | ProjectStatus)
                      }
                      className="h-9 rounded-md border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                    >
                      <option value="all">All Statuses</option>
                      <option value="draft">Draft</option>
                      <option value="processing">Processing</option>
                      <option value="completed">Completed</option>
                      <option value="failed">Failed</option>
                    </select>

                    {activeSection !== "recent" ? (
                      <select
                        aria-label="Sort projects"
                        value={sortPreset}
                        onChange={(e) =>
                          setSortPreset(e.target.value as SortPreset)
                        }
                        className="h-9 rounded-md border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                      >
                        {(
                          Object.entries(SORT_PRESET_MAP) as [
                            SortPreset,
                            { label: string },
                          ][]
                        ).map(([key, cfg]) => (
                          <option key={key} value={key}>
                            Sort: {cfg.label}
                          </option>
                        ))}
                      </select>
                    ) : null}

                    {/* Grid / List View Switch */}
                    <div
                      role="group"
                      aria-label="Project layout view"
                      className="inline-flex h-9 items-center rounded-md border border-z-border bg-z-bg p-0.5"
                    >
                      <button
                        type="button"
                        aria-label="Grid view"
                        aria-pressed={viewMode === "grid"}
                        onClick={() => setViewMode("grid")}
                        className={cn(
                          "flex h-8 w-8 items-center justify-center rounded transition-colors cursor-pointer",
                          viewMode === "grid"
                            ? "bg-z-elevated text-z-accent"
                            : "text-z-text-muted hover:text-z-text-primary"
                        )}
                      >
                        <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label="List view"
                        aria-pressed={viewMode === "list"}
                        onClick={() => setViewMode("list")}
                        className={cn(
                          "flex h-8 w-8 items-center justify-center rounded transition-colors cursor-pointer",
                          viewMode === "list"
                            ? "bg-z-elevated text-z-accent"
                            : "text-z-text-muted hover:text-z-text-primary"
                        )}
                      >
                        <List className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Loading State */}
                {projectsQuery.isLoading ? (
                  <div
                    aria-busy="true"
                    className={cn(
                      viewMode === "grid"
                        ? "grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
                        : "space-y-3"
                    )}
                  >
                    {[0, 1, 2].map((slot) => (
                      <div
                        key={slot}
                        className={cn(
                          "animate-pulse rounded-lg border border-z-border bg-z-surface",
                          viewMode === "grid" ? "h-64" : "h-20"
                        )}
                      />
                    ))}
                  </div>
                ) : projectsQuery.isError ? (
                  /* Error State */
                  <div
                    role="alert"
                    className="flex flex-col items-center justify-center gap-3 rounded-lg border border-z-error/40 bg-z-surface px-6 py-14 text-center"
                  >
                    <AlertCircle
                      className="h-6 w-6 text-z-error"
                      aria-hidden="true"
                    />
                    <h2 className="font-display text-lg font-medium text-z-text-primary">
                      Could not load projects
                    </h2>
                    <p className="max-w-md text-xs text-z-text-secondary">
                      {projectsQuery.error instanceof Error
                        ? projectsQuery.error.message
                        : "Unexpected error fetching project metadata."}
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void projectsQuery.refetch()}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Retry
                    </Button>
                  </div>
                ) : projects.length === 0 ? (
                  /* Empty State */
                  <div className="flex flex-col items-center justify-center gap-4 rounded-lg border border-dashed border-z-border bg-z-surface/50 px-6 py-16 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-z-border bg-z-bg text-z-text-muted">
                      <FolderOpen className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="font-display text-lg font-medium text-z-text-primary">
                        {hasActiveFilters
                          ? "No projects match your filters"
                          : activeSection === "favourites"
                            ? "No favourite projects yet"
                            : "Create your first depth project"}
                      </h2>
                      <p className="max-w-md text-xs leading-relaxed text-z-text-secondary">
                        {hasActiveFilters
                          ? "Try clearing your search term or status filter."
                          : activeSection === "favourites"
                            ? "Star any project from your workspace to pin it here."
                            : "Start an image or video workspace to organize local depth estimation runs."}
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      {hasActiveFilters ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={clearFilters}
                        >
                          Clear Filters
                        </Button>
                      ) : (
                        <>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => openCreateDialog("image")}
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            New Image Project
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openCreateDialog("video")}
                          >
                            <Film className="h-3.5 w-3.5" aria-hidden="true" />
                            New Video Project
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  /* Populated Grid or List */
                  <div
                    className={cn(
                      viewMode === "grid"
                        ? "grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
                        : "space-y-3"
                    )}
                  >
                    {projects.map((project) => (
                      <ProjectItem
                        key={project.id}
                        project={project}
                        viewMode={viewMode}
                        onToggleFavourite={(item) =>
                          updateMutation.mutate({
                            projectId: item.id,
                            is_favourite: !item.is_favourite,
                          })
                        }
                        onRename={(item) => {
                          updateMutation.reset();
                          setRenamingProject(item);
                        }}
                        onDuplicate={(item) => duplicateMutation.mutate(item.id)}
                        onDelete={(item) => {
                          deleteMutation.reset();
                          setDeletingProject(item);
                        }}
                      />
                    ))}
                  </div>
                )}
              </section>
            </>
          ) : null}

          {/* =============================================================== */}
          {/* EXPORTS VIEW                                                    */}
          {/* =============================================================== */}
          {activeSection === "exports" ? (
            <section className="space-y-6">
              <div className="space-y-1.5 border-b border-z-border pb-6">
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-z-accent">
                  WORKSPACE / DELIVERABLES
                </p>
                <h1 className="font-display text-2xl font-semibold tracking-[-0.03em] text-z-text-primary sm:text-3xl">
                  Exports
                </h1>
                <p className="text-sm text-z-text-secondary">
                  Rendered 8-bit/16-bit PNGs, TIFFs, colorized MP4s, and frame sequence archives generated from your projects.
                </p>
              </div>

              {exportsQuery.isLoading ? (
                <div className="h-40 animate-pulse rounded-lg border border-z-border bg-z-surface" />
              ) : (exportsQuery.data?.items.length ?? 0) === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-z-border bg-z-surface/50 px-6 py-16 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-z-border bg-z-bg text-z-text-muted">
                    <Download className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2 className="font-display text-lg font-medium text-z-text-primary">
                    No exports recorded yet
                  </h2>
                  <p className="max-w-md text-xs leading-relaxed text-z-text-secondary">
                    Completed depth map exports will appear here with direct download links once export rendering is triggered from the editor.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-z-border rounded-lg border border-z-border bg-z-surface">
                  {exportsQuery.data?.items.map((exp) => (
                    <div
                      key={exp.id}
                      className="flex items-center justify-between gap-4 px-5 py-4"
                    >
                      <div>
                        <p className="font-display text-sm font-medium text-z-text-primary">
                          {exp.filename}
                        </p>
                        <p className="font-mono text-[11px] uppercase text-z-text-muted">
                          {exp.export_format} &bull; {exp.layout}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge variant="default">
                          {Math.max(1, Math.round(exp.file_size_bytes / 1024))} KB
                        </Badge>
                        <Button variant="secondary" size="sm" asChild>
                          <a
                            href={getExportDownloadUrl(exp.id)}
                            download={exp.filename}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Download
                          </a>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {/* =============================================================== */}
          {/* SETTINGS VIEW (Account, Active Session & Local CUDA Status)     */}
          {/* =============================================================== */}
          {activeSection === "settings" ? (
            <section className="space-y-6">
              <div className="space-y-1.5 border-b border-z-border pb-6">
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-z-accent">
                  WORKSPACE / LOCAL CONFIGURATION
                </p>
                <h1 className="font-display text-2xl font-semibold tracking-[-0.03em] text-z-text-primary sm:text-3xl">
                  Settings
                </h1>
                <p className="text-sm text-z-text-secondary">
                  Local studio identity, server-managed session controls, and GPU runtime verification.
                </p>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="space-y-4 rounded-lg border border-z-border bg-z-surface p-6">
                  <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    Account &amp; Session
                  </div>
                  <dl className="space-y-3 text-sm">
                    <div className="flex justify-between border-b border-z-border pb-2.5">
                      <dt className="text-z-text-secondary">Display Name</dt>
                      <dd className="font-medium text-z-text-primary">
                        {user.display_name}
                      </dd>
                    </div>
                    <div className="flex justify-between border-b border-z-border pb-2.5">
                      <dt className="text-z-text-secondary">Email</dt>
                      <dd className="font-mono text-xs text-z-text-primary">
                        {user.email}
                      </dd>
                    </div>
                    <div className="flex justify-between pb-1">
                      <dt className="text-z-text-secondary">Session Mode</dt>
                      <dd className="font-mono text-xs text-z-accent">
                        HttpOnly Cookie · Argon2id · CSRF Protected
                      </dd>
                    </div>
                  </dl>
                  <div className="pt-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={logoutMutation.isPending}
                      onClick={() => logoutMutation.mutate()}
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign Out of This Session
                    </Button>
                  </div>
                </div>

                <div className="space-y-4 rounded-lg border border-z-border bg-z-surface p-6">
                  <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
                    <Cpu className="h-4 w-4" aria-hidden="true" />
                    Local CUDA Runtime
                  </div>
                  <dl className="space-y-3 text-sm">
                    <div className="flex justify-between border-b border-z-border pb-2.5">
                      <dt className="text-z-text-secondary">Accelerator</dt>
                      <dd className="font-mono text-xs text-z-text-primary">
                        {healthQuery.data?.runtime.gpu_name ?? "Detecting..."}
                      </dd>
                    </div>
                    <div className="flex justify-between border-b border-z-border pb-2.5">
                      <dt className="text-z-text-secondary">Dedicated VRAM</dt>
                      <dd className="font-mono text-xs text-z-text-primary tabular-nums">
                        {healthQuery.data?.runtime.vram_total_mb
                          ? `${healthQuery.data.runtime.vram_total_mb} MiB`
                          : "—"}
                      </dd>
                    </div>
                    <div className="flex justify-between pb-1">
                      <dt className="text-z-text-secondary">Depth Anything 3</dt>
                      <dd className="font-mono text-xs text-z-accent">
                        {healthQuery.data?.runtime.da3_package_available
                          ? "Installed (CUDA Ready)"
                          : "Checking..."}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </section>
          ) : null}
        </main>
      </div>

      {/* Project Lifecycle Dialogs */}
      <CreateProjectDialog
        open={createOpen}
        defaultMediaType={createDefaultType}
        isSubmitting={createMutation.isPending}
        errorMessage={
          createMutation.error instanceof ApiClientError
            ? createMutation.error.message
            : createMutation.error
              ? "Failed to create project."
              : null
        }
        onClose={() => setCreateOpen(false)}
        onSubmit={(values) => createMutation.mutate(values)}
      />

      <RenameProjectDialog
        project={renamingProject}
        isSubmitting={updateMutation.isPending}
        errorMessage={
          updateMutation.error instanceof ApiClientError
            ? updateMutation.error.message
            : updateMutation.error
              ? "Failed to rename project."
              : null
        }
        onClose={() => setRenamingProject(null)}
        onSubmit={(projectId, newName) =>
          updateMutation.mutate({ projectId, name: newName })
        }
      />

      <DeleteProjectDialog
        project={deletingProject}
        isSubmitting={deleteMutation.isPending}
        errorMessage={
          deleteMutation.error instanceof ApiClientError
            ? deleteMutation.error.message
            : deleteMutation.error
              ? "Failed to delete project."
              : null
        }
        onClose={() => setDeletingProject(null)}
        onConfirm={(projectId) => deleteMutation.mutate(projectId)}
      />
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <WorkspaceGuard>
      {(user) => <ProjectsDashboardContent user={user} />}
    </WorkspaceGuard>
  );
}
