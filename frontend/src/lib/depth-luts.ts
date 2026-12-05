import type { DepthAdjustments, DepthColormap } from "@/types/api";

type RGB = readonly [number, number, number];

export const DEPTH_PALETTES: readonly { id: DepthColormap; label: string }[] = [
  { id: "grayscale", label: "Grayscale" },
  { id: "inferno", label: "Inferno" },
  { id: "magma", label: "Magma" },
  { id: "plasma", label: "Plasma" },
  { id: "viridis", label: "Viridis" },
  { id: "turbo", label: "Turbo" },
  { id: "coolwarm", label: "Coolwarm" },
];

const LUT_STOPS: Record<
  Exclude<DepthColormap, "grayscale" | "grayscale-inverted">,
  readonly RGB[]
> = {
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
  plasma: [
    [13, 8, 135],
    [65, 4, 157],
    [106, 0, 168],
    [143, 13, 164],
    [177, 42, 144],
    [204, 71, 120],
    [225, 100, 98],
    [242, 132, 75],
    [252, 166, 54],
    [240, 249, 33],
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
  coolwarm: [
    [59, 76, 192],
    [98, 130, 234],
    [141, 176, 254],
    [184, 208, 249],
    [221, 221, 221],
    [245, 196, 173],
    [244, 154, 123],
    [222, 96, 77],
    [180, 4, 38],
  ],
};

const lutCache = new Map<string, Uint8ClampedArray>();

export function getDepthLut(
  colormap: DepthColormap,
  invert = false
): Uint8ClampedArray {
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
      const stops = LUT_STOPS[colormap] ?? LUT_STOPS.inferno;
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

export function getPaletteCssGradient(
  colormap: DepthColormap,
  invert = false
): string {
  const lut = getDepthLut(colormap, invert);
  const stops: string[] = [];
  const sampleCount = 9;
  for (let s = 0; s < sampleCount; s++) {
    const idx = Math.round((s / (sampleCount - 1)) * 255) * 4;
    stops.push(`rgb(${lut[idx]}, ${lut[idx + 1]}, ${lut[idx + 2]})`);
  }
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

function applyGaussianBlurSeparable(
  src: Float32Array,
  width: number,
  height: number,
  sigma: number
): Float32Array {
  const s = Math.max(0.05, Math.min(12, sigma));
  const radius = Math.max(1, Math.min(18, Math.ceil(s * 2.5)));
  const kernelSize = radius * 2 + 1;
  const kernel = new Float32Array(kernelSize);
  const invTwoSigmaSq = 1 / (2 * s * s);
  let kSum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-(i * i) * invTwoSigmaSq);
    kernel[i + radius] = w;
    kSum += w;
  }
  for (let i = 0; i < kernelSize; i++) {
    kernel[i] /= kSum;
  }

  const temp = new Float32Array(src.length);
  const out = new Float32Array(src.length);

  // Horizontal pass (replicate border matching cv2.GaussianBlur BORDER_DEFAULT/REPLICATE)
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = Math.max(0, Math.min(width - 1, x + k));
        acc += src[rowOffset + sx] * kernel[k + radius];
      }
      temp[rowOffset + x] = acc;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const sy = Math.max(0, Math.min(height - 1, y + k));
        acc += temp[sy * width + x] * kernel[k + radius];
      }
      out[rowOffset + x] = acc;
    }
  }

  return out;
}

function applyEdgePreservingPass(
  src: Float32Array,
  width: number,
  height: number,
  strength: number
): Float32Array {
  const out = new Float32Array(src.length);
  const sigmaRange = 0.06 + strength * 0.14;
  const invTwoSigmaSq = 1 / (2 * sigmaRange * sigmaRange);
  const blend = Math.min(1, strength);

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const center = src[idx];
      let wSum = 0;
      let vSum = 0;
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(width - 1, x + 1);

      for (let ny = y0; ny <= y1; ny++) {
        const row = ny * width;
        for (let nx = x0; nx <= x1; nx++) {
          const val = src[row + nx];
          const diff = val - center;
          const weight = Math.exp(-(diff * diff) * invTwoSigmaSq);
          wSum += weight;
          vSum += val * weight;
        }
      }

      const filtered = wSum > 0 ? vSum / wSum : center;
      out[idx] = center + (filtered - center) * blend;
    }
  }

  return out;
}

/**
 * Full real-time non-destructive HTML5 2D Canvas depth grading renderer.
 * Mirrors backend adjustment semantics (percentile norm, smoothing, near/far clip,
 * gamma, contrast, brightness, invert, and 256-stop LUT mapping).
 */
export function renderGradedDepthToCanvas(
  canvas: HTMLCanvasElement,
  rawLum: Uint8Array,
  width: number,
  height: number,
  adj: DepthAdjustments
): void {
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const pixelCount = width * height;
  let low = 0;
  let high = 255;

  if (adj.percentile_norm) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < pixelCount; i++) {
      hist[rawLum[i]]++;
    }
    const p1Target = pixelCount * 0.01;
    const p99Target = pixelCount * 0.99;
    let acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= p1Target) {
        low = b;
        break;
      }
    }
    acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= p99Target) {
        high = b;
        break;
      }
    }
    if (high <= low) {
      low = 0;
      high = 255;
    }
  }

  const invRange = 1 / Math.max(1, high - low);
  let field: Float32Array<ArrayBufferLike> = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const v = (rawLum[i] - low) * invRange;
    field[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }

  if (adj.gaussian_smoothing > 0.05) {
    field = applyGaussianBlurSeparable(field, width, height, adj.gaussian_smoothing);
  }
  if (adj.edge_refinement > 0.02) {
    field = applyEdgePreservingPass(field, width, height, adj.edge_refinement);
  }

  const lut = getDepthLut(adj.colormap, adj.invert);
  const near = Math.min(adj.near_clip, adj.far_clip - 0.01);
  const far = Math.max(adj.far_clip, near + 0.01);
  const clipSpan = Math.max(0.01, far - near);
  const invGamma = 1 / Math.max(0.1, adj.gamma);

  const imgData = ctx.createImageData(width, height);
  const dst = imgData.data;

  for (let i = 0; i < pixelCount; i++) {
    let v = (field[i] - near) / clipSpan;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    if (invGamma !== 1) {
      v = Math.pow(v, invGamma);
    }
    v = (v - 0.5) * adj.contrast + 0.5 + adj.brightness;
    v = v < 0 ? 0 : v > 1 ? 1 : v;

    const lutOffset = Math.round(v * 255) * 4;
    const dstOffset = i * 4;
    dst[dstOffset] = lut[lutOffset];
    dst[dstOffset + 1] = lut[lutOffset + 1];
    dst[dstOffset + 2] = lut[lutOffset + 2];
    dst[dstOffset + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);
}
