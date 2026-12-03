"use client";

import { useEffect, useRef } from "react";
import type { DepthColormap } from "@/types/api";

function sampleColormap(tInput: number, colormap: DepthColormap, invert: boolean): [number, number, number] {
  const t = Math.max(0, Math.min(1, invert ? 1 - tInput : tInput));

  switch (colormap) {
    case "grayscale": {
      const v = Math.round(t * 255);
      return [v, v, v];
    }
    case "grayscale-inverted": {
      const v = Math.round((1 - t) * 255);
      return [v, v, v];
    }
    case "inferno": {
      // Perceptual Inferno approximation for calibrated 2D studio ramp preview
      const r = Math.round(255 * Math.min(1, Math.max(0, 1.55 * t - 0.12)));
      const g = Math.round(255 * Math.pow(t, 1.85));
      const b = Math.round(255 * (t < 0.5 ? 1.5 * t : Math.max(0, 1.5 - 1.5 * t) + 0.35 * Math.pow(t, 4)));
      return [r, g, Math.min(255, b)];
    }
    case "turbo": {
      const r = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * t - 3))));
      const g = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * t - 2))));
      const b = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * t - 1))));
      return [r, g, b];
    }
    case "viridis": {
      const r = Math.round(255 * Math.min(1, Math.max(0.26, 0.26 + 0.74 * Math.pow(t, 2.2))));
      const g = Math.round(255 * (0.02 + 0.88 * t));
      const b = Math.round(255 * (0.33 + 0.35 * Math.sin(Math.PI * t) - 0.2 * t));
      return [r, Math.min(255, g), Math.max(0, Math.min(255, b))];
    }
    case "magma": {
      const r = Math.round(255 * Math.pow(t, 0.75));
      const g = Math.round(255 * Math.pow(t, 1.9));
      const b = Math.round(255 * (0.65 * Math.sin(Math.PI * Math.pow(t, 0.85)) + 0.35 * Math.pow(t, 3)));
      return [r, g, Math.min(255, b)];
    }
  }
}

interface DepthRampPreviewProps {
  colormap: DepthColormap;
  invert: boolean;
}

/**
 * Pure HTML5 2D Canvas calibration strip (zero WebGL / Three.js).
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

    for (let x = 0; x < width; x++) {
      const baseDepth = x / (width - 1);
      for (let y = 0; y < height; y++) {
        // Subtle synthetic relief wave to verify 2D ImageData pixel pipeline
        const relief = 0.04 * Math.sin((x / width) * Math.PI * 8) * Math.cos((y / height) * Math.PI * 3);
        const [r, g, b] = sampleColormap(baseDepth + relief, colormap, invert);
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
        height={64}
        className="h-14 w-full rounded border border-[#1F2532] bg-[#07080A]"
      />
      <div className="flex justify-between font-mono text-[11px] tabular-nums text-slate-400">
        <span>FAR 0.000</span>
        <span>MID 0.500</span>
        <span>NEAR 1.000</span>
      </div>
    </div>
  );
}
