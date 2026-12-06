export interface RuntimeInfo {
  python_version: string;
  torch_installed: boolean;
  cuda_available: boolean;
  gpu_name: string | null;
  vram_total_mb: number | null;
  da3_package_available: boolean;
  ffmpeg_available: boolean;
  ffprobe_available?: boolean;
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
  | "magma"
  | "plasma"
  | "viridis"
  | "turbo"
  | "coolwarm";

export type VideoFpsMode = "original" | "24" | "15" | "12";
export type VideoStabilizationMode = "stabilized" | "raw";
export type VideoQualityPreset = "high" | "balanced" | "compact";
export type DepthConvention = "near_white" | "far_white" | "raw_distance_z";

export interface DepthAdjustments {
  colormap: DepthColormap;
  invert: boolean;
  near_clip: number;
  far_clip: number;
  gamma: number;
  contrast: number;
  brightness: number;
  percentile_norm: boolean;
  gaussian_smoothing: number;
  edge_refinement: number;
}

export interface SavedPreset {
  id: string;
  name: string;
  colormap: DepthColormap;
  invert: boolean;
  near_clip: number;
  far_clip: number;
  gamma: number;
  contrast: number;
  brightness: number;
  percentile_norm: boolean;
  gaussian_smoothing: number;
  edge_refinement: number;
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
  gaussian_smoothing: number;
  percentile_norm: boolean;
  preferred_device: "cuda" | "cpu";
  temporal_smoothing: number;
  video_fps_mode: VideoFpsMode;
  stabilization_mode: VideoStabilizationMode;
  trim_start: number;
  trim_end: number;
  active_depth_result_id?: string | null;
  presets: SavedPreset[];
  updated_at: string;
}

export interface EditorSettingsUpdateInput {
  selected_model_id?: string;
  process_res?: number;
  colormap?: DepthColormap;
  invert?: boolean;
  near_clip?: number;
  far_clip?: number;
  gamma?: number;
  contrast?: number;
  brightness?: number;
  edge_refinement?: number;
  gaussian_smoothing?: number;
  percentile_norm?: boolean;
  preferred_device?: "cuda" | "cpu";
  temporal_smoothing?: number;
  video_fps_mode?: VideoFpsMode;
  stabilization_mode?: VideoStabilizationMode;
  trim_start?: number;
  trim_end?: number;
  active_depth_result_id?: string | null;
  presets?: SavedPreset[];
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
  video_codec?: string | null;
  audio_codec?: string | null;
  has_audio?: boolean;
  is_vfr?: boolean;
  has_strip?: boolean;
  created_at: string;
}

export interface DepthResultRead {
  id: string;
  project_id: string;
  media_asset_id: string;
  model_id: string;
  process_res: number;
  normalization_mode: string;
  device_type?: string | null;
  width?: number | null;
  height?: number | null;
  min_depth?: number | null;
  max_depth?: number | null;
  inference_ms: number | null;
  vram_peak_mb: number | null;
  frame_count?: number | null;
  fps?: number | null;
  duration_seconds?: number | null;
  stabilization_mode?: string | null;
  has_color_preview?: boolean;
  has_video_preview?: boolean;
  has_raw_video_preview?: boolean;
  has_strip?: boolean;
  created_at: string;
}

export interface SuggestedRetry {
  reason: "vram_exhausted" | "cuda_unavailable" | string;
  requires_user_consent: boolean;
  model_id: string;
  process_res: number;
  device: "cuda" | "cpu";
  description: string;
}

export interface ProcessingJobRead {
  id: string;
  project_id: string;
  media_asset_id?: string | null;
  job_type: string;
  status: string;
  stage: string;
  progress_mode?: "indeterminate" | "determinate";
  progress_pct: number;
  processed_frames?: number;
  total_frames?: number;
  cache_hit?: boolean;
  result_depth_id?: string | null;
  result_export_id?: string | null;
  error_code: string | null;
  error_message: string | null;
  suggested_retry?: SuggestedRetry | null;
  created_at: string;
  started_at?: string | null;
  completed_at: string | null;
}

export interface StartDepthJobInput {
  media_asset_id?: string | null;
  model_id?: string;
  process_res: number;
  device: "cuda" | "cpu";
  percentile_low?: number;
  percentile_high?: number;
  colorize_preview_colormap?: string | null;
  fps_mode?: VideoFpsMode;
  stabilization_mode?: VideoStabilizationMode;
  temporal_smoothing?: number;
  scene_cut_threshold?: number;
  trim_start?: number;
  trim_end?: number | null;
  force_recompute?: boolean;
}

export type ImageExportFormat =
  | "png_gray8"
  | "png_16bit"
  | "png_color"
  | "png_8bit"
  | "tiff_16bit"
  | "jpeg"
  | "npy_float32";
export type VideoExportFormat = "mp4_h264" | "webm_vp9" | "png_sequence_zip";
export type AllExportFormat = ImageExportFormat | VideoExportFormat;
export type ExportLayout = "depth_only" | "side_by_side";

export interface CreateProjectExportInput {
  depth_result_id?: string | null;
  export_format: AllExportFormat;
  layout: ExportLayout;
  output_mode?: VideoStabilizationMode;
  temporal_smoothing?: number;
  preserve_audio?: boolean;
  jpeg_quality?: number;
  quality_preset?: VideoQualityPreset;
  crf?: number | null;
  target_width?: number | null;
  target_height?: number | null;
  target_fps?: number | null;
  trim_start?: number | null;
  trim_end?: number | null;
  output_filename?: string | null;
  include_metadata_json?: boolean;
  adjustments?: DepthAdjustments;
}

export interface ExportEstimateResponse {
  media_type: ProjectMediaType;
  export_format: string;
  width: number;
  height: number;
  fps: number | null;
  frame_count: number;
  duration_seconds: number | null;
  estimated_min_bytes: number;
  estimated_max_bytes: number;
  depth_representation: string;
  is_metric_distance: boolean;
  scientific_notice: string;
}

export interface GpuMemoryTelemetryRead {
  cuda_available: boolean;
  gpu_name: string | null;
  bf16_supported: boolean;
  resident_model_id: string | null;
  resident_device: string | null;
  allocated_mb: number | null;
  reserved_mb: number | null;
  free_mb: number | null;
  total_mb: number | null;
}

export interface ModelSpecRead {
  id: string;
  preset: string;
  tier: string;
  label: string;
  backbone: string;
  params_millions: number;
  supports_confidence: boolean;
  supports_sky_mask: boolean;
  supports_temporal_attention: boolean;
  default_process_res: number;
  allowed_process_res: number[];
  recommended_vram_mb: number;
}

export interface ModelsCatalogResponse {
  default_image_model_id: string;
  default_video_model_id: string;
  default_process_res: number;
  models: ModelSpecRead[];
  gpu: GpuMemoryTelemetryRead;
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
  depth_results: DepthResultRead[];
  processing_jobs: ProcessingJobRead[];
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
  project_name?: string | null;
  depth_result_id?: string | null;
  export_format: string;
  layout: string;
  mime_type?: string;
  filename: string;
  file_size_bytes: number;
  width?: number | null;
  height?: number | null;
  duration_seconds?: number | null;
  frame_count?: number | null;
  has_thumbnail?: boolean;
  has_metadata?: boolean;
  created_at: string;
}

export interface ExportListResponse {
  items: ExportRecordRead[];
  total: number;
}

export interface UserPreferencesRead {
  default_image_model_id: string;
  default_video_model_id: string;
  default_process_res: number;
  preferred_device: "cuda" | "cpu";
  default_colormap: DepthColormap | string;
  default_image_export_format: ImageExportFormat | string;
  default_video_export_format: VideoExportFormat | string;
  default_jpeg_quality: number;
  default_video_quality: VideoQualityPreset;
  default_include_metadata: boolean;
  default_preserve_audio: boolean;
  saved_presets: SavedPreset[];
  updated_at: string;
}

export interface UserPreferencesUpdateInput {
  default_image_model_id?: string;
  default_video_model_id?: string;
  default_process_res?: number;
  preferred_device?: "cuda" | "cpu";
  default_colormap?: DepthColormap | string;
  default_image_export_format?: ImageExportFormat | string;
  default_video_export_format?: VideoExportFormat | string;
  default_jpeg_quality?: number;
  default_video_quality?: VideoQualityPreset;
  default_include_metadata?: boolean;
  default_preserve_audio?: boolean;
  saved_presets?: SavedPreset[];
}

export interface StorageCategoryUsage {
  bytes: number;
  item_count: number;
}

export interface StorageUsageResponse {
  uploads: StorageCategoryUsage;
  thumbnails: StorageCategoryUsage;
  depth_cache: StorageCategoryUsage;
  exports: StorageCategoryUsage;
  total_user_bytes: number;
  project_count: number;
  disk_free_bytes: number | null;
  disk_total_bytes: number | null;
}

export interface ClearUserCacheInput {
  target: "depth_cache" | "exports" | "all_cache";
  confirm: boolean;
}

export interface ClearUserCacheResponse {
  target: string;
  cleared_depth_results: number;
  cleared_exports: number;
  reclaimed_bytes: number;
}

export interface UpdateAccountInput {
  display_name?: string;
  current_password?: string;
  new_password?: string;
}

export interface RevokeSessionsResponse {
  revoked_count: number;
}
