"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef } from "react";
import { cn } from "@/lib/utils";

gsap.registerPlugin(ScrollTrigger, useGSAP);

export type TapeVariant = "diagonal-up" | "diagonal-down" | "horizontal-cross";

const TAPE_POLYGONS: Record<TapeVariant, string> = {
  "diagonal-up": "polygon(6% 72%, 92% 14%, 96% 52%, 10% 100%)",
  "diagonal-down": "polygon(8% 14%, 94% 66%, 90% 100%, 4% 50%)",
  "horizontal-cross": "polygon(2% 36%, 96% 24%, 98% 68%, 4% 80%)",
};

interface TapeHeadingProps {
  text: string;
  accentPeriod?: boolean;
  variant?: TapeVariant;
  className?: string;
  wrapperClassName?: string;
}

/**
 * Editorial section heading crossed by a single 100% opaque lime studio tape
 * strip that unrolls via GPU-composited clip-path reveal on scroll.
 *
 * Dual-layer knockout text renders pure ivory (#F4F4F5) over obsidian (#080809)
 * and crisp obsidian ink (#080809) wherever overlapped by the opaque lime tape.
 */
export function TapeHeading({
  text,
  accentPeriod = false,
  variant = "diagonal-up",
  className,
  wrapperClassName,
}: TapeHeadingProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const polygon = TAPE_POLYGONS[variant];

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: containerRef.current,
            start: "top 84%",
            once: true,
          },
        });

        tl.from(
          "[data-tape-base]",
          {
            y: 16,
            opacity: 0,
            duration: 0.55,
            ease: "power3.out",
            clearProps: "transform",
          },
          0
        );

        // Single opaque tape strip unrolling smoothly left -> right across the heading
        tl.fromTo(
          "[data-tape-strip]",
          { clipPath: "inset(0 100% 0 0)" },
          {
            clipPath: "inset(0 0% 0 0)",
            duration: 0.68,
            ease: "power3.inOut",
            clearProps: "clipPath",
          },
          0.14
        );
      });

      return () => mm.revert();
    },
    { scope: containerRef }
  );

  const headingClasses = cn(
    "font-display font-bold leading-[0.98] tracking-[-0.04em]",
    className
  );

  const paddingClasses = "px-4 py-3 sm:px-6 sm:py-4";

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative inline-block max-w-full select-none",
        paddingClasses,
        wrapperClassName
      )}
    >
      {/* Base semantic heading — pure ivory over obsidian */}
      <h2
        data-tape-base
        className={cn("relative z-0 text-z-text-primary", headingClasses)}
      >
        {text}
        {accentPeriod ? <span className="text-z-accent">.</span> : null}
      </h2>

      {/* Single opaque signature lime tape strip (#B5F36D) + obsidian knockout ink */}
      <div
        data-tape-strip
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10"
      >
        <div
          className={cn(
            "z-tape-texture absolute inset-0 bg-z-accent shadow-[0_6px_20px_rgba(0,0,0,0.35)]",
            paddingClasses
          )}
          style={{ clipPath: polygon }}
        >
          <span className={cn("block text-[#080809]", headingClasses)}>
            {text}
            {accentPeriod ? <span>.</span> : null}
          </span>
        </div>
      </div>
    </div>
  );
}
