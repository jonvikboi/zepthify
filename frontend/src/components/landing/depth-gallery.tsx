"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef, useState } from "react";
import { DepthCanvasImage } from "@/components/canvas/depth-canvas-image";
import { Badge } from "@/components/ui/badge";
import { TapeHeading } from "@/components/ui/tape-heading";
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
        // Pure GPU transform + opacity reveal for canvas cards (zero canvas blur overhead)
        gsap.from("[data-gallery-col]", {
          y: 26,
          opacity: 0,
          duration: 0.68,
          stagger: 0.1,
          ease: "power3.out",
          clearProps: "transform",
          scrollTrigger: {
            trigger: "[data-gallery-grid]",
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
      id="gallery"
      ref={sectionRef}
      className="relative overflow-x-clip border-b border-z-border bg-z-surface/40 py-24 sm:py-32"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Centered Monumental Gallery Header with Opaque Animated Studio Tape */}
        <div className="mx-auto flex max-w-3xl flex-col items-center pb-10 text-center sm:pb-12">
          <div className="mb-2 inline-flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.16em]">
            <span className="text-z-accent tabular-nums">02</span>
            <span className="h-px w-5 bg-z-border-strong" aria-hidden="true" />
            <span className="text-z-text-secondary">Depth Map Gallery</span>
          </div>

          <TapeHeading
            text="Grayscale & scientific color"
            accentPeriod
            variant="diagonal-down"
            className="text-[clamp(2.35rem,5.6vw,4.6rem)] font-bold leading-[0.94] tracking-[-0.045em]"
          />

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-z-text-secondary sm:text-base">
            Inspect linear 16-bit luminance ramps for compositing side-by-side
            with perceptual LUT palettes on live HTML5 2D Canvas.
          </p>
        </div>

        {/* Centered Interactive View Mode & LUT Bar */}
        <div className="mb-10 flex flex-col items-center justify-center gap-3 sm:flex-row sm:flex-wrap">
          <div
            role="group"
            aria-label="Gallery view mode"
            className="inline-flex rounded-md border border-z-border bg-z-bg p-1"
          >
            {(
              [
                { id: "dual", label: "Split Gray + Color" },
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
                  "z-pill-outline-glow rounded border border-transparent px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.06em] cursor-pointer",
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
            <div className="flex flex-wrap items-center justify-center gap-1.5">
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
                    "z-pill-outline-glow rounded border px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.06em] cursor-pointer",
                    activeLut === lut.id
                      ? "border-z-accent/60 bg-z-accent/15 text-z-accent"
                      : "border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary"
                  )}
                >
                  {lut.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Neat 3-Column Dashed Editorial Grid with Circular/Oval Depth Lens Medallions */}
        <div
          data-gallery-grid
          className="grid grid-cols-1 divide-y divide-dashed divide-z-border-strong/75 border-y border-dashed border-z-border-strong/75 md:grid-cols-3 md:divide-x md:divide-y-0"
        >
          {DEMO_DEPTH_PLATES.map((plate) => (
            <article
              key={plate.id}
              data-gallery-col
              className="group flex flex-col items-center px-6 py-10 text-center transition-colors duration-300 hover:bg-z-bg/45 sm:px-8 sm:py-12"
            >
              {/* Plate Index & Model Spec Header */}
              <div className="mb-7 flex w-full items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.12em]">
                <span className="text-z-accent font-semibold tabular-nums">
                  PLATE {plate.index}
                </span>
                <span className="text-z-text-muted tabular-nums">
                  {plate.recommendedModel} &bull; {plate.processRes}
                </span>
              </div>

              {/* Circular / Gently Oval Optical Depth Lens Medallion */}
              <div className="relative mb-8 aspect-[10/11] w-full max-w-[278px] overflow-hidden rounded-full bg-z-bg ring-1 ring-z-border-strong/85 shadow-[0_20px_50px_rgba(0,0,0,0.45)] transition-all duration-500 group-hover:ring-z-accent/70">
                {displayMode === "dual" ? (
                  <div className="relative h-full w-full transition-transform duration-700 ease-out group-hover:scale-105">
                    <div
                      className="absolute inset-0"
                      style={{ clipPath: "inset(0 50% 0 0)" }}
                    >
                      <DepthCanvasImage
                        depthSrc={plate.depthSrc}
                        colormap="grayscale"
                        alt={`${plate.title} — linear grayscale depth hemisphere`}
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <div
                      className="absolute inset-0"
                      style={{ clipPath: "inset(0 0 0 50%)" }}
                    >
                      <DepthCanvasImage
                        depthSrc={plate.depthSrc}
                        colormap={activeLut}
                        alt={`${plate.title} — ${activeLut} colorized depth hemisphere`}
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-z-accent/80 shadow-[0_0_12px_rgba(181,243,109,0.5)]"
                    />
                  </div>
                ) : (
                  <div className="h-full w-full transition-transform duration-700 ease-out group-hover:scale-105">
                    <DepthCanvasImage
                      depthSrc={plate.depthSrc}
                      colormap={
                        displayMode === "grayscale" ? "grayscale" : activeLut
                      }
                      alt={`${plate.title} — ${
                        displayMode === "grayscale"
                          ? "linear grayscale"
                          : activeLut
                      } depth map placeholder`}
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}

                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-white/10"
                />

                <span className="pointer-events-none absolute bottom-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-z-border-strong/80 bg-z-bg/92 px-3 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-z-text-primary">
                  {displayMode === "dual"
                    ? `GRAY / ${activeLut.toUpperCase()}`
                    : displayMode === "grayscale"
                      ? "LINEAR GRAYSCALE"
                      : activeLut.toUpperCase()}
                </span>
              </div>

              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-z-text-muted">
                {plate.category}
              </span>
              <h3 className="mt-1.5 font-display text-xl font-semibold tracking-[-0.025em] text-z-text-primary">
                {plate.title}
              </h3>
              <p className="mt-2.5 max-w-xs text-xs leading-relaxed text-z-text-secondary sm:text-[13px]">
                {plate.caption}
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                {plate.isPlaceholderDepth ? (
                  <Badge variant="placeholder">PLACEHOLDER DEMO MAP</Badge>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
