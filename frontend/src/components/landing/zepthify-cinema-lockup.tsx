"use client";

import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

interface ZepthifyCinemaLockupProps {
  className?: string;
  animateFocusPull?: boolean;
  waitForEntrance?: boolean;
}

/**
 * Shared em-proportional Zepthify emblem + cinematic Anton wordmark.
 * - Logo mark carries a luminous lime hover aura + depth-plane separation.
 * - ZEPTHIFY wordmark stays crisp solid ivory with no hover glow.
 *
 * All logo aura layers are pointer-events-none and outside layout flow so
 * getBoundingClientRect() remains invariant for the hero-to-navbar scroll morph.
 */
export function ZepthifyCinemaLockup({
  className,
  animateFocusPull = false,
  waitForEntrance = false,
}: ZepthifyCinemaLockupProps) {
  return (
    <span
      className={cn(
        "group/aura relative inline-flex items-center gap-[0.18em] select-none leading-none",
        waitForEntrance && "opacity-0",
        animateFocusPull && !waitForEntrance && "z-focus-pull",
        className
      )}
      style={
        {
          fontSize: "clamp(3.25rem, 12vw, 10.6rem)",
          ...(animateFocusPull && !waitForEntrance
            ? { animationDelay: "60ms" }
            : undefined),
        } as CSSProperties
      }
    >
      {/* Geometric Zepthify Aperture Mark — preserved full luminous hover aura */}
      <span className="relative inline-flex shrink-0 items-center justify-center">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-[0.22em] rounded-[0.22em] opacity-0 blur-[0.24em] transition-opacity duration-400 group-hover/aura:opacity-95"
          style={{
            background:
              "radial-gradient(circle at 50% 50%, rgba(181, 243, 109, 0.7) 0%, rgba(116, 153, 73, 0.3) 55%, transparent 80%)",
          }}
        />
        <svg
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className="relative h-[0.8em] w-[0.8em] shrink-0 transition-[filter,transform] duration-400 ease-out group-hover/aura:scale-[1.03] group-hover/aura:drop-shadow-[0_0_0.16em_rgba(181,243,109,0.58)]"
        >
          <rect
            x="2"
            y="2"
            width="20"
            height="20"
            rx="4"
            stroke="#2D2D33"
            strokeWidth="1.25"
            fill="#111113"
            className="transition-colors duration-300 group-hover/aura:stroke-[#B5F36D]/85"
          />
          <path
            d="M6.5 7.5H17.5L13.5 12H6.5V7.5Z"
            fill="#F4F4F5"
            className="transition-transform duration-400 ease-out group-hover/aura:-translate-y-[0.35px]"
          />
          <path
            d="M10.5 12H17.5V16.5H6.5L10.5 12Z"
            fill="#B5F36D"
            className="transition-transform duration-400 ease-out group-hover/aura:translate-y-[0.35px]"
          />
        </svg>
      </span>

      {/* Cinematic Anton Title — clean crisp solid ivory */}
      <span className="font-cinema uppercase leading-[0.86] tracking-[0.02em] text-z-text-primary">
        ZEPTHIFY
      </span>

      {/* Optical Lime Registration Pip */}
      <span
        aria-hidden="true"
        className="mb-[0.06em] inline-block h-[0.13em] w-[0.13em] self-end rounded-full bg-z-accent"
      />
    </span>
  );
}
