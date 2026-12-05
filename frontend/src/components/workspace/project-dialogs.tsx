"use client";

import { AlertCircle, Film, ImageIcon, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { ProjectMediaType, ProjectRead } from "@/types/api";

interface CreateProjectDialogProps {
  open: boolean;
  defaultMediaType: ProjectMediaType;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (values: {
    name: string;
    media_type: ProjectMediaType;
    description: string;
    openImmediately: boolean;
  }) => void;
}

function CreateProjectForm({
  defaultMediaType,
  isSubmitting,
  errorMessage,
  onClose,
  onSubmit,
}: Omit<CreateProjectDialogProps, "open">) {
  const [name, setName] = useState("");
  const [mediaType, setMediaType] = useState<ProjectMediaType>(defaultMediaType);
  const [description, setDescription] = useState("");
  const [openImmediately, setOpenImmediately] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = name.trim();
    if (!cleaned) {
      setLocalError("Enter a project name.");
      return;
    }
    setLocalError(null);
    onSubmit({
      name: cleaned,
      media_type: mediaType,
      description: description.trim(),
      openImmediately,
    });
  };

  const activeError = localError ?? errorMessage;

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {activeError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-z-error/40 bg-z-error/10 p-3 text-xs text-z-error"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{activeError}</span>
        </div>
      ) : null}

      <div className="space-y-2">
        <label
          htmlFor="create-project-name"
          className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
        >
          Project Name
        </label>
        <input
          id="create-project-name"
          type="text"
          maxLength={160}
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={
            mediaType === "image"
              ? "e.g. Brutalist Colonnade Still"
              : "e.g. Rain Street Tracking Shot"
          }
          className="h-10 w-full rounded-md border border-z-border bg-z-bg px-3 text-sm text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
        />
      </div>

      <fieldset className="space-y-2">
        <legend className="font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary">
          Media Type
        </legend>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              {
                id: "image",
                title: "Image Project",
                desc: "Single stills up to 1008px",
                icon: ImageIcon,
              },
              {
                id: "video",
                title: "Video Project",
                desc: "Chunked temporal sequence",
                icon: Film,
              },
            ] as const
          ).map((option) => {
            const Icon = option.icon;
            const selected = mediaType === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setMediaType(option.id)}
                className={cn(
                  "flex flex-col items-start gap-1.5 rounded-md border p-3.5 text-left transition-colors cursor-pointer",
                  selected
                    ? "border-z-accent bg-z-elevated text-z-text-primary"
                    : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4",
                    selected ? "text-z-accent" : "text-z-text-muted"
                  )}
                  aria-hidden="true"
                />
                <span className="font-display text-sm font-medium text-z-text-primary">
                  {option.title}
                </span>
                <span className="text-[11px] text-z-text-secondary">
                  {option.desc}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="space-y-2">
        <label
          htmlFor="create-project-desc"
          className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
        >
          Notes <span className="text-z-text-muted">(Optional)</span>
        </label>
        <textarea
          id="create-project-desc"
          rows={2}
          maxLength={1000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Scene lens, target LUT, or export notes..."
          className="w-full resize-none rounded-md border border-z-border bg-z-bg px-3 py-2 text-sm text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
        />
      </div>

      <label className="flex items-center gap-2.5 text-xs text-z-text-secondary cursor-pointer">
        <input
          type="checkbox"
          checked={openImmediately}
          onChange={(e) => setOpenImmediately(e.target.checked)}
          className="h-4 w-4 rounded border-z-border bg-z-bg accent-[#B5F36D]"
        />
        Open in editor immediately after creation
      </label>

      <div className="flex justify-end gap-2 border-t border-z-border pt-4">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Creating...
            </>
          ) : (
            "Create Project"
          )}
        </Button>
      </div>
    </form>
  );
}

export function CreateProjectDialog({
  open,
  defaultMediaType,
  isSubmitting,
  errorMessage,
  onClose,
  onSubmit,
}: CreateProjectDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="NEW WORKSPACE PROJECT"
      title="Create Depth Project"
      description="Configure a local image or video depth estimation workspace."
    >
      {open ? (
        <CreateProjectForm
          key={defaultMediaType}
          defaultMediaType={defaultMediaType}
          isSubmitting={isSubmitting}
          errorMessage={errorMessage}
          onClose={onClose}
          onSubmit={onSubmit}
        />
      ) : null}
    </Dialog>
  );
}

interface RenameProjectDialogProps {
  project: ProjectRead | null;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (projectId: string, newName: string) => void;
}

function RenameProjectForm({
  project,
  isSubmitting,
  errorMessage,
  onClose,
  onSubmit,
}: {
  project: ProjectRead;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (projectId: string, newName: string) => void;
}) {
  const [name, setName] = useState(project.name);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = name.trim();
    if (!cleaned) {
      setLocalError("Project name cannot be empty.");
      return;
    }
    setLocalError(null);
    onSubmit(project.id, cleaned);
  };

  const activeError = localError ?? errorMessage;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {activeError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-z-error/40 bg-z-error/10 p-3 text-xs text-z-error"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{activeError}</span>
        </div>
      ) : null}

      <div className="space-y-2">
        <label
          htmlFor="rename-project-input"
          className="block font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary"
        >
          New Name
        </label>
        <input
          id="rename-project-input"
          type="text"
          maxLength={160}
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-10 w-full rounded-md border border-z-border bg-z-bg px-3 text-sm text-z-text-primary focus:border-z-accent focus:outline-none"
        />
      </div>

      <div className="flex justify-end gap-2 border-t border-z-border pt-4">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={isSubmitting}>
          {isSubmitting ? "Saving..." : "Save Name"}
        </Button>
      </div>
    </form>
  );
}

export function RenameProjectDialog({
  project,
  isSubmitting,
  errorMessage,
  onClose,
  onSubmit,
}: RenameProjectDialogProps) {
  return (
    <Dialog
      open={Boolean(project)}
      onClose={onClose}
      eyebrow="RENAME PROJECT"
      title="Update Project Name"
      description="Changes persist immediately to your local SQLite database."
    >
      {project ? (
        <RenameProjectForm
          key={project.id}
          project={project}
          isSubmitting={isSubmitting}
          errorMessage={errorMessage}
          onClose={onClose}
          onSubmit={onSubmit}
        />
      ) : null}
    </Dialog>
  );
}

interface DeleteProjectDialogProps {
  project: ProjectRead | null;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onConfirm: (projectId: string) => void;
}

export function DeleteProjectDialog({
  project,
  isSubmitting,
  errorMessage,
  onClose,
  onConfirm,
}: DeleteProjectDialogProps) {
  return (
    <Dialog
      open={Boolean(project)}
      onClose={onClose}
      eyebrow="CONFIRM DELETION"
      title="Delete Project Permanently?"
      description="This action removes the project record, editor settings, and linked depth metadata."
    >
      <div className="space-y-4">
        {errorMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-z-error/40 bg-z-error/10 p-3 text-xs text-z-error"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div className="rounded-md border border-z-border bg-z-bg p-4 text-sm text-z-text-secondary">
          You are about to delete{" "}
          <span className="font-medium text-z-text-primary">
            &ldquo;{project?.name}&rdquo;
          </span>
          . This cannot be undone.
        </div>

        <div className="flex justify-end gap-2 border-t border-z-border pt-4">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={isSubmitting || !project}
            onClick={() => {
              if (project) onConfirm(project.id);
            }}
          >
            {isSubmitting ? "Deleting..." : "Delete Project"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
