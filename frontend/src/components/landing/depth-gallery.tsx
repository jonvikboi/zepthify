"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef, useState } from "react";
import { DepthCanvasImage } from "@/components/canvas/depth-canvas-image";
import { Badge } from "@/components/ui/badge";
import { SectionHeader } from "@/components/ui/section-header";
import { DEMO_DEPTH_PLATES } from "@/lib/demo-media";
import { cn } from "@/lib/utils";
import type { DepthColormap } from "@/types/api";

gsap.registerPlugin(ScrollTrigger, useGSAP);

type GalleryDisplayMode = "dual" | "grayscale" | "colorized";

const COLOR_LUTS: readonly { id: DepthColormap; label: string }[] = [
  { id: "inferno", label: "Inferno" },
  { id: "turbo", label: "Turbo" },
  { id: "viridis", label: "Viridis" },
  { id: "magma", label: "Magma" },
];

export function DepthGallerySection() {
  const sectionRef = useRef<HTMLElement>(null);
  const [displayMode, setDisplayMode] = useState<GalleryDisplayMode>("dual");
  const [activeLut, setActiveLut] = useState<DepthColormap>("inferno");

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-gallery-mask]", {
          clipPath: "inset(8% 0% 8% 0%)",
          opacity: 0,
          duration: 0.75,
          stagger: 0.12,
          ease: "power3.out",
          clearProps: "clipPath",
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 72%",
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
      id="gallery"
      ref={sectionRef}
      className="border-b border-z-border bg-z-surface/40 py-24 sm:py-32"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeader
            index="02"
            eyebrow="Depth Map Gallery"
            title="Grayscale fidelity. Scientific color."
            description="Inspect linear 16-bit luminance ramps for compositing alongside perceptual color LUTs for instant surface relief inspection."
          />

          {/* Gallery Mode & LUT Switcher */}
          <div className="flex flex-col gap-2.5 sm:items-end">
            <div
              role="group"
              aria-label="Gallery view mode"
              className="inline-flex rounded-md border border-z-border bg-z-bg p-1"
            >
              {(
                [
                  { id: "dual", label: "Grayscale + Color" },
                  { id: "grayscale", label: "Grayscale" },
                  { id: "colorized", label: "Colorized" },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={displayMode === mode.id}
                  onClick={() => setDisplayMode(mode.id)}
                  className={cn(
                    "rounded px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.06em] transition-colors cursor-pointer",
                    displayMode === mode.id
                      ? "bg-z-elevated text-z-text-primary"
                      : "text-z-text-secondary hover:text-z-text-primary"
                  )}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            {displayMode !== "grayscale" ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted">
                  LUT:
                </span>
                {COLOR_LUTS.map((lut) => (
                  <button
                    key={lut.id}
                    type="button"
                    aria-pressed={activeLut === lut.id}
                    onClick={() => setActiveLut(lut.id)}
                    className={cn(
                      "rounded border px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.06em] transition-colors cursor-pointer",
                      activeLut === lut.id
                        ? "border-z-accent/60 bg-z-accent/15 text-z-accent"
                        : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
                    )}
                  >
                    {lut.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {/* Editorial Gallery Plates */}
        <div className="mt-14 space-y-8">
          {DEMO_DEPTH_PLATES.map((plate) => (
            <article
              key={plate.id}
              data-gallery-mask
              className="overflow-hidden rounded-lg border border-z-border bg-z-surface"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-z-border px-4 py-3 sm:px-5">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs text-z-accent tabular-nums">
                    {plate.index}
                  </span>
                  <h3 className="font-display text-base font-medium text-z-text-primary sm:text-lg">
                    {plate.title}
                  </h3>
                  <span className="hidden text-xs text-z-text-muted sm:inline">
                    &bull; {plate.category}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="default">{plate.recommendedModel}</Badge>
                  <Badge variant="outline">{plate.processRes}</Badge>
                  {plate.isPlaceholderDepth ? (
                    <Badge variant="placeholder">PLACEHOLDER DEMO MAP</Badge>
                  ) : null}
                </div>
              </div>

              <div
                className={cn(
                  "grid gap-px bg-z-border",
                  displayMode === "dual" ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
                )}
              >
                {displayMode !== "colorized" ? (
                  <div className="relative bg-z-bg">
                    <div className={cn("w-full overflow-hidden", plate.aspectClass)}>
                      <DepthCanvasImage
                        depthSrc={plate.depthSrc}
                        colormap="grayscale"
                        alt={`${plate.title} — 16-bit grayscale depth map placeholder`}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <span className="pointer-events-none absolute bottom-3 left-3 rounded border border-z-border bg-z-bg/90 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-primary">
                      GRAYSCALE · LINEAR Z
                    </span>
                  </div>
                ) : null}

                {displayMode !== "grayscale" ? (
                  <div className="relative bg-z-bg">
                    <div className={cn("w-full overflow-hidden", plate.aspectClass)}>
                      <DepthCanvasImage
                        depthSrc={plate.depthSrc}
                        colormap={activeLut}
                        alt={`${plate.title} — ${activeLut} colorized depth map placeholder`}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <span className="pointer-events-none absolute bottom-3 left-3 rounded border border-z-accent/40 bg-z-bg/90 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-z-accent">
                      COLORIZED · {activeLut.toUpperCase()}
                    </span>
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
