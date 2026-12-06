"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  Keyboard,
  Loader2,
  PanelLeft,
  PanelRight,
  Redo2,
  Undo2,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { useEditorStore } from "@/stores/editor-store";
import { cn } from "@/lib/utils";

interface EditorTopBarProps {
  projectName: string;
  hasSourceMedia: boolean;
  onRenameProject: (newName: string) => void;
  onImportMedia: () => void;
  onReplaceSource: () => void;
  onImportDepthMap: () => void;
  onOpenArchive: () => void;
  onSaveNow: () => void;
  onOpenShortcuts: () => void;
  onOpenExport: () => void;
  onToggleLeftPanel: () => void;
  onToggleRightPanel: () => void;
}

export function EditorTopBar({
  projectName,
  hasSourceMedia,
  onRenameProject,
  onImportMedia,
  onReplaceSource,
  onImportDepthMap,
  onOpenArchive,
  onSaveNow,
  onOpenShortcuts,
  onOpenExport,
  onToggleLeftPanel,
  onToggleRightPanel,
}: EditorTopBarProps) {
  const pastCount = useEditorStore((s) => s.past.length);
  const futureCount = useEditorStore((s) => s.future.length);
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const resetAllAdjustments = useEditorStore((s) => s.resetAllAdjustments);
  const fitToScreen = useEditorStore((s) => s.fitToScreen);
  const toggleCheckerboard = useEditorStore((s) => s.toggleCheckerboard);

  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState(projectName);
  const [openMenu, setOpenMenu] = useState<"file" | "edit" | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const handleEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!isEditingName) return;
    const cleaned = draftName.trim();
    if (!cleaned || cleaned === projectName) return;
    const timer = window.setTimeout(() => {
      onRenameProject(cleaned);
    }, 750);
    return () => window.clearTimeout(timer);
  }, [isEditingName, draftName, projectName, onRenameProject]);

  const commitName = () => {
    setIsEditingName(false);
    const cleaned = draftName.trim();
    if (cleaned && cleaned !== projectName) {
      onRenameProject(cleaned);
    } else {
      setDraftName(projectName);
    }
  };

  const handleNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitName();
    } else if (event.key === "Escape") {
      setDraftName(projectName);
      setIsEditingName(false);
    }
  };

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-z-border bg-z-surface px-3 select-none">
      {/* Left Cluster: Back, Editable Name, File/Edit Menus */}
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleLeftPanel}
          title="Toggle Media Panel"
          aria-label="Toggle Media Panel"
          className="h-8 w-8 lg:hidden"
        >
          <PanelLeft className="h-4 w-4" aria-hidden="true" />
        </Button>

        <Link
          href="/projects"
          title="Back to Projects"
          className="inline-flex h-8 items-center gap-1.5 rounded border border-z-border bg-z-bg px-2.5 font-mono text-[11px] uppercase tracking-[0.06em] text-z-text-secondary transition-colors hover:border-z-border-strong hover:text-z-text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Projects</span>
        </Link>

        {/* Editable Project Name */}
        <div className="min-w-0 max-w-[160px] sm:max-w-[240px]">
          {isEditingName ? (
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={commitName}
              onKeyDown={handleNameKeyDown}
              maxLength={160}
              autoFocus
              aria-label="Edit project name"
              className="h-8 w-full rounded border border-z-accent bg-z-bg px-2 font-display text-sm font-medium text-z-text-primary focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraftName(projectName);
                setIsEditingName(true);
              }}
              title="Click to rename project"
              className="h-8 max-w-full truncate rounded px-2 text-left font-display text-sm font-medium text-z-text-primary transition-colors hover:bg-z-elevated cursor-text"
            >
              {projectName}
            </button>
          )}
        </div>

        {/* File & Edit Dropdown Menus */}
        <div ref={menuContainerRef} className="relative hidden items-center gap-0.5 md:flex">
          <div className="relative">
            <button
              type="button"
              aria-expanded={openMenu === "file"}
              aria-haspopup="menu"
              onClick={() => setOpenMenu(openMenu === "file" ? null : "file")}
              className={cn(
                "inline-flex h-8 items-center gap-1 rounded px-2.5 text-xs text-z-text-secondary transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer",
                openMenu === "file" && "bg-z-elevated text-z-text-primary"
              )}
            >
              File
              <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
            </button>
            {openMenu === "file" ? (
              <div
                role="menu"
                className="absolute left-0 top-9 z-50 w-56 rounded-md border border-z-border bg-z-surface p-1 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onImportMedia();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated cursor-pointer"
                >
                  <span>Import Media...</span>
                  <kbd className="font-mono text-[10px] text-z-text-muted">Ctrl+O</kbd>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!hasSourceMedia}
                  onClick={() => {
                    setOpenMenu(null);
                    onReplaceSource();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated disabled:opacity-40 cursor-pointer"
                >
                  <span>Replace Source...</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!hasSourceMedia}
                  onClick={() => {
                    setOpenMenu(null);
                    onImportDepthMap();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated disabled:opacity-40 cursor-pointer"
                >
                  <span>Import Depth Map...</span>
                </button>
                <div className="my-1 h-px bg-z-border" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onSaveNow();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated cursor-pointer"
                >
                  <span>Save Settings</span>
                  <kbd className="font-mono text-[10px] text-z-text-muted">Ctrl+S</kbd>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenArchive();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated cursor-pointer"
                >
                  <span>Export Project Archive...</span>
                  <kbd className="font-mono text-[10px] text-z-text-muted">.zepth</kbd>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenExport();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated cursor-pointer"
                >
                  <span>Export Deliverable...</span>
                  <kbd className="font-mono text-[10px] text-z-text-muted">Ctrl+E</kbd>
                </button>
              </div>
            ) : null}
          </div>

          <div className="relative">
            <button
              type="button"
              aria-expanded={openMenu === "edit"}
              aria-haspopup="menu"
              onClick={() => setOpenMenu(openMenu === "edit" ? null : "edit")}
              className={cn(
                "inline-flex h-8 items-center gap-1 rounded px-2.5 text-xs text-z-text-secondary transition-colors hover:bg-z-elevated hover:text-z-text-primary cursor-pointer",
                openMenu === "edit" && "bg-z-elevated text-z-text-primary"
              )}
            >
              Edit
              <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
            </button>
            {openMenu === "edit" ? (
              <div
                role="menu"
                className="absolute left-0 top-9 z-50 w-56 rounded-md border border-z-border bg-z-surface p-1 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={pastCount === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    undo();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated disabled:opacity-40 cursor-pointer"
                >
                  <span>Undo</span>
                  <kbd className="font-mono text-[10px] text-z-text-muted">Ctrl+Z</kbd>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={futureCount === 0}
                  onClick={() => {
                    setOpenMenu(null);
                    redo();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated disabled:opacity-40 cursor-pointer"
                >
                  <span>Redo</span>
                  <kbd className="font-mono text-[10px] text-z-text-muted">Ctrl+Shift+Z</kbd>
                </button>
                <div className="my-1 h-px bg-z-border" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    resetAllAdjustments();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated cursor-pointer"
                >
                  <span>Reset All Adjustments</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    fitToScreen();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated cursor-pointer"
                >
                  <span>Fit Viewport</span>
                  <kbd className="font-mono text-[10px] text-z-text-muted">F</kbd>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    toggleCheckerboard();
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-z-text-primary hover:bg-z-elevated cursor-pointer"
                >
                  <span>Toggle Checkerboard</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Center / Right Cluster: Autosave, Undo/Redo, Shortcuts, Export */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* Autosave Status */}
        <button
          type="button"
          onClick={onSaveNow}
          title="Save settings now (Ctrl+S)"
          className="hidden items-center gap-1.5 rounded border border-z-border bg-z-bg px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.08em] text-z-text-secondary transition-colors hover:border-z-border-strong sm:inline-flex cursor-pointer"
        >
          {saveStatus === "saving" ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin text-z-accent" aria-hidden="true" />
              <span>Saving</span>
            </>
          ) : saveStatus === "saved" ? (
            <>
              <Check className="h-3 w-3 text-z-accent" aria-hidden="true" />
              <span>Saved</span>
            </>
          ) : saveStatus === "error" ? (
            <>
              <span className="h-1.5 w-1.5 rounded-full bg-z-error" aria-hidden="true" />
              <span className="text-z-error">Save Failed</span>
            </>
          ) : (
            <>
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
              <span>Unsaved</span>
            </>
          )}
        </button>

        {/* Undo / Redo */}
        <div className="flex items-center rounded border border-z-border bg-z-bg p-0.5">
          <button
            type="button"
            onClick={undo}
            disabled={pastCount === 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="flex h-7 w-7 items-center justify-center rounded text-z-text-secondary transition-colors hover:bg-z-elevated hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={futureCount === 0}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
            className="flex h-7 w-7 items-center justify-center rounded text-z-text-secondary transition-colors hover:bg-z-elevated hover:text-z-text-primary disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Keyboard Shortcuts Reference */}
        <Button
          variant="ghost"
          size="icon"
          onClick={onOpenShortcuts}
          title="Keyboard shortcuts"
          aria-label="Keyboard shortcuts"
          className="h-8 w-8"
        >
          <Keyboard className="h-4 w-4" aria-hidden="true" />
        </Button>

        {/* Prominent Export CTA */}
        <Button
          variant="primary"
          size="sm"
          onClick={onOpenExport}
          title="Export depth map (Ctrl+E)"
          className="h-8 px-3 font-medium"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Export</span>
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleRightPanel}
          title="Toggle Inspector Panel"
          aria-label="Toggle Inspector Panel"
          className="h-8 w-8 lg:hidden"
        >
          <PanelRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </header>
  );
}
