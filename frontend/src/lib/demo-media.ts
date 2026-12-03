import type { DepthColormap } from "@/types/api";

export interface DemoDepthPlate {
  id: "corridor" | "sculpture" | "street";
  index: string;
  title: string;
  category: string;
  caption: string;
  sourceSrc: string;
  depthSrc: string;
  aspectClass: string;
  recommendedModel: string;
  processRes: string;
  defaultColormap: DepthColormap;
  isPlaceholderDepth: boolean;
}

/**
 * Local static demo assets for Phase 2 landing page.
 * NOTE: `depthSrc` files are clearly labeled simulated grayscale depth placeholders.
 * Replace each `*-depth.jpg` file with real Depth Anything 3 outputs once Phase 2/3
 * inference integration is complete, then flip `isPlaceholderDepth` to `false`.
 */
export const DEMO_DEPTH_PLATES: readonly DemoDepthPlate[] = [
  {
    id: "corridor",
    index: "01",
    title: "Brutalist Colonnade",
    category: "Architectural Perspective",
    caption:
      "Continuous near-to-far depth falloff across poured concrete columns and receding bays.",
    sourceSrc: "/demo/hero-corridor.jpg",
    depthSrc: "/demo/hero-corridor-depth.jpg",
    aspectClass: "aspect-[16/9]",
    recommendedModel: "DA3MONO-LARGE",
    processRes: "1008px",
    defaultColormap: "grayscale",
    isPlaceholderDepth: true,
  },
  {
    id: "sculpture",
    index: "02",
    title: "Monolith & Bust Study",
    category: "Studio Surface Relief",
    caption:
      "Fine tonal separation across carved foreground relief, staggered basalt blocks, and dark backdrop.",
    sourceSrc: "/demo/gallery-sculpture.jpg",
    depthSrc: "/demo/gallery-sculpture-depth.jpg",
    aspectClass: "aspect-[4/3]",
    recommendedModel: "DA3MONO-LARGE",
    processRes: "1008px",
    defaultColormap: "inferno",
    isPlaceholderDepth: true,
  },
  {
    id: "street",
    index: "03",
    title: "Twilight Rain Passage",
    category: "Urban Depth Layers",
    caption:
      "Foreground steel bollard isolated cleanly from midground bicycle geometry and wet horizon.",
    sourceSrc: "/demo/gallery-street.jpg",
    depthSrc: "/demo/gallery-street-depth.jpg",
    aspectClass: "aspect-[4/3]",
    recommendedModel: "DA3-BASE",
    processRes: "756px",
    defaultColormap: "turbo",
    isPlaceholderDepth: true,
  },
];
