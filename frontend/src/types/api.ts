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

export interface UserRead {
  id: string;
  email: string;
  display_name: string;
  created_at: string;
}

export interface AuthSessionResponse {
  user: UserRead;
  csrf_token: string;
}

export type ProjectMediaType = "image" | "video";
export type ProjectStatus = "draft" | "processing" | "completed" | "failed";
export type ProjectSortBy = "updated_at" | "created_at" | "name";
export type ProjectSortOrder = "asc" | "desc";

export interface EditorSettingsRead {
  id: string;
  selected_model_id: string;
  process_res: number;
  colormap: string;
  invert: boolean;
  near_clip: number;
  far_clip: number;
  gamma: number;
  contrast: number;
  brightness: number;
  edge_refinement: number;
  temporal_smoothing: number;
  updated_at: string;
}

export interface MediaAssetRead {
  id: string;
  project_id: string;
  media_type: string;
  original_filename: string;
  mime_type: string;
  file_size_bytes: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  fps: number | null;
  frame_count: number | null;
  created_at: string;
}

export interface ProjectRead {
  id: string;
  owner_id: string;
  name: string;
  description: string | null;
  media_type: ProjectMediaType;
  status: ProjectStatus;
  is_favourite: boolean;
  thumbnail_url: string | null;
  last_opened_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectDetailRead extends ProjectRead {
  editor_settings: EditorSettingsRead | null;
  media_assets: MediaAssetRead[];
}

export interface ProjectListResponse {
  items: ProjectRead[];
  total: number;
}

export interface ProjectQueryParams {
  search?: string;
  media_type?: "all" | ProjectMediaType;
  status?: "all" | ProjectStatus;
  favourite_only?: boolean;
  sort_by?: ProjectSortBy;
  sort_order?: ProjectSortOrder;
}

export interface ProjectCreateInput {
  name: string;
  media_type: ProjectMediaType;
  description?: string | null;
}

export interface ProjectUpdateInput {
  name?: string;
  description?: string | null;
  is_favourite?: boolean;
  status?: ProjectStatus;
}

export interface ExportRecordRead {
  id: string;
  project_id: string;
  export_format: string;
  layout: string;
  filename: string;
  file_size_bytes: number;
  created_at: string;
}

export interface ExportListResponse {
  items: ExportRecordRead[];
  total: number;
}
