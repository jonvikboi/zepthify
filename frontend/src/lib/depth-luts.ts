import type { DepthColormap } from "@/types/api";

type RGB = readonly [number, number, number];

const LUT_STOPS: Record<Exclude<DepthColormap, "grayscale" | "grayscale-inverted">, readonly RGB[]> = {
  inferno: [
    [0, 0, 4],
    [27, 12, 65],
    [74, 12, 107],
    [120, 28, 109],
    [165, 44, 96],
    [207, 68, 70],
    [237, 105, 37],
    [251, 155, 6],
    [247, 209, 61],
    [252, 255, 164],
  ],
  turbo: [
    [48, 18, 59],
    [68, 84, 196],
    [43, 156, 232],
    [26, 211, 183],
    [102, 244, 107],
    [194, 241, 52],
    [248, 195, 58],
    [246, 118, 29],
    [206, 46, 17],
    [122, 4, 3],
  ],
  viridis: [
    [68, 1, 84],
    [72, 36, 117],
    [65, 68, 135],
    [53, 95, 141],
    [42, 120, 142],
    [33, 145, 140],
    [34, 168, 132],
    [68, 191, 112],
    [122, 209, 81],
    [253, 231, 37],
  ],
  magma: [
    [0, 0, 4],
    [24, 15, 61],
    [68, 15, 118],
    [114, 31, 129],
    [158, 47, 127],
    [205, 64, 113],
    [241, 96, 93],
    [253, 150, 104],
    [254, 201, 141],
    [252, 253, 191],
  ],
};

const lutCache = new Map<string, Uint8ClampedArray>();

/**
 * Builds and caches a deterministic 256-entry RGBA lookup table (1024 bytes)
 * shared across HTML5 2D Canvas depth previews and future studio grading controls.
 */
export function getDepthLut(colormap: DepthColormap, invert = false): Uint8ClampedArray {
  const key = `${colormap}:${invert ? "1" : "0"}`;
  const cached = lutCache.get(key);
  if (cached) return cached;

  const table = new Uint8ClampedArray(256 * 4);

  for (let i = 0; i < 256; i++) {
    const rawT = i / 255;
    const t = invert ? 1 - rawT : rawT;
    let r = 0;
    let g = 0;
    let b = 0;

    if (colormap === "grayscale") {
      const v = Math.round(t * 255);
      r = v;
      g = v;
      b = v;
    } else if (colormap === "grayscale-inverted") {
      const v = Math.round((1 - t) * 255);
      r = v;
      g = v;
      b = v;
    } else {
      const stops = LUT_STOPS[colormap];
      const scaled = t * (stops.length - 1);
      const lo = Math.floor(scaled);
      const hi = Math.min(stops.length - 1, lo + 1);
      const frac = scaled - lo;
      r = Math.round(stops[lo][0] + (stops[hi][0] - stops[lo][0]) * frac);
      g = Math.round(stops[lo][1] + (stops[hi][1] - stops[lo][1]) * frac);
      b = Math.round(stops[lo][2] + (stops[hi][2] - stops[lo][2]) * frac);
    }

    const offset = i * 4;
    table[offset] = r;
    table[offset + 1] = g;
    table[offset + 2] = b;
    table[offset + 3] = 255;
  }

  lutCache.set(key, table);
  return table;
}
