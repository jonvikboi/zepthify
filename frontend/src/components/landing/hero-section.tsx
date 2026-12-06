"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useLenis } from "lenis/react";
import { ArrowDown, ArrowUpRight, Contrast } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { DepthComparisonSlider } from "@/components/canvas/depth-comparison-slider";
import { ZepthifyCinemaLockup } from "@/components/landing/zepthify-cinema-lockup";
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

const HERO_CREDITS_ROW_1 = [
  { roleTop: "ENGINE", roleBottom: "BY", value: "DEPTH ANYTHING 3" },
  { roleTop: "COMPUTE", roleBottom: "ON", value: "LOCAL CUDA BF16" },
  { roleTop: "OUTPUT", roleBottom: "IN", value: "16-BIT LINEAR Z" },
] as const;

const HERO_CREDITS_ROW_2 = [
  { roleTop: "TIMELINE", roleBottom: "FOR", value: "TEMPORAL VIDEO" },
  { roleTop: "VIEWPORT", roleBottom: "ON", value: "HTML5 2D CANVAS" },
  { roleTop: "EDITION", roleBottom: "//", value: "Z-STUDIO DA3" },
] as const;

interface HeroSectionProps {
  brandAnchorRef: RefObject<HTMLDivElement | null>;
  isBrandMorphActive?: boolean;
  entranceReady?: boolean;
  onStartCreatingClick: () => void;
}

