"use client";

import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import {
  Activity,
  CheckCircle2,
  Cpu,
  HardDrive,
  Layers,
  RefreshCw,
  Sliders,
  Sparkles,
  XCircle,
} from "lucide-react";
import { DepthRampPreview } from "@/components/canvas/depth-ramp-preview";
import { Button } from "@/components/ui/button";
import { SpotlightCard } from "@/components/ui/spotlight-card";
import { fetchBackendHealth } from "@/lib/api/client";
import { useEditorStore } from "@/stores/editor-store";
import type { DepthColormap } from "@/types/api";

const COLORMAPS: { id: DepthColormap; label: string }[] = [
  { id: "grayscale", label: "Grayscale" },
  { id: "inferno", label: "Inferno" },
  { id: "turbo", label: "Turbo" },
  { id: "viridis", label: "Viridis" },
  { id: "magma", label: "Magma" },
];

export default function StudioFoundationPage() {
  const { adjustments, setColormap, toggleInvert } = useEditorStore();
  const {
    data: health,
    isLoading,
    isError,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["system", "health"],
    queryFn: fetchBackendHealth,
  });

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-6 py-10">
      {/* Studio Top Telemetry Strip */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1F2532] pb-6">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.7)]" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-sky-400">
              Phase 0 Foundation Ready
            </span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Zepthify — Optical Depth Estimation Studio
          </h1>
          <p className="text-sm text-slate-400">
            Local CUDA Depth Anything 3 pipeline &bull; Non-destructive 16-bit 2D Canvas grading
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 rounded-md border border-[#1F2532] bg-[#101319] px-3 py-1.5 font-mono text-xs tabular-nums">
            <Activity className="h-3.5 w-3.5 text-sky-400" />
            <span>API:</span>
            {isLoading ? (
              <span className="text-slate-400">PROBING...</span>
            ) : isError ? (
              <span className="text-rose-400">OFFLINE</span>
            ) : (
              <span className="text-emerald-400">
                ONLINE ({health?.version})
              </span>
            )}
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            Refresh Probe
          </Button>
        </div>
      </header>

      {/* Main Diagnostics + 2D Canvas Calibration Grid */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: "easeOut" }}
        className="grid gap-6 lg:grid-cols-12"
      >
        {/* Backend Runtime Telemetry Card */}
        <SpotlightCard className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-amber-400" />
              <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-200">
                Local Hardware &amp; Backend Telemetry
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-500">
              GET /api/v1/health
            </span>
          </div>

          {isError ? (
            <div className="rounded-md border border-rose-500/30 bg-rose-950/20 p-4 text-xs text-rose-200">
              FastAPI backend is not reachable at{" "}
              <code className="font-mono">http://127.0.0.1:8000/api/v1/health</code>.
              Start it via <code className="font-mono">.\scripts\dev-backend.ps1</code>.
            </div>
          ) : (
            <dl className="grid grid-cols-2 gap-3 font-mono text-xs tabular-nums">
              <div className="rounded border border-[#1F2532] bg-[#0B0D11] p-3">
                <dt className="text-[11px] text-slate-400">GPU Accelerator</dt>
                <dd className="mt-1 truncate font-medium text-slate-100">
                  {health?.runtime.gpu_name ?? (isLoading ? "Detecting..." : "CPU Only")}
                </dd>
              </div>
              <div className="rounded border border-[#1F2532] bg-[#0B0D11] p-3">
                <dt className="text-[11px] text-slate-400">Dedicated VRAM</dt>
                <dd className="mt-1 font-medium text-slate-100">
                  {health?.runtime.vram_total_mb
                    ? `${health.runtime.vram_total_mb} MiB`
                    : isLoading
                      ? "..."
                      : "N/A"}
                </dd>
              </div>
              <div className="rounded border border-[#1F2532] bg-[#0B0D11] p-3">
                <dt className="text-[11px] text-slate-400">Python &amp; CUDA</dt>
                <dd className="mt-1 flex items-center gap-1.5 font-medium text-slate-100">
                  {health?.runtime.cuda_available ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-amber-400" />
                  )}
                  <span>
                    Py {health?.runtime.python_version ?? "..."} &bull;{" "}
                    {health?.runtime.cuda_available ? "CUDA Ready" : "No CUDA"}
                  </span>
                </dd>
              </div>
              <div className="rounded border border-[#1F2532] bg-[#0B0D11] p-3">
                <dt className="text-[11px] text-slate-400">DA3 &amp; FFmpeg</dt>
                <dd className="mt-1 flex items-center gap-2 font-medium text-slate-100">
                  <span
                    className={
                      health?.runtime.da3_package_available
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }
                  >
                    DA3 {health?.runtime.da3_package_available ? "OK" : "MISS"}
                  </span>
                  <span>&bull;</span>
                  <span
                    className={
                      health?.runtime.ffmpeg_available
                        ? "text-emerald-400"
                        : "text-amber-400"
                    }
                  >
                    FFmpeg {health?.runtime.ffmpeg_available ? "OK" : "MISS"}
                  </span>
                </dd>
              </div>
            </dl>
          )}
        </SpotlightCard>

        {/* HTML5 2D Canvas LUT Calibration Strip */}
        <SpotlightCard className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-sky-400" />
              <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-200">
                HTML5 2D Canvas LUT Calibration
              </h2>
            </div>
            <Button variant="secondary" size="sm" onClick={toggleInvert}>
              Invert: {adjustments.invert ? "ON" : "OFF"}
            </Button>
          </div>

          <DepthRampPreview
            colormap={adjustments.colormap}
            invert={adjustments.invert}
          />

          <div className="flex flex-wrap gap-1.5">
            {COLORMAPS.map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={adjustments.colormap === item.id ? "default" : "secondary"}
                onClick={() => setColormap(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>
        </SpotlightCard>
      </motion.section>

      {/* Architectural Domains Summary */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-[#1F2532] bg-[#101319] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Sparkles className="h-3.5 w-3.5 text-sky-400" />
            Approved DA3 Models
          </div>
          <p className="mt-2 font-mono text-xs text-slate-400">
            DA3-SMALL &bull; DA3-BASE &bull; DA3MONO-LARGE (Single-resident 6 GB VRAM budget)
          </p>
        </div>
        <div className="rounded-lg border border-[#1F2532] bg-[#101319] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Layers className="h-3.5 w-3.5 text-sky-400" />
            8-Domain Separation
          </div>
          <p className="mt-2 text-xs text-slate-400">
            UI Studio, REST/Auth, Storage, CUDA Inference, Image LUTs, Video Chunking, Exports &amp; Jobs.
          </p>
        </div>
        <div className="rounded-lg border border-[#1F2532] bg-[#101319] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <HardDrive className="h-3.5 w-3.5 text-sky-400" />
            Local-First Persistence
          </div>
          <p className="mt-2 text-xs text-slate-400">
            SQLite WAL metadata + lossless 16-bit cached depth buffers in local storage/.
          </p>
        </div>
      </section>
    </main>
  );
}
