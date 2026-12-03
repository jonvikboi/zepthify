"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useLenis } from "lenis/react";
import { ArrowDown, ArrowUpRight, Contrast } from "lucide-react";
import { useRef, useState } from "react";
import { DepthComparisonSlider } from "@/components/canvas/depth-comparison-slider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DEMO_DEPTH_PLATES } from "@/lib/demo-media";
import { cn } from "@/lib/utils";
import type { DepthColormap } from "@/types/api";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const HERO_COLORMAPS: readonly { id: DepthColormap; label: string }[] = [
  { id: "grayscale", label: "Grayscale" },
  { id: "inferno", label: "Inferno" },
  { id: "turbo", label: "Turbo" },
  { id: "viridis", label: "Viridis" },
  { id: "magma", label: "Magma" },
];

interface HeroSectionProps {
  onStartCreatingClick: () => void;
}

export function HeroSection({ onStartCreatingClick }: HeroSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const stageParallaxRef = useRef<HTMLDivElement>(null);
  const lenis = useLenis();

  const [activePlateIndex, setActivePlateIndex] = useState(0);
  const [colormap, setColormap] = useState<DepthColormap>("grayscale");
  const [invert, setInvert] = useState(false);

  const activePlate = DEMO_DEPTH_PLATES[activePlateIndex];

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        // Restrained editorial entrance timeline
        const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
        tl.from("[data-hero-reveal]", {
          y: 26,
          opacity: 0,
          duration: 0.72,
          stagger: 0.08,
          clearProps: "transform",
        });

        // Subtle bounded scroll parallax on the hero comparison stage
        if (stageParallaxRef.current) {
          gsap.fromTo(
            stageParallaxRef.current,
            { yPercent: 0 },
            {
              yPercent: -3.5,
              ease: "none",
              scrollTrigger: {
                trigger: stageParallaxRef.current,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.6,
              },
            }
          );
        }
      });

      return () => mm.revert();
    },
    { scope: sectionRef }
  );

  const handleExploreFeatures = () => {
    if (lenis) {
      lenis.scrollTo("#features", { offset: -88, duration: 1.05 });
    } else {
      document.querySelector("#features")?.scrollIntoView({ behavior: "auto" });
    }
  };

  return (
    <section
      id="top"
      ref={sectionRef}
      className="relative w-full border-b border-z-border bg-z-bg pt-28 pb-20 sm:pt-36 sm:pb-28"
    >
      {/* Subtle architectural hairline backdrop */}
      <div
        aria-hidden="true"
        className="z-editorial-grid pointer-events-none absolute inset-x-0 top-0 h-[520px] opacity-40 [mask-image:linear-gradient(to_bottom,black_30%,transparent_100%)]"
      />

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
        {/* Top Metadata Eyebrow */}
        <div
          data-hero-reveal
          className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-z-border pb-5"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge variant="accent">DEPTH ANYTHING 3</Badge>
            <Badge variant="default">LOCAL CUDA INFERENCE</Badge>
            <Badge variant="outline" className="hidden sm:inline-flex">
              16-BIT GRAYSCALE &amp; COLOR LUTS
            </Badge>
          </div>
          <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-z-text-muted tabular-nums">
            Z-STUDIO // V0.2
          </span>
        </div>

        {/* Full-width Editorial Headline + Supporting Intro & CTAs */}
        <div className="grid gap-10 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-8">
            <h1
              data-hero-reveal
              className="font-display text-[clamp(3rem,7.2vw,6.1rem)] font-semibold leading-[0.95] tracking-[-0.04em] text-z-text-primary"
            >
              See beyond
              <br />
              the surface<span className="text-z-accent">.</span>
            </h1>
          </div>

          <div className="space-y-6 lg:col-span-4 lg:pb-1.5">
            <p
              data-hero-reveal
              className="text-base leading-relaxed text-z-text-secondary md:text-[17px]"
            >
              Zepthify transforms images and videos into calibrated grayscale
              and colorized depth maps using Depth Anything 3—running locally on
              your GPU with non-destructive visual grading and lossless export.
            </p>

            <div
              data-hero-reveal
              className="flex flex-wrap items-center gap-3"
            >
              <Button
                variant="primary"
                size="lg"
                onClick={onStartCreatingClick}
              >
                Start Creating
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="lg"
                onClick={handleExploreFeatures}
              >
                Explore Features
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>

        {/* Interactive Original-vs-Depth Comparison Stage */}
        <div
          ref={stageParallaxRef}
          data-hero-reveal
          className="mt-14 space-y-4 sm:mt-16"
        >
          {/* Comparator Control Bar */}
          <div className="flex flex-col gap-3 rounded-lg border border-z-border bg-z-surface p-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Scene Selector */}
            <div
              role="tablist"
              aria-label="Demo comparison scenes"
              className="flex flex-wrap items-center gap-1.5"
            >
              {DEMO_DEPTH_PLATES.map((plate, index) => {
                const isSelected = index === activePlateIndex;
                return (
                  <button
                    key={plate.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActivePlateIndex(index)}
                    className={cn(
                      "rounded px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.08em] transition-colors cursor-pointer",
                      isSelected
                        ? "bg-z-elevated text-z-text-primary border border-z-border-strong"
                        : "text-z-text-secondary hover:text-z-text-primary border border-transparent"
                    )}
                  >
                    <span className="mr-1.5 text-z-accent">{plate.index}</span>
                    {plate.title}
                  </button>
                );
              })}
            </div>

            {/* Live HTML5 2D Canvas LUT Controls */}
            <div className="flex flex-wrap items-center gap-1.5">
              {HERO_COLORMAPS.map((lut) => {
                const active = colormap === lut.id;
                return (
                  <button
                    key={lut.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setColormap(lut.id)}
                    className={cn(
                      "rounded border px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.06em] transition-colors cursor-pointer",
                      active
                        ? "border-z-accent/60 bg-z-accent/15 text-z-accent"
                        : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
                    )}
                  >
                    {lut.label}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={invert}
                onClick={() => setInvert((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1 rounded border px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.06em] transition-colors cursor-pointer",
                  invert
                    ? "border-z-accent/60 bg-z-accent/15 text-z-accent"
                    : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
                )}
              >
                <Contrast className="h-3 w-3" aria-hidden="true" />
                Invert
              </button>
            </div>
          </div>

          {/* Interactive Split Wipe Frame */}
          <DepthComparisonSlider
            sourceSrc={activePlate.sourceSrc}
            depthSrc={activePlate.depthSrc}
            title={activePlate.title}
            colormap={colormap}
            invert={invert}
            isPlaceholderDepth={activePlate.isPlaceholderDepth}
            aspectClass="aspect-[16/10] sm:aspect-[16/9]"
          />

          {/* Calibration Caption Bar */}
          <div className="flex flex-col justify-between gap-2 px-1 font-mono text-[11px] text-z-text-secondary sm:flex-row sm:items-center">
            <p>
              <span className="text-z-text-primary">{activePlate.title}</span>
              {" — "}
              {activePlate.caption}
            </p>
            <span className="shrink-0 tabular-nums text-z-text-muted">
              TARGET: {activePlate.recommendedModel} &bull; {activePlate.processRes} &bull; PRE-INFERENCE PLACEHOLDER
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
