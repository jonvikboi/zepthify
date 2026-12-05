"use client";

import { Download, Keyboard, Layers } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useEditorStore } from "@/stores/editor-store";
import type { ProjectMediaType } from "@/types/api";

const SHORTCUTS = [
  { keys: "Ctrl + O", description: "Import source media" },
  { keys: "Ctrl + S", description: "Save non-destructive settings now" },
  { keys: "Ctrl + Z", description: "Undo last adjustment" },
  { keys: "Ctrl + Shift + Z", description: "Redo adjustment" },
  { keys: "Ctrl + E", description: "Open Export dialog" },
  { keys: "Space", description: "Play / pause video playback" },
  { keys: "← / →", description: "Step backward / forward one frame" },
  { keys: "F", description: "Fit media to viewport" },
  { keys: "Escape", description: "Close open menus, drawers, or dialogs" },
] as const;

export function ShortcutsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="KEYBOARD REFERENCE"
      title="Editor Shortcuts"
      description="Shortcuts automatically pause whenever a text field or input has focus."
    >
      <div className="space-y-4">
        <div className="divide-y divide-z-border rounded-md border border-z-border bg-z-bg">
          {SHORTCUTS.map((item) => (
            <div
              key={item.keys}
              className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-xs"
            >
              <span className="text-z-text-secondary">{item.description}</span>
              <kbd className="rounded border border-z-border bg-z-surface px-2 py-0.5 font-mono text-[11px] text-z-accent">
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase text-z-text-muted">
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
            OPTICAL STUDIO BINDINGS
          </span>
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function ExportDialog({
  open,
  projectName,
  mediaType,
  hasDepthResult,
  onClose,
}: {
  open: boolean;
  projectName: string;
  mediaType: ProjectMediaType;
  hasDepthResult: boolean;
  onClose: () => void;
}) {
  const adjustments = useEditorStore((s) => s.adjustments);
  const aiConfig = useEditorStore((s) => s.aiConfig);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="EXPORT DELIVERABLE"
      title={`Export "${projectName}"`}
      description="Deterministic rendering mirrors your current non-destructive depth grading."
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2.5 font-mono text-xs">
          <div className="rounded border border-z-border bg-z-bg p-3">
            <div className="text-[10px] uppercase text-z-text-muted">Target Format</div>
            <div className="mt-1 text-z-text-primary">
              {mediaType === "video" ? "H.264 MP4 / PNG Seq ZIP" : "16-Bit PNG / TIFF / 8-Bit PNG"}
            </div>
          </div>
          <div className="rounded border border-z-border bg-z-bg p-3">
            <div className="text-[10px] uppercase text-z-text-muted">Active Palette</div>
            <div className="mt-1 uppercase text-z-accent">
              {adjustments.colormap} {adjustments.invert ? "(Inverted)" : ""}
            </div>
          </div>
        </div>

        <div className="rounded-md border border-z-border bg-z-bg p-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase text-z-text-primary">
              <Layers className="h-3.5 w-3.5 text-z-accent" aria-hidden="true" />
              Export Renderer Status
            </span>
            <Badge variant="outline">AWAITING PHASE 5/6</Badge>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-z-text-secondary">
            {hasDepthResult
              ? `Your non-destructive grading settings (${aiConfig.selected_model_id.replace("depth-anything/", "")}, ${adjustments.colormap}) are saved in SQLite. Server-side 16-bit PNG/TIFF/MP4 export workers will be activated alongside the Depth Anything 3 inference pipeline.`
              : "Generate or import a depth map first. Server-side 16-bit PNG, TIFF, and H.264 MP4 export rendering activates with the upcoming inference & export worker phase."}
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-z-border pt-4">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled
            title="Server-side export worker activates in Phase 5/6"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Render Export (Phase 5)
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
