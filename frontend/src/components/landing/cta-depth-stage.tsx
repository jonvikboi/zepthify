"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowUpRight, Layers } from "lucide-react";
import { useRef, type PointerEvent } from "react";
import { DepthCanvasImage } from "@/components/canvas/depth-canvas-image";
import { Button } from "@/components/ui/button";

gsap.registerPlugin(ScrollTrigger, useGSAP);

interface CtaDepthStageProps {
  onStartCreatingClick: () => void;
  onOpenStudioClick: () => void;
}

/**
 * Interactive Optical Depth Calibration CTA Stage.
 * Pure CSS + HTML5 2D Canvas + GSAP ScrollTrigger (zero WebGL, zero React
 * re-renders on pointer move via direct CSS variable & DOM text updates).
 */
export function CtaDepthStage({
  onStartCreatingClick,
  onOpenStudioClick,
}: CtaDepthStageProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const telemetryRef = useRef<HTMLSpanElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: stageRef.current,
            start: "top 80%",
            once: true,
          },
        });

        // Subtle optical depth plane separation on the stacked planes icon
        tl.from(
          "[data-cta-plane='far']",
          { y: 12, opacity: 0, duration: 0.55, ease: "power3.out" },
          0
        )
          .from(
            "[data-cta-plane='mid']",
            { y: 6, opacity: 0, duration: 0.55, ease: "power3.out" },
            0.08
          )
          .from(
            "[data-cta-plane='near']",
            { y: 0, opacity: 0, duration: 0.55, ease: "power3.out" },
            0.16
          )
          .from(
            "[data-cta-reveal]",
            {
              y: 22,
              opacity: 0,
              duration: 0.65,
              stagger: 0.09,
              ease: "power3.out",
              clearProps: "transform",
            },
            0.12
          )
          // Unroll single opaque lime studio highlight tape behind "calibrated depth."
          .fromTo(
            "[data-cta-tape]",
            { clipPath: "inset(0 100% 0 0)" },
            {
              clipPath: "inset(0 0% 0 0)",
              duration: 0.72,
              ease: "power3.inOut",
              clearProps: "clipPath",
            },
            0.35
          );
      });

      return () => mm.revert();
    },
    { scope: sectionRef }
  );

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));

    el.style.setProperty("--mx", `${(rx * 100).toFixed(2)}%`);
    el.style.setProperty("--my", `${(ry * 100).toFixed(2)}%`);
    el.style.setProperty("--hover-on", "1");

    if (telemetryRef.current) {
      // Smooth synthetic Z-depth plane probe based on radial perspective distance
      const dx = rx - 0.5;
      const dy = ry - 0.5;
      const zDepth = Math.max(0.08, Math.min(0.99, 1 - Math.hypot(dx, dy) * 1.15));
      const px = String(Math.round(rx * 100)).padStart(3, "0");
      const py = String(Math.round(ry * 100)).padStart(3, "0");
      telemetryRef.current.textContent = `X ${px} · Y ${py} · Z ${zDepth.toFixed(2)}`;
    }
  };

  const handlePointerLeave = () => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty("--mx", "50%");
    el.style.setProperty("--my", "50%");
    el.style.setProperty("--hover-on", "0");
    if (telemetryRef.current) {
      telemetryRef.current.textContent = "X 050 · Y 050 · Z 0.86";
    }
  };

  return (
    <section
      ref={sectionRef}
      className="border-b border-z-border bg-z-surface/40 py-20 sm:py-28"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div
          ref={stageRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          style={
            {
              "--mx": "50%",
              "--my": "50%",
              "--hover-on": "0",
            } as React.CSSProperties
          }
          className="group relative overflow-hidden rounded-xl border border-z-border-strong/75 bg-[#09090B] px-6 py-16 text-center shadow-[0_28px_80px_rgba(0,0,0,0.65)] sm:px-12 sm:py-24"
        >
          {/* Ambient Masked Depth Relief Flanks (Pure HTML5 2D Canvas) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-22 transition-opacity duration-700 group-hover:opacity-30 [mask-image:radial-gradient(ellipse_at_center,transparent_26%,black_92%)]"
          >
            <DepthCanvasImage
              depthSrc="/demo/hero-corridor-depth.jpg"
              colormap="grayscale"
              alt=""
              className="h-full w-full scale-105 object-cover"
            />
          </div>

          {/* Crisp Architectural Calibration Grid */}
          <div
            aria-hidden="true"
            className="z-editorial-grid pointer-events-none absolute inset-0 opacity-45"
          />

          {/* Interactive Pointer-Tracked Optical Lime Spotlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 transition-opacity duration-500"
            style={{
              opacity: "calc(0.45 + var(--hover-on) * 0.55)",
              background:
                "radial-gradient(480px circle at var(--mx) var(--my), rgba(181, 243, 109, 0.14), rgba(181, 243, 109, 0.03) 42%, transparent 72%)",
            }}
          />

          {/* Interactive Pointer-Tracked Optical Crosshair Hairlines */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-px bg-gradient-to-b from-transparent via-z-accent/35 to-transparent transition-opacity duration-300"
            style={{
              left: "var(--mx)",
              opacity: "var(--hover-on)",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 h-px bg-gradient-to-r from-transparent via-z-accent/35 to-transparent transition-opacity duration-300"
            style={{
              top: "var(--my)",
              opacity: "var(--hover-on)",
            }}
          />

          {/* Continuous Smooth Optical Z-Depth Laser Scanline Sweep */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div className="z-scan-line h-24 w-full bg-gradient-to-b from-transparent via-z-accent/[0.08] to-transparent">
              <div className="h-px w-full bg-gradient-to-r from-transparent via-z-accent/70 to-transparent shadow-[0_0_16px_rgba(181,243,109,0.7)]" />
            </div>
          </div>

          {/* Precision Optical Viewfinder Corner Brackets */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-4 top-4 h-5 w-5 border-l-2 border-t-2 border-z-accent/60 transition-colors duration-300 group-hover:border-z-accent"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-4 top-4 h-5 w-5 border-r-2 border-t-2 border-z-accent/60 transition-colors duration-300 group-hover:border-z-accent"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-4 left-4 h-5 w-5 border-b-2 border-l-2 border-z-accent/60 transition-colors duration-300 group-hover:border-z-accent"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-4 right-4 h-5 w-5 border-b-2 border-r-2 border-z-accent/60 transition-colors duration-300 group-hover:border-z-accent"
          />

          {/* Top Viewfinder HUD Strip */}
          <div className="pointer-events-none absolute inset-x-7 top-5 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.14em] text-z-text-muted sm:inset-x-8">
            <span className="inline-flex items-center gap-2 text-z-text-secondary">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-z-accent opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-z-accent" />
              </span>
              <span className="hidden sm:inline">READY // LOCAL CUDA ENGINE</span>
              <span className="sm:hidden">CUDA READY</span>
            </span>

            <span
              ref={telemetryRef}
              className="tabular-nums text-z-accent/90"
            >
              X 050 &middot; Y 050 &middot; Z 0.86
            </span>
          </div>

          {/* Main Centered Foreground Stage */}
          <div className="relative z-10 mx-auto flex max-w-3xl flex-col items-center gap-6 pt-5 pb-4">
            {/* Animated Stacked 2D Depth-Plane Emblem */}
            <div
              aria-hidden="true"
              className="relative flex h-14 w-16 items-center justify-center"
            >
              <span
                data-cta-plane="far"
                className="absolute h-7 w-12 translate-y-2.5 rotate-[-6deg] rounded border border-z-border-strong bg-z-surface/90 transition-transform duration-500 group-hover:translate-y-4 group-hover:rotate-[-10deg]"
              />
              <span
                data-cta-plane="mid"
                className="absolute h-7 w-12 rotate-[-3deg] rounded border border-z-text-primary/35 bg-z-elevated/95 transition-transform duration-500 group-hover:rotate-[-4deg]"
              />
              <span
                data-cta-plane="near"
                className="absolute flex h-7 w-12 -translate-y-2.5 items-center justify-center rounded border border-z-accent bg-z-accent text-z-accent-ink shadow-[0_8px_24px_rgba(181,243,109,0.28)] transition-transform duration-500 group-hover:-translate-y-4 group-hover:rotate-[3deg]"
              >
                <Layers className="h-3.5 w-3.5" />
              </span>
            </div>

            <span
              data-cta-reveal
              className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-z-accent"
            >
              LOCAL AI DEPTH STUDIO
            </span>

            {/* Monumental Headline with Unrolling Opaque Lime Tape Knockout */}
            <h2
              data-cta-reveal
              className="font-display text-[clamp(2.2rem,5.4vw,4.35rem)] font-bold leading-[0.98] tracking-[-0.04em] text-z-text-primary"
            >
              <span className="block">Turn flat frames into</span>
              <span className="relative mt-1 inline-block px-3 py-1 sm:px-4">
                <span className="relative z-0 text-z-text-primary">
                  calibrated depth<span className="text-z-accent">.</span>
                </span>
                {/* Opaque Lime Tape Highlight + Crisp Obsidian Knockout */}
                <span
                  data-cta-tape
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-10"
                >
                  <span
                    className="z-tape-texture absolute inset-0 flex items-center justify-center bg-z-accent px-3 py-1 text-[#080809] sm:px-4"
                    style={{
                      clipPath: "polygon(1% 14%, 100% 4%, 99% 90%, 0% 98%)",
                    }}
                  >
                    calibrated depth.
                  </span>
                </span>
              </span>
            </h2>

            <p
              data-cta-reveal
              className="max-w-xl text-sm leading-relaxed text-z-text-secondary sm:text-base"
            >
              Run Depth Anything 3 on your own CUDA hardware, refine grayscale
              and colorized depth planes in real time at 60 FPS, and export
              lossless 16-bit stills or stabilized videos without limits.
            </p>

            {/* Primary & Secondary Studio Actions */}
            <div
              data-cta-reveal
              className="mt-2 flex flex-wrap items-center justify-center gap-3.5"
            >
              <Button
                variant="primary"
                size="lg"
                onClick={onStartCreatingClick}
                className="z-btn-outline-glow group/btn"
              >
                Start Creating
                <ArrowUpRight
                  className="h-4 w-4 transition-transform duration-200 group-hover/btn:translate-x-0.5 group-hover/btn:-translate-y-0.5"
                  aria-hidden="true"
                />
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={onOpenStudioClick}
                className="z-btn-outline-glow border border-z-border-strong/80 bg-z-surface/90 backdrop-blur-xs"
              >
                Open Studio
              </Button>
            </div>
          </div>

          {/* Bottom Viewfinder Specs Strip */}
          <div className="pointer-events-none absolute inset-x-7 bottom-5 hidden items-center justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted sm:flex sm:inset-x-8">
            <span>DA3-SMALL &bull; DA3-BASE &bull; DA3MONO-LARGE</span>
            <span>16-BIT PNG &bull; TIFF &bull; H.264 MP4 &bull; ZERO CLOUD</span>
          </div>
        </div>
      </div>
    </section>
  );
}
