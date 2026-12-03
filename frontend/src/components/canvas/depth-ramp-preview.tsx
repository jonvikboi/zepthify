"use client";

import { useEffect, useRef } from "react";
import { getDepthLut } from "@/lib/depth-luts";
import type { DepthColormap } from "@/types/api";

interface DepthRampPreviewProps {
  colormap: DepthColormap;
  invert: boolean;
}

/**
 * Pure HTML5 2D Canvas calibration strip using shared 256-stop LUTs (zero WebGL).
 */
export function DepthRampPreview({ colormap, invert }: DepthRampPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const imageData = ctx.createImageData(width, height);
    const data = imageData.data;
    const lut = getDepthLut(colormap, invert);

    for (let x = 0; x < width; x++) {
      const baseIdx = Math.round((x / (width - 1)) * 255);
      const lutOffset = baseIdx * 4;
      const r = lut[lutOffset];
      const g = lut[lutOffset + 1];
      const b = lut[lutOffset + 2];

      for (let y = 0; y < height; y++) {
        const idx = (y * width + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
  }, [colormap, invert]);

  return (
    <div className="space-y-2">
      <canvas
        ref={canvasRef}
        width={560}
        height={48}
        className="h-12 w-full rounded border border-z-border bg-z-bg"
      />
      <div className="flex justify-between font-mono text-[11px] tabular-nums text-z-text-secondary">
        <span>FAR 0.000</span>
        <span>MID 0.500</span>
        <span>NEAR 1.000</span>
      </div>
    </div>
  );
}
