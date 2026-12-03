"use client";

import { MoveHorizontal } from "lucide-react";
import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { DepthCanvasImage } from "@/components/canvas/depth-canvas-image";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { DepthColormap } from "@/types/api";

interface DepthComparisonSliderProps {
  sourceSrc: string;
  depthSrc: string;
  title: string;
  colormap: DepthColormap;
  invert?: boolean;
  isPlaceholderDepth?: boolean;
  aspectClass?: string;
  initialPosition?: number;
  className?: string;
}

/**
 * Interactive Original vs. Depth split comparator.
 * Supports pointer drag, click-to-jump, and keyboard arrows (WCAG slider role).
 */
export function DepthComparisonSlider({
  sourceSrc,
  depthSrc,
  title,
  colormap,
  invert = false,
  isPlaceholderDepth = true,
  aspectClass = "aspect-[16/9]",
  initialPosition = 52,
  className,
}: DepthComparisonSliderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<number>(initialPosition);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const updatePositionFromClientX = useCallback((clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.max(4, Math.min(96, pct)));
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
    updatePositionFromClientX(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    updatePositionFromClientX(event.clientX);
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsDragging(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 3;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setPosition((p) => Math.max(4, p - step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setPosition((p) => Math.min(96, p + step));
    } else if (event.key === "Home") {
      event.preventDefault();
      setPosition(4);
    } else if (event.key === "End") {
      event.preventDefault();
      setPosition(96);
    }
  };

  const roundedPct = Math.round(position);

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={cn(
        "relative w-full overflow-hidden rounded-lg border border-z-border bg-z-bg select-none touch-none",
        aspectClass,
        isDragging ? "cursor-ew-resize" : "cursor-col-resize",
        className
      )}
    >
      {/* Underlying Depth Map Layer (HTML5 2D Canvas LUT) */}
      <div className="absolute inset-0">
        <DepthCanvasImage
          depthSrc={depthSrc}
          colormap={colormap}
          invert={invert}
          alt={`${title} — ${colormap} depth map`}
          className="h-full w-full object-cover"
        />
      </div>

      {/* Clipped Original RGB Source Layer (Left Side) */}
      <div
        className="absolute inset-0 will-change-[clip-path]"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={sourceSrc}
          alt={`${title} — original source plate`}
          draggable={false}
          className="h-full w-full object-cover"
        />
      </div>

      {/* Corner Telemetry Labels */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-2 sm:left-4 sm:top-4">
        <Badge variant="placeholder">ORIGINAL RGB</Badge>
      </div>
      <div className="pointer-events-none absolute right-3 top-3 z-10 flex flex-wrap items-center justify-end gap-2 sm:right-4 sm:top-4">
        <Badge variant="accent">{colormap.toUpperCase()} DEPTH</Badge>
        {isPlaceholderDepth ? (
          <Badge variant="placeholder" className="hidden sm:inline-flex">
            DEMO PLACEHOLDER MAP
          </Badge>
        ) : null}
      </div>

      {/* Bottom Subtle Readout */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden sm:flex items-center gap-2 rounded border border-z-border bg-z-bg/90 px-2.5 py-1 font-mono text-[11px] text-z-text-secondary tabular-nums">
        <span>WIPE {String(roundedPct).padStart(2, "0")}%</span>
        <span aria-hidden="true" className="text-z-border-strong">|</span>
        <span>DRAG OR USE ARROWS</span>
      </div>

      {/* Split Divider Line & Accessible Slider Handle */}
      <div
        role="slider"
        tabIndex={0}
        aria-label={`Compare original image and depth map for ${title}`}
        aria-valuemin={4}
        aria-valuemax={96}
        aria-valuenow={roundedPct}
        aria-valuetext={`${roundedPct}% original, ${100 - roundedPct}% depth map`}
        onKeyDown={handleKeyDown}
        style={{ left: `${position}%` }}
        className="absolute inset-y-0 z-20 -ml-px w-0.5 bg-z-accent focus-visible:outline-none"
      >
        <div
          className={cn(
            "absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-z-accent bg-z-bg text-z-accent transition-transform duration-150",
            isDragging && "scale-110 bg-z-accent text-z-accent-ink"
          )}
        >
          <MoveHorizontal className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}
