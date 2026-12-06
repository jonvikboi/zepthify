"use client";

import gsap from "gsap";
import { useLenis } from "lenis/react";
import { memo, useCallback, useEffect, useRef } from "react";
import { LiquidGlassLogo } from "@/components/liquid-glass-logo";

/**
 * Exact 5-column Zepthify palette sampled from the Coolors palette spec:
 * Lime -> Studio Olive -> Structural Slate -> Obsidian -> Studio Ivory.
 */
const INTRO_BAR_COLORS = [
  "#B5F36D",
  "#749949",
  "#2D2D33",
  "#121214",
  "#F4F4F5",
] as const;

interface IntroLoaderProps {
  onRevealStart: () => void;
  onComplete: () => void;
}

export const IntroLoader = memo(function IntroLoader({
  onRevealStart,
  onComplete,
}: IntroLoaderProps) {
  const lenis = useLenis();
  const lenisRef = useRef(lenis);
  const callbacksRef = useRef({ onRevealStart, onComplete });

  const rootRef = useRef<HTMLDivElement>(null);
  const logoStageRef = useRef<HTMLDivElement>(null);
  const curtainRef = useRef<HTMLDivElement>(null);
  const barsRef = useRef<(HTMLDivElement | null)[]>([]);
  const transitionStartedRef = useRef(false);
  const finishedRef = useRef(false);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);

  useEffect(() => {
    lenisRef.current = lenis;
    if (!finishedRef.current) {
      lenis?.stop();
    }
  }, [lenis]);

  useEffect(() => {
    callbacksRef.current = { onRevealStart, onComplete };
  }, [onRevealStart, onComplete]);

  const finishIntro = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    timelineRef.current?.kill();
    timelineRef.current = null;
    document.body.style.overflow = "";
    lenisRef.current?.start();
    callbacksRef.current.onRevealStart();
    callbacksRef.current.onComplete();
  }, []);

  const runBarTransition = useCallback(() => {
    if (transitionStartedRef.current || finishedRef.current) return;
    transitionStartedRef.current = true;

    const prefersReduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    if (prefersReduced) {
      callbacksRef.current.onRevealStart();
      if (rootRef.current) {
        gsap.to(rootRef.current, {
          opacity: 0,
          duration: 0.3,
          ease: "power2.out",
          onComplete: finishIntro,
        });
      } else {
        finishIntro();
      }
      return;
    }

    const bars = barsRef.current.filter(
      (bar): bar is HTMLDivElement => bar !== null
    );
    const curtain = curtainRef.current;

    if (!curtain || bars.length === 0) {
      finishIntro();
      return;
    }

    const tl = gsap.timeline({
      onComplete: finishIntro,
    });
    timelineRef.current = tl;

    // 1. Staggered 5-bar curtain sweeps UP from bottom to cover the black logo stage.
    // Explicit `y: 0` clears the CSS class's computed pixel Y so yPercent travels 101% -> 0%.
    tl.fromTo(
      bars,
      { y: 0, yPercent: 101 },
      {
        y: 0,
        yPercent: 0,
        duration: 0.62,
        stagger: 0.065,
        ease: "power4.inOut",
      }
    )
      // Hide the black LiquidGlassLogo stage directly via DOM ref (zero React re-render)
      .add(() => {
        if (logoStageRef.current) {
          logoStageRef.current.style.visibility = "hidden";
          logoStageRef.current.style.pointerEvents = "none";
        }
      })
      // Brief intentional beat at full 5-bar palette coverage
      .to({}, { duration: 0.18 })
      // 2. Staggered 5-bar curtain sweeps DOWN offscreen to unveil the main landing page
      .to(bars, {
        y: 0,
        yPercent: 101,
        duration: 0.68,
        stagger: 0.065,
        ease: "power4.inOut",
      })
      // Delay hero blur-to-sharp entrance until the bars are nearly clear of the viewport
      .add(() => {
        callbacksRef.current.onRevealStart();
      }, "-=0.32");
  }, [finishIntro]);

  // Lock page scroll at top & bind Escape skip (runs once on mount)
  useEffect(() => {
    window.scrollTo(0, 0);
    document.body.style.overflow = "hidden";
    lenisRef.current?.stop();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        finishIntro();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = "";
      lenisRef.current?.start();
    };
  }, [finishIntro]);

  // Trigger the staggered 5-bar curtain right after LiquidGlassLogo completes its entrance.
  // At speed=1.8, logoFinishTime (1.8) finishes in ~1.0s once data-liquid-glass-ready activates.
  useEffect(() => {
    const prefersReduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    if (prefersReduced) {
      const reducedTimer = window.setTimeout(runBarTransition, 650);
      return () => window.clearTimeout(reducedTimer);
    }

    let holdTimer: number | null = null;
    const scheduleAfterReady = () => {
      if (holdTimer !== null) return;
      // ~1.0s glass drop & settle at speed 1.8 + ~0.55s crisp settled logo hold
      holdTimer = window.setTimeout(runBarTransition, 1550);
    };

    // Safety ceiling if WebGL fallback or slow decode takes longer
    const fallbackTimer = window.setTimeout(runBarTransition, 2800);

    const stage = logoStageRef.current;
    const readyTarget = stage?.querySelector(".liquid-glass-logo");

    let observer: MutationObserver | null = null;
    if (readyTarget) {
      if (readyTarget.hasAttribute("data-liquid-glass-ready")) {
        scheduleAfterReady();
      } else {
        observer = new MutationObserver(() => {
          if (readyTarget.hasAttribute("data-liquid-glass-ready")) {
            scheduleAfterReady();
            observer?.disconnect();
          }
        });
        observer.observe(readyTarget, {
          attributes: true,
          attributeFilter: ["data-liquid-glass-ready"],
        });
      }
    } else {
      scheduleAfterReady();
    }

    return () => {
      observer?.disconnect();
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      window.clearTimeout(fallbackTimer);
      timelineRef.current?.kill();
    };
  }, [runBarTransition]);

  return (
    <div
      ref={rootRef}
      aria-label="Zepthify loading sequence"
      className="fixed inset-0 z-[100] overflow-hidden"
    >
      {/* Layer 1: Pure black Liquid Glass Logo intro stage */}
      <div
        ref={logoStageRef}
        className="absolute inset-0 z-10 flex items-center justify-center bg-[#000000]"
      >
        <div className="w-full max-w-2xl px-4">
          <LiquidGlassLogo
            logo="/zepthify-logo.png"
            ending="logo"
            logoColor="original"
            depth={2.1}
            dispersion={0.8}
            relief={0.75}
            caustics={1.1}
            highlights={1.4}
            bloom={0.25}
            dropStrength={1.3}
            decay={0.8}
            echoTint={0.3}
            innerWallFocus={0.6}
            speed={1.8}
            loopDelay={1}
            aria-label="Zepthify"
            style={{ height: 480 }}
          />
        </div>

        <button
          type="button"
          onClick={finishIntro}
          className="z-pill-outline-glow absolute bottom-6 right-6 cursor-pointer rounded border border-z-border/60 bg-z-surface/60 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-z-text-muted hover:text-z-text-primary"
        >
          Skip
        </button>
      </div>

      {/* Layer 2: Staggered 5-Bar Zepthify Palette Curtain (Sweeps UP then DOWN) */}
      <div
        ref={curtainRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 grid grid-cols-5"
      >
        {INTRO_BAR_COLORS.map((color, index) => (
          <div
            key={color}
            ref={(el) => {
              barsRef.current[index] = el;
            }}
            className="z-curtain-bar relative h-full"
            style={{
              backgroundColor: color,
              width: "calc(100% + 2px)",
              marginLeft: index > 0 ? "-1px" : undefined,
              willChange: "transform",
            }}
          />
        ))}
      </div>
    </div>
  );
});
