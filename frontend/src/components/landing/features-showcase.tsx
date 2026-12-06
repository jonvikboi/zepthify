"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { AnimatePresence, motion } from "motion/react";
import { Download, Film, ImageIcon, SlidersHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { DepthCanvasImage } from "@/components/canvas/depth-canvas-image";
import { Badge } from "@/components/ui/badge";
import { TapeHeading } from "@/components/ui/tape-heading";
import { DEMO_DEPTH_PLATES } from "@/lib/demo-media";
import { cn } from "@/lib/utils";
import type { DepthColormap } from "@/types/api";

gsap.registerPlugin(ScrollTrigger, useGSAP);

interface FeatureItem {
  id: string;
  index: string;
  title: string;
  shortLabel: string;
  summary: string;
  icon: typeof ImageIcon;
  metrics: readonly { label: string; value: string }[];
  previewPlateIndex: number;
  previewColormap: DepthColormap;
  previewNote: string;
}

const FEATURES: readonly FeatureItem[] = [
  {
    id: "image",
    index: "01",
    title: "Image Processing",
    shortLabel: "High-Resolution Stills",
    summary:
      "Ingest JPEG, PNG, WebP, HEIC, or TIFF stills with EXIF normalization and canonical 16-bit depth caching up to 1008px.",
    icon: ImageIcon,
    metrics: [
      { label: "Max Resolution", value: "1008px (6 GB Safe)" },
      { label: "Depth Cache", value: "16-Bit uint16 + fp16" },
      { label: "Normalization", value: "Robust [p1, p99]" },
    ],
    previewPlateIndex: 0,
    previewColormap: "grayscale",
    previewNote:
      "16-bit linear grayscale buffer preserves subtle architectural falloff and crisp silhouettes.",
  },
  {
    id: "video",
    index: "02",
    title: "Video Processing",
    shortLabel: "Temporal Chunking",
    summary:
      "Stream frames cleanly via FFmpeg with sequential single-frame inference and optional scale-shift temporal stabilization.",
    icon: Film,
    metrics: [
      { label: "Inference Mode", value: "Sequential Batch 1" },
      { label: "Stabilization", value: "Scale-Shift + EMA" },
      { label: "Pipeline", value: "FFmpeg / FFprobe" },
    ],
    previewPlateIndex: 2,
    previewColormap: "turbo",
    previewNote:
      "Incremental frame streaming and temporal stabilization keep foreground subjects locked without VRAM spikes.",
  },
  {
    id: "adjustments",
    index: "03",
    title: "Depth Adjustments",
    shortLabel: "Non-Destructive Grading",
    summary:
      "Refine near/far clipping, gamma, contrast, edge clarity, inversion, and scientific LUTs at 60 FPS on HTML5 2D Canvas.",
    icon: SlidersHorizontal,
    metrics: [
      { label: "Viewport Engine", value: "HTML5 2D Canvas LUT" },
      { label: "Re-Inference", value: "Zero on Adjustment" },
      { label: "Colormaps", value: "Gray, Inferno, Turbo+" },
    ],
    previewPlateIndex: 1,
    previewColormap: "inferno",
    previewNote:
      "Real-time 256-stop LUT remap over cached surface relief—zero GPU re-runs when grading.",
  },
  {
    id: "export",
    index: "04",
    title: "High-Quality Export",
    shortLabel: "Production Deliverables",
    summary:
      "Render deterministic 16-bit lossless PNG/TIFF stills, H.264 colorized MP4s, side-by-side splits, or sequence archives.",
    icon: Download,
    metrics: [
      { label: "Still Formats", value: "8/16-Bit PNG, TIFF" },
      { label: "Video Formats", value: "H.264 MP4, Split-View" },
      { label: "Batch Output", value: "PNG Sequence ZIP" },
    ],
    previewPlateIndex: 1,
    previewColormap: "viridis",
    previewNote:
      "Bit-exact server export mirrors interactive 2D Canvas parameters for compositing and VFX.",
  },
];

export function FeaturesShowcase() {
  const sectionRef = useRef<HTMLElement>(null);
  const [activeId, setActiveId] = useState<string>(FEATURES[0].id);

  const activeFeature =
    FEATURES.find((feature) => feature.id === activeId) ?? FEATURES[0];

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        // Pure GPU transform + opacity reveal for canvas cards (no expensive canvas blur!)
        gsap.from("[data-feature-col]", {
          y: 24,
          opacity: 0,
          duration: 0.65,
          stagger: 0.08,
          ease: "power3.out",
          clearProps: "transform",
          scrollTrigger: {
            trigger: "[data-feature-grid]",
            start: "top 82%",
            once: true,
          },
        });
      });

      return () => mm.revert();
    },
    { scope: sectionRef }
  );

  return (
    <section
      id="features"
      ref={sectionRef}
      className="relative overflow-x-clip border-b border-z-border bg-z-bg py-24 sm:py-32"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Centered Monumental Header with Opaque Animated Studio Tape */}
        <div className="mx-auto flex max-w-3xl flex-col items-center pb-12 text-center sm:pb-16">
          <div className="mb-2 inline-flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.16em]">
            <span className="text-z-accent tabular-nums">01</span>
            <span className="h-px w-5 bg-z-border-strong" aria-hidden="true" />
            <span className="text-z-text-secondary">Capabilities</span>
          </div>

          <TapeHeading
            text="Engineered for depth"
            accentPeriod
            variant="diagonal-up"
            className="text-[clamp(2.35rem,5.6vw,4.6rem)] font-bold leading-[0.94] tracking-[-0.045em]"
          />

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-z-text-secondary sm:text-base">
            Four disciplined optical subsystems designed strictly for 2D depth
            estimation—from local CUDA inference to 16-bit lossless export.
          </p>
        </div>

        {/* Neat 4-Column Dashed Editorial Grid with Circular/Oval Depth Medallions */}
        <div
          data-feature-grid
          className="grid grid-cols-1 border-y border-dashed border-z-border-strong/75 sm:grid-cols-2 lg:grid-cols-4"
        >
          {FEATURES.map((feature, idx) => {
            const Icon = feature.icon;
            const isActive = feature.id === activeId;
            const plate = DEMO_DEPTH_PLATES[feature.previewPlateIndex];

            return (
              <button
                key={feature.id}
                type="button"
                data-feature-col
                onClick={() => setActiveId(feature.id)}
                aria-pressed={isActive}
                className={cn(
                  "group relative flex flex-col items-center px-6 py-9 text-center transition-colors duration-300 cursor-pointer focus-visible:z-10",
                  idx > 0 &&
                    "border-t border-dashed border-z-border-strong/75 sm:border-t-0",
                  idx >= 2 &&
                    "sm:border-t sm:border-dashed sm:border-z-border-strong/75 lg:border-t-0",
                  idx % 2 === 1 &&
                    "sm:border-l sm:border-dashed sm:border-z-border-strong/75",
                  idx > 0 &&
                    "lg:border-l lg:border-dashed lg:border-z-border-strong/75",
                  isActive ? "bg-z-surface/75" : "hover:bg-z-surface/35"
                )}
              >
                {isActive ? (
                  <motion.span
                    layoutId="active-feature-top-tick"
                    aria-hidden="true"
                    className="absolute inset-x-0 top-0 h-[2px] bg-z-accent"
                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                  />
                ) : null}

                {/* Column Header Index + Icon */}
                <div className="mb-6 flex w-full items-center justify-between font-mono text-[11px] uppercase tracking-[0.12em]">
                  <span
                    className={cn(
                      "tabular-nums transition-colors",
                      isActive ? "text-z-accent font-semibold" : "text-z-text-muted"
                    )}
                  >
                    {feature.index}
                  </span>
                  <Icon
                    className={cn(
                      "h-3.5 w-3.5 transition-colors",
                      isActive
                        ? "text-z-accent"
                        : "text-z-text-muted group-hover:text-z-text-secondary"
                    )}
                    aria-hidden="true"
                  />
                </div>

                {/* Circular / Gently Oval Depth Medallion */}
                <div
                  className={cn(
                    "relative mb-7 aspect-[10/11] w-full max-w-[218px] overflow-hidden rounded-full bg-z-bg transition-all duration-300",
                    isActive
                      ? "ring-2 ring-z-accent shadow-[0_0_32px_rgba(181,243,109,0.14)]"
                      : "ring-1 ring-z-border-strong/80 group-hover:ring-z-text-secondary/60"
                  )}
                >
                  <div className="h-full w-full transition-transform duration-700 ease-out group-hover:scale-105">
                    <DepthCanvasImage
                      depthSrc={plate.depthSrc}
                      colormap={feature.previewColormap}
                      alt={`${feature.title} depth visualization medallion`}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/10"
                  />
                  <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-z-border-strong/80 bg-z-bg/92 px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-z-text-primary">
                    {feature.previewColormap}
                  </span>
                </div>

                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-z-accent/90">
                  {feature.shortLabel}
                </span>
                <h3 className="mt-1.5 font-display text-lg font-semibold tracking-[-0.025em] text-z-text-primary sm:text-xl">
                  {feature.title}
                </h3>
                <p className="mt-2.5 text-xs leading-relaxed text-z-text-secondary sm:text-[13px]">
                  {feature.summary}
                </p>
              </button>
            );
          })}
        </div>

        {/* Active Subsystem Compact Spec Bar */}
        <div className="mt-6 rounded-lg border border-z-border bg-z-surface/80 p-4 sm:p-5">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeFeature.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="space-y-1.5 lg:max-w-md">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-z-accent" aria-hidden="true" />
                  <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-z-text-primary">
                    {activeFeature.index} {"//"} {activeFeature.title}
                  </span>
                  <Badge variant="placeholder">DEMO PLACEHOLDER</Badge>
                </div>
                <p className="text-xs leading-relaxed text-z-text-secondary">
                  {activeFeature.previewNote}
                </p>
              </div>

              <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:min-w-[520px]">
                {activeFeature.metrics.map((metric) => (
                  <div
                    key={metric.label}
                    className="rounded border border-z-border bg-z-bg px-3.5 py-2.5"
                  >
                    <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
                      {metric.label}
                    </dt>
                    <dd className="mt-1 font-mono text-xs font-medium text-z-text-primary tabular-nums">
                      {metric.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
