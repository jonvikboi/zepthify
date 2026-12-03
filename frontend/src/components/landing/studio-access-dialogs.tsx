"use client";

import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Cpu, Lock, RefreshCw, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { fetchBackendHealth } from "@/lib/api/client";

interface StudioAccessDialogsProps {
  activeModal: "signin" | "studio" | null;
  onClose: () => void;
}

export function StudioAccessDialogs({
  activeModal,
  onClose,
}: StudioAccessDialogsProps) {
  const {
    data: health,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["system", "health"],
    queryFn: fetchBackendHealth,
    enabled: activeModal === "studio",
  });

  return (
    <>
      <Dialog
        open={activeModal === "signin"}
        onClose={onClose}
        eyebrow="LOCAL ACCOUNT ACCESS"
        title="Sign in to Zepthify"
        description="Local SQLite authentication is scheduled for the next backend milestone. No cloud account is required."
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-md border border-z-border bg-z-bg p-4">
            <Lock
              className="mt-0.5 h-4 w-4 shrink-0 text-z-accent"
              aria-hidden="true"
            />
            <div className="space-y-1 text-xs leading-relaxed text-z-text-secondary">
              <p className="font-medium text-z-text-primary">
                Phase 2 Scope: Landing Page &amp; Design System Foundation
              </p>
              <p>
                User accounts, project workspaces, and local JWT sessions will
                connect directly to your SQLite database in the upcoming
                persistence phase.
              </p>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Return to Landing Page
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={activeModal === "studio"}
        onClose={onClose}
        eyebrow="STUDIO WORKSPACE READINESS"
        title="Local CUDA Environment Check"
        description="Live probe of your local FastAPI backend and Depth Anything 3 runtime."
      >
        <div className="space-y-4">
          {isError ? (
            <div className="rounded-md border border-z-error/40 bg-z-error/10 p-4 text-xs text-z-text-primary">
              <p className="font-medium text-z-error">
                Local backend not detected on http://127.0.0.1:8000
              </p>
              <p className="mt-1.5 text-z-text-secondary">
                Start the FastAPI service with{" "}
                <code className="rounded bg-z-bg px-1.5 py-0.5 font-mono text-[11px] text-z-text-primary">
                  .\scripts\dev-backend.ps1
                </code>{" "}
                to inspect live CUDA hardware readiness.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 font-mono text-xs tabular-nums">
              <div className="rounded border border-z-border bg-z-bg p-3">
                <div className="text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
                  GPU Device
                </div>
                <div className="mt-1 truncate text-z-text-primary">
                  {health?.runtime.gpu_name ?? (isLoading ? "Probing..." : "CPU Fallback")}
                </div>
              </div>
              <div className="rounded border border-z-border bg-z-bg p-3">
                <div className="text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
                  VRAM / Python
                </div>
                <div className="mt-1 text-z-text-primary">
                  {health?.runtime.vram_total_mb
                    ? `${health.runtime.vram_total_mb} MiB · Py ${health.runtime.python_version}`
                    : isLoading
                      ? "Probing..."
                      : "N/A"}
                </div>
              </div>
              <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 rounded border border-z-border bg-z-bg p-3">
                <span className="inline-flex items-center gap-2 text-z-text-primary">
                  {health?.runtime.cuda_available ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-z-accent" />
                  ) : (
                    <Cpu className="h-3.5 w-3.5 text-z-text-muted" />
                  )}
                  CUDA &amp; Depth Anything 3 Package
                </span>
                <Badge
                  variant={
                    health?.runtime.cuda_available &&
                    health?.runtime.da3_package_available
                      ? "accent"
                      : "default"
                  }
                >
                  {isLoading
                    ? "CHECKING"
                    : health?.runtime.cuda_available &&
                        health?.runtime.da3_package_available
                      ? "READY"
                      : "PENDING"}
                </Badge>
              </div>
            </div>
          )}

          <div className="flex items-start gap-2.5 rounded border border-z-border bg-z-bg/60 p-3 text-xs text-z-text-secondary">
            <Terminal
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-z-accent"
              aria-hidden="true"
            />
            <span>
              The full dockable 2D Canvas Studio route (<code>/studio/[projectId]</code>)
              will be activated after project persistence and local inference
              phases are implemented.
            </span>
          </div>

          <div className="flex items-center justify-between pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Re-check Backend
            </Button>
            <Button variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