export function HeroSection({
  brandAnchorRef,
  isBrandMorphActive = false,
  entranceReady = true,
  onStartCreatingClick,
}: HeroSectionProps) {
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
        if (stageParallaxRef.current) {
          gsap.fromTo(
            stageParallaxRef.current,
            { yPercent: 0 },
            {
              yPercent: -3,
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

  const handleScrollTo = (targetSelector: string) => {
    if (lenis) {
      lenis.scrollTo(targetSelector, { offset: -88, duration: 1.05 });
    } else {
      document.querySelector(targetSelector)?.scrollIntoView({ behavior: "auto" });
    }
  };

  return (
    <section
      id="top"
      ref={sectionRef}
      className="relative w-full overflow-x-clip border-b border-z-border bg-z-bg pt-24 pb-24 sm:pt-32 sm:pb-32"
    >
      {/* Subtle architectural hairline backdrop */}
      <div
        aria-hidden="true"
        className="z-editorial-grid pointer-events-none absolute inset-x-0 top-0 h-[580px] opacity-35 [mask-image:linear-gradient(to_bottom,black_25%,transparent_100%)]"
      />

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
        {/* Clean Monumental Hero Brand Centerpiece (morphs smoothly into Navbar on scroll) */}
        <div className="flex flex-col items-center text-center">
          <h1 aria-label="Zepthify" className="py-5 sm:py-8">
            <div
              ref={brandAnchorRef}
              className={cn(
                "inline-flex items-center",
                isBrandMorphActive && "pointer-events-none opacity-0"
              )}
            >
              <ZepthifyCinemaLockup
                animateFocusPull
                waitForEntrance={!entranceReady}
              />
            </div>
          </h1>

          {/* Condensed Cinema-Style Technical Credits */}
          <div className="mt-5 flex flex-col items-center gap-3 sm:mt-8 sm:gap-3.5">
            <div
              className={cn(
                "flex flex-wrap items-center justify-center gap-x-7 gap-y-2.5 sm:gap-x-12",
                entranceReady ? "z-focus-pull" : "opacity-0"
              )}
              style={entranceReady ? { animationDelay: "180ms" } : undefined}
            >
              {HERO_CREDITS_ROW_1.map((credit) => (
                <div
                  key={credit.value}
                  className="inline-flex items-center gap-2"
                >
                  <span className="flex flex-col text-right font-mono text-[9px] leading-[1.08] uppercase tracking-[0.12em] text-z-text-muted sm:text-[10px]">
                    <span>{credit.roleTop}</span>
                    <span>{credit.roleBottom}</span>
                  </span>
                  <span className="font-display text-base font-semibold uppercase tracking-[-0.02em] text-z-text-primary sm:text-lg md:text-xl">
                    {credit.value}
                  </span>
                </div>
              ))}
            </div>

            <div
              className={cn(
                "flex flex-wrap items-center justify-center gap-x-7 gap-y-2.5 sm:gap-x-12",
                entranceReady ? "z-focus-pull" : "opacity-0"
              )}
              style={entranceReady ? { animationDelay: "260ms" } : undefined}
            >
              {HERO_CREDITS_ROW_2.map((credit) => (
                <div
                  key={credit.value}
                  className="inline-flex items-center gap-2"
                >
                  <span className="flex flex-col text-right font-mono text-[9px] leading-[1.08] uppercase tracking-[0.12em] text-z-text-muted sm:text-[10px]">
                    <span>{credit.roleTop}</span>
                    <span>{credit.roleBottom}</span>
                  </span>
                  <span className="font-display text-sm font-medium uppercase tracking-[-0.01em] text-z-text-secondary sm:text-base">
                    {credit.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Supporting Editorial Tagline & Action Bar */}
        <div
          className={cn(
            "mt-12 grid gap-7 border-t border-dashed border-z-border/80 pt-9 sm:mt-14 sm:pt-10 lg:grid-cols-12 lg:items-end",
            entranceReady ? "z-focus-pull" : "opacity-0"
          )}
          style={entranceReady ? { animationDelay: "340ms" } : undefined}
        >
          <div className="space-y-3 lg:col-span-7">
            <h2 className="font-display text-[clamp(2.1rem,4.2vw,3.35rem)] font-semibold leading-[1.0] tracking-[-0.035em] text-z-text-primary">
              See beyond the surface<span className="text-z-accent">.</span>
            </h2>
            <p className="max-w-2xl text-base leading-relaxed text-z-text-secondary sm:text-[17px]">
              Zepthify transforms images and videos into calibrated grayscale
              and colorized depth maps using Depth Anything 3—running locally on
              your GPU with non-destructive visual grading and lossless export.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3.5 lg:col-span-5 lg:justify-end">
            <Button
              variant="primary"
              size="lg"
              onClick={onStartCreatingClick}
              className="z-btn-outline-glow h-12 px-7 text-[15px]"
            >
              Start Creating
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={() => handleScrollTo("#features")}
              className="z-btn-outline-glow h-12 px-7 text-[15px]"
            >
              Explore Features
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* Interactive Original-vs-Depth Comparison Stage */}
        <div
          id="hero-stage"
          ref={stageParallaxRef}
          className="mt-14 space-y-5 sm:mt-16"
        >
          {/* Comparator Control Bar */}
          <div className="flex flex-col gap-3 rounded-lg border border-z-border bg-z-surface p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4">
            {/* Scene Selector */}
            <div
              role="tablist"
              aria-label="Demo comparison scenes"
              className="flex flex-wrap items-center gap-2"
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
                      "z-pill-outline-glow rounded px-3.5 py-2 font-mono text-xs uppercase tracking-[0.08em] cursor-pointer",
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
            <div className="flex flex-wrap items-center gap-2">
              {HERO_COLORMAPS.map((lut) => {
                const active = colormap === lut.id;
                return (
                  <button
                    key={lut.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setColormap(lut.id)}
                    className={cn(
                      "z-pill-outline-glow rounded border px-3 py-1.5 font-mono text-xs uppercase tracking-[0.06em] cursor-pointer",
                      active
                        ? "border-z-accent/60 bg-z-accent/15 text-z-accent"
                        : "border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary"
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
                  "z-pill-outline-glow inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-mono text-xs uppercase tracking-[0.06em] cursor-pointer",
                  invert
                    ? "border-z-accent/60 bg-z-accent/15 text-z-accent"
                    : "border-z-border bg-z-bg text-z-text-secondary hover:text-z-text-primary"
                )}
              >
                <Contrast className="h-3.5 w-3.5" aria-hidden="true" />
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
              TARGET: {activePlate.recommendedModel} &bull; {activePlate.processRes} &bull; DEMO PLACEHOLDER PLATE
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
