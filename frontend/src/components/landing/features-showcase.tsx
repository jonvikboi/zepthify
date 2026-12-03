"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { AnimatePresence, motion } from "motion/react";
import { Download, Film, ImageIcon, SlidersHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { DepthCanvasImage } from "@/components/canvas/depth-canvas-image";
import { Badge } from "@/components/ui/badge";
import { SectionHeader } from "@/components/ui/section-header";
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
      "Ingest JPEG, PNG, WebP, HEIC, or TIFF stills with automatic EXIF orientation handling. Run Depth Anything 3 up to 1008px processing resolution and preserve clean subject edges into a canonical 16-bit depth cache.",
    icon: ImageIcon,
    metrics: [
      { label: "Max Resolution", value: "1008px (6 GB Safe)" },
      { label: "Depth Cache", value: "16-Bit uint16 + fp16" },
      { label: "Normalization", value: "Robust [p1, p99]" },
    ],
    previewPlateIndex: 0,
    previewColormap: "grayscale",
    previewNote: "16-bit linear grayscale buffer preserves subtle architectural falloff.",
  },
  {
    id: "video",
    index: "02",
    title: "Video Processing",
    shortLabel: "Temporal Chunking",
    summary:
      "Stream frames cleanly without exhausting RAM or VRAM. Sliding-window multi-frame inference with overlapping scale-and-shift temporal alignment reduces flicker across consecutive shots.",
    icon: Film,
    metrics: [
      { label: "Chunk Window", value: "6–8 Frames (Overlap 2)" },
      { label: "Stabilization", value: "Scale-Shift Alignment" },
      { label: "Pipeline", value: "FFmpeg / FFprobe" },
    ],
    previewPlateIndex: 2,
    previewColormap: "turbo",
    previewNote: "Sliding temporal windows keep foreground bollards locked frame-to-frame.",
  },
  {
    id: "adjustments",
    index: "03",
    title: "Depth Adjustments",
    shortLabel: "Non-Destructive 2D Grading",
    summary:
      "Fine-tune near and far depth planes, gamma, contrast, brightness, inversion, edge refinement, and scientific colormaps directly on HTML5 2D Canvas at 60 FPS—never re-running GPU inference when tweaking looks.",
    icon: SlidersHorizontal,
    metrics: [
      { label: "Viewport Engine", value: "HTML5 2D Canvas LUT" },
      { label: "Re-Inference", value: "Zero on Adjustment" },
      { label: "Colormaps", value: "Gray, Inferno, Turbo+" },
    ],
    previewPlateIndex: 1,
    previewColormap: "inferno",
    previewNote: "Real-time 256-stop LUT remap over cached surface relief.",
  },
  {
    id: "export",
    index: "04",
    title: "High-Quality Export",
    shortLabel: "Production Deliverables",
    summary:
      "Render deterministic outputs engineered for compositing, VFX depth-of-field, displacement, and creative grading: 16-bit lossless PNG/TIFF stills, H.264 colorized MP4s, side-by-side splits, or frame sequence archives.",
    icon: Download,
    metrics: [
      { label: "Still Formats", value: "8/16-Bit PNG, TIFF" },
      { label: "Video Formats", value: "H.264 MP4, Split-View" },
      { label: "Batch Output", value: "PNG Sequence ZIP" },
    ],
    previewPlateIndex: 1,
    previewColormap: "viridis",
    previewNote: "Bit-exact server export mirrors interactive 2D Canvas parameters.",
  },
];

export function FeaturesShowcase() {
  const sectionRef = useRef<HTMLElement>(null);
  const [activeId, setActiveId] = useState<string>(FEATURES[0].id);

  const activeFeature =
    FEATURES.find((feature) => feature.id === activeId) ?? FEATURES[0];
  const previewPlate = DEMO_DEPTH_PLATES[activeFeature.previewPlateIndex];

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-feature-item]", {
          y: 22,
          opacity: 0,
          duration: 0.55,
          stagger: 0.08,
          ease: "power2.out",
          clearProps: "transform",
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 75%",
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
      className="border-b border-z-border bg-z-bg py-24 sm:py-32"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeader
          index="01"
          eyebrow="Capabilities"
          title="Engineered strictly for depth."
          description="No cluttered timeline tracks or heavy 3D mesh viewers—four focused subsystems built to produce clean, production-grade 2D depth maps."
        />

        <div className="mt-14 grid gap-10 lg:grid-cols-12 lg:items-start">
          {/* Interactive Editorial Feature Ledger */}
          <div className="divide-y divide-z-border border-y border-z-border lg:col-span-6">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              const isActive = feature.id === activeId;

              return (
                <div key={feature.id} data-feature-item className="relative">
                  {isActive ? (
                    <motion.span
                      layoutId="active-feature-rail"
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 w-0.5 bg-z-accent"
                      transition={{ type: "spring", stiffness: 420, damping: 36 }}
                    />
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setActiveId(feature.id)}
                    aria-pressed={isActive}
                    className={cn(
                      "flex w-full flex-col gap-3 px-4 py-6 text-left transition-colors cursor-pointer sm:px-5",
                      isActive ? "bg-z-surface/80" : "hover:bg-z-surface/40"
                    )}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <span
                          className={cn(
                            "font-mono text-xs tabular-nums",
                            isActive ? "text-z-accent" : "text-z-text-muted"
                          )}
                        >
                          {feature.index}
                        </span>
                        <h3 className="font-display text-xl font-medium tracking-[-0.02em] text-z-text-primary sm:text-2xl">
                          {feature.title}
                        </h3>
                      </div>
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0 transition-colors",
                          isActive ? "text-z-accent" : "text-z-text-muted"
                        )}
                        aria-hidden="true"
                      />
                    </div>

                    <p className="pl-7 text-sm leading-relaxed text-z-text-secondary">
                      {feature.summary}
                    </p>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Sticky Optical Inspection Preview Panel */}
          <div className="lg:sticky lg:top-24 lg:col-span-6">
            <div className="overflow-hidden rounded-lg border border-z-border bg-z-surface">
              <div className="flex items-center justify-between border-b border-z-border px-4 py-3">
                <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary">
                  <span className="h-2 w-2 rounded-full bg-z-accent" />
                  <span>{activeFeature.shortLabel}</span>
                </div>
                <Badge variant="placeholder">DEMO PLACEHOLDER</Badge>
              </div>

              <AnimatePresence mode="wait">
                <motion.div
                  key={activeFeature.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="p-4 sm:p-5"
                >
                  <div className="relative aspect-[4/3] overflow-hidden rounded border border-z-border bg-z-bg">
                    <DepthCanvasImage
                      depthSrc={previewPlate.depthSrc}
                      colormap={activeFeature.previewColormap}
                      alt={`${activeFeature.title} depth visualization preview`}
                      className="h-full w-full object-cover"
                    />
                    <div className="pointer-events-none absolute bottom-3 left-3 rounded border border-z-border bg-z-bg/90 px-2.5 py-1 font-mono text-[11px] text-z-text-primary uppercase">
                      LUT: {activeFeature.previewColormap}
                    </div>
                  </div>

                  <p className="mt-4 text-xs leading-relaxed text-z-text-secondary">
                    {activeFeature.previewNote}
                  </p>

                  <dl className="mt-5 grid grid-cols-1 gap-2.5 border-t border-z-border pt-4 sm:grid-cols-3">
                    {activeFeature.metrics.map((metric) => (
                      <div
                        key={metric.label}
                        className="rounded border border-z-border bg-z-bg p-3"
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
        </div>
      </div>
    </section>
  );
}
