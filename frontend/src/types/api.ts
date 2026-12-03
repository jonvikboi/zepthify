export interface RuntimeInfo {
  python_version: string;
  torch_installed: boolean;
  cuda_available: boolean;
  gpu_name: string | null;
  vram_total_mb: number | null;
  da3_package_available: boolean;
  ffmpeg_available: boolean;
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  runtime: RuntimeInfo;
}

export type DepthColormap =
  | "grayscale"
  | "grayscale-inverted"
  | "inferno"
  | "turbo"
  | "viridis"
  | "magma";

export interface DepthAdjustments {
  colormap: DepthColormap;
  invert: boolean;
  near_clip: number;
  far_clip: number;
  gamma: number;
  contrast: number;
  brightness: number;
}
