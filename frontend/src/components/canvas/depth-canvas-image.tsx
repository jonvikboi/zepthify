"use client";

import { useEffect, useRef, useState } from "react";
import { getDepthLut } from "@/lib/depth-luts";
import { cn } from "@/lib/utils";
import type { DepthColormap } from "@/types/api";

interface DepthCanvasImageProps {
  depthSrc: string;
  colormap: DepthColormap;
  invert?: boolean;
  alt: string;
  className?: string;
}

/**
 * Pure HTML5 2D Canvas depth LUT renderer (zero WebGL, zero continuous RAF loop).
 * Decodes the grayscale depth plate once into an offscreen luminance buffer and
 * re-maps pixels via 256-entry RGBA lookup tables only when colormap/invert changes.
 */
export function DepthCanvasImage({
  depthSrc,
  colormap,
  invert = false,
  alt,
  className,
}: DepthCanvasImageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const luminanceRef = useRef<{
    src: string;
    width: number;
    height: number;
    data: Uint8Array;
  } | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const img = new window.Image();
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));

      const scratch = document.createElement("canvas");
      scratch.width = width;
      scratch.height = height;
      const sctx = scratch.getContext("2d", { willReadFrequently: true });
      if (!sctx) return;

      sctx.drawImage(img, 0, 0, width, height);
      const rgba = sctx.getImageData(0, 0, width, height).data;
      const lum = new Uint8Array(width * height);
      for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
        lum[i] = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
      }

      luminanceRef.current = { src: depthSrc, width, height, data: lum };
      setLoadedSrc(depthSrc);
    };
    img.src = depthSrc;

    return () => {
      cancelled = true;
    };
  }, [depthSrc]);

  useEffect(() => {
    const buffer = luminanceRef.current;
    const canvas = canvasRef.current;
    if (!buffer || buffer.src !== depthSrc || !canvas) return;

    if (canvas.width !== buffer.width || canvas.height !== buffer.height) {
      canvas.width = buffer.width;
      canvas.height = buffer.height;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const lut = getDepthLut(colormap, invert);
    const out = ctx.createImageData(buffer.width, buffer.height);
    const dst = out.data;
    const src = buffer.data;

    for (let i = 0; i < src.length; i++) {
      const lutIdx = src[i] * 4;
      const dstIdx = i * 4;
      dst[dstIdx] = lut[lutIdx];
      dst[dstIdx + 1] = lut[lutIdx + 1];
      dst[dstIdx + 2] = lut[lutIdx + 2];
      dst[dstIdx + 3] = 255;
    }

    ctx.putImageData(out, 0, 0);
  }, [depthSrc, loadedSrc, colormap, invert]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={alt}
      className={cn(
        "block h-full w-full object-cover bg-z-bg",
        className
      )}
    />
  );
}
