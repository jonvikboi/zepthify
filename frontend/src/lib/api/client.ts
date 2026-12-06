import type {
  AuthSessionResponse,
  ClearUserCacheInput,
  ClearUserCacheResponse,
  CreateProjectExportInput,
  DepthConvention,
  DepthResultRead,
  EditorSettingsRead,
  EditorSettingsUpdateInput,
  ExportEstimateResponse,
  ExportListResponse,
  ExportRecordRead,
  GpuMemoryTelemetryRead,
  HealthResponse,
  MediaAssetRead,
  ModelsCatalogResponse,
  ProcessingJobRead,
  ProjectCreateInput,
  ProjectDetailRead,
  ProjectListResponse,
  ProjectQueryParams,
  ProjectRead,
  ProjectUpdateInput,
  RevokeSessionsResponse,
  StartDepthJobInput,
  StorageUsageResponse,
  SuggestedRetry,
  UpdateAccountInput,
  UserPreferencesRead,
  UserPreferencesUpdateInput,
  UserRead,
} from "@/types/api";

const CONFIGURED_API_V1_URL =
  process.env.NEXT_PUBLIC_API_V1_URL ?? "http://localhost:8000/api/v1";

let inMemoryCsrfToken: string | null = null;

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint: string | null;
  readonly suggestedRetry: SuggestedRetry | null;

  constructor(
    status: number,
    code: string,
    message: string,
    hint: string | null = null,
    suggestedRetry: SuggestedRetry | null = null
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.hint = hint;
    this.suggestedRetry = suggestedRetry;
  }
}

/**
 * Resolves the API v1 base URL while aligning localhost vs 127.0.0.1 in local
 * development so SameSite=Lax HttpOnly cookies remain strictly same-site.
 */
export function resolveApiV1Url(): string {
  if (typeof window === "undefined") {
    return CONFIGURED_API_V1_URL;
  }

  try {
    const parsed = new URL(CONFIGURED_API_V1_URL);
    const pageHost = window.location.hostname;
    const isLocalTarget =
      parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    const isLocalPage = pageHost === "localhost" || pageHost === "127.0.0.1";
    if (isLocalTarget && isLocalPage && parsed.hostname !== pageHost) {
      parsed.hostname = pageHost;
      return parsed.toString().replace(/\/$/, "");
    }
  } catch {
    return CONFIGURED_API_V1_URL;
  }

  return CONFIGURED_API_V1_URL;
}

export function resolveApiOrigin(): string {
  const v1 = resolveApiV1Url();
  try {
    const parsed = new URL(v1);
    return parsed.origin;
  } catch {
    return "http://localhost:8000";
  }
}

export function resolveApiAssetUrl(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
    return pathOrUrl;
  }
  if (pathOrUrl.startsWith("/api/")) {
    return `${resolveApiOrigin()}${pathOrUrl}`;
  }
  return pathOrUrl;
}

function readCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("zepthify_csrf="));
  return match ? decodeURIComponent(match.split("=")[1] ?? "") : null;
}

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

function getActiveCsrfToken(): string | null {
  return inMemoryCsrfToken ?? readCsrfCookie();
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${resolveApiV1Url()}${path}`;
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");

  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;
  if (options.body !== undefined && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const csrf = getActiveCsrfToken();
    if (csrf) {
      headers.set("X-CSRF-Token", csrf);
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      method,
      headers,
      credentials: "include",
      cache: "no-store",
    });
  } catch {
    throw new ApiClientError(
      0,
      "NETWORK_ERROR",
      "Unable to reach the local Zepthify backend. Ensure FastAPI is running on port 8000."
    );
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await response.json() : null;

  if (!response.ok) {
    const errObj = payload?.error;
    const code =
      typeof errObj?.code === "string" ? errObj.code : `HTTP_${response.status}`;
    const message =
      typeof errObj?.message === "string"
        ? errObj.message
        : `Request failed with status ${response.status}.`;
    const hint = typeof errObj?.hint === "string" ? errObj.hint : null;
    const suggestedRetry =
      errObj?.details?.suggested_retry &&
      typeof errObj.details.suggested_retry === "object"
        ? (errObj.details.suggested_retry as SuggestedRetry)
        : null;
    throw new ApiClientError(response.status, code, message, hint, suggestedRetry);
  }

  return payload as T;
}

export async function fetchBackendHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/health");
}

export async function fetchModelsCatalog(): Promise<ModelsCatalogResponse> {
  return apiRequest<ModelsCatalogResponse>("/models");
}

export async function unloadResidentModel(): Promise<GpuMemoryTelemetryRead> {
  return apiRequest<GpuMemoryTelemetryRead>("/models/unload", {
    method: "POST",
  });
}

export async function fetchCurrentSession(): Promise<AuthSessionResponse | null> {
  try {
    const data = await apiRequest<AuthSessionResponse>("/auth/me");
    setCsrfToken(data.csrf_token);
    return data;
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 401) {
      setCsrfToken(null);
      return null;
    }
    throw err;
  }
}

export async function registerAccount(input: {
  email: string;
  display_name: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const data = await apiRequest<AuthSessionResponse>("/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
  setCsrfToken(data.csrf_token);
  return data;
}

export async function loginAccount(input: {
  email: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const data = await apiRequest<AuthSessionResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
  setCsrfToken(data.csrf_token);
  return data;
}

export async function logoutAccount(): Promise<void> {
  await apiRequest<{ ok: boolean }>("/auth/logout", {
    method: "POST",
  });
  setCsrfToken(null);
}

export async function updateAccount(input: UpdateAccountInput): Promise<UserRead> {
  return apiRequest<UserRead>("/auth/account", {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function revokeOtherSessions(): Promise<RevokeSessionsResponse> {
  return apiRequest<RevokeSessionsResponse>("/auth/sessions/revoke-others", {
    method: "POST",
  });
}

export async function fetchProjects(
  params: ProjectQueryParams = {}
): Promise<ProjectListResponse> {
  const searchParams = new URLSearchParams();
  if (params.search && params.search.trim()) {
    searchParams.set("search", params.search.trim());
  }
  if (params.media_type && params.media_type !== "all") {
    searchParams.set("media_type", params.media_type);
  }
  if (params.status && params.status !== "all") {
    searchParams.set("status", params.status);
  }
  if (params.favourite_only) {
    searchParams.set("favourite_only", "true");
  }
  if (params.sort_by) {
    searchParams.set("sort_by", params.sort_by);
  }
  if (params.sort_order) {
    searchParams.set("sort_order", params.sort_order);
  }

  const query = searchParams.toString();
  return apiRequest<ProjectListResponse>(
    query ? `/projects?${query}` : "/projects"
  );
}

export async function fetchProjectDetail(
  projectId: string
): Promise<ProjectDetailRead> {
  return apiRequest<ProjectDetailRead>(`/projects/${encodeURIComponent(projectId)}`);
}

export async function createProject(
  input: ProjectCreateInput
): Promise<ProjectRead> {
  return apiRequest<ProjectRead>("/projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateProject(
  projectId: string,
  input: ProjectUpdateInput
): Promise<ProjectRead> {
  return apiRequest<ProjectRead>(`/projects/${encodeURIComponent(projectId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function saveEditorSettings(
  projectId: string,
  input: EditorSettingsUpdateInput
): Promise<EditorSettingsRead> {
  return apiRequest<EditorSettingsRead>(
    `/projects/${encodeURIComponent(projectId)}/settings`,
    {
      method: "PUT",
      body: JSON.stringify(input),
    }
  );
}

/**
 * Best-effort keepalive flush invoked on route unmount, project switch, or tab unload.
 */
export function flushEditorSettingsKeepalive(
  projectId: string,
  input: EditorSettingsUpdateInput
): void {
  if (typeof window === "undefined") return;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const csrf = getActiveCsrfToken();
  if (csrf) {
    headers["X-CSRF-Token"] = csrf;
  }
  const body = JSON.stringify(input);
  // keepalive payloads are limited to ~64 KB by browsers
  if (body.length > 60_000) return;
  void fetch(
    `${resolveApiV1Url()}/projects/${encodeURIComponent(projectId)}/settings`,
    {
      method: "PUT",
      headers,
      body,
      credentials: "include",
      keepalive: true,
    }
  ).catch(() => {
    // Ignore unload network interruptions
  });
}

export function flushProjectMetadataKeepalive(
  projectId: string,
  input: ProjectUpdateInput
): void {
  if (typeof window === "undefined") return;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const csrf = getActiveCsrfToken();
  if (csrf) {
    headers["X-CSRF-Token"] = csrf;
  }
  void fetch(
    `${resolveApiV1Url()}/projects/${encodeURIComponent(projectId)}`,
    {
      method: "PATCH",
      headers,
      body: JSON.stringify(input),
      credentials: "include",
      keepalive: true,
    }
  ).catch(() => {
    // Ignore unload network interruptions
  });
}

export async function uploadProjectMedia(
  projectId: string,
  file: File,
  replace = false
): Promise<MediaAssetRead> {
  const form = new FormData();
  form.append("file", file);
  const query = replace ? "?replace=true" : "";
  return apiRequest<MediaAssetRead>(
    `/projects/${encodeURIComponent(projectId)}/media${query}`,
    {
      method: "POST",
      body: form,
    }
  );
}

export async function importProjectDepthMap(
  projectId: string,
  file: File,
  depthConvention: DepthConvention = "near_white"
): Promise<DepthResultRead> {
  const form = new FormData();
  form.append("file", file);
  const query = `?depth_convention=${encodeURIComponent(depthConvention)}`;
  return apiRequest<DepthResultRead>(
    `/projects/${encodeURIComponent(projectId)}/depth-results/import${query}`,
    {
      method: "POST",
      body: form,
    }
  );
}

export function getProjectArchiveDownloadUrl(
  projectId: string,
  options: { includeDepthCache?: boolean; includePreviews?: boolean } = {}
): string {
  const params = new URLSearchParams();
  params.set(
    "include_depth_cache",
    options.includeDepthCache === false ? "false" : "true"
  );
  params.set(
    "include_previews",
    options.includePreviews === false ? "false" : "true"
  );
  return `${resolveApiV1Url()}/projects/${encodeURIComponent(projectId)}/archive?${params.toString()}`;
}

export async function importProjectArchive(file: File): Promise<ProjectRead> {
  const form = new FormData();
  form.append("file", file);
  return apiRequest<ProjectRead>("/projects/import-archive", {
    method: "POST",
    body: form,
  });
}

export async function startProjectDepthJob(
  projectId: string,
  input: StartDepthJobInput
): Promise<ProcessingJobRead> {
  return apiRequest<ProcessingJobRead>(
    `/projects/${encodeURIComponent(projectId)}/depth-jobs`,
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export async function startProjectExportJob(
  projectId: string,
  input: CreateProjectExportInput
): Promise<ProcessingJobRead> {
  return apiRequest<ProcessingJobRead>(
    `/projects/${encodeURIComponent(projectId)}/export-jobs`,
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export async function estimateProjectExport(
  projectId: string,
  input: CreateProjectExportInput
): Promise<ExportEstimateResponse> {
  return apiRequest<ExportEstimateResponse>(
    `/projects/${encodeURIComponent(projectId)}/exports/estimate`,
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export async function fetchJobStatus(jobId: string): Promise<ProcessingJobRead> {
  return apiRequest<ProcessingJobRead>(`/jobs/${encodeURIComponent(jobId)}`);
}

export async function cancelProcessingJob(jobId: string): Promise<ProcessingJobRead> {
  return apiRequest<ProcessingJobRead>(
    `/jobs/${encodeURIComponent(jobId)}/cancel`,
    {
      method: "POST",
    }
  );
}

export function subscribeToJobEvents(
  jobId: string,
  onProgress: (job: ProcessingJobRead) => void,
  onStreamError?: () => void
): () => void {
  const url = `${resolveApiV1Url()}/jobs/${encodeURIComponent(jobId)}/events`;
  const source = new EventSource(url, { withCredentials: true });

  const handleProgress = (evt: MessageEvent<string>) => {
    try {
      const parsed = JSON.parse(evt.data) as ProcessingJobRead;
      onProgress(parsed);
      if (
        parsed.status === "completed" ||
        parsed.status === "failed" ||
        parsed.status === "cancelled"
      ) {
        source.close();
      }
    } catch {
      // Ignore malformed heartbeat
    }
  };

  source.addEventListener("progress", handleProgress as EventListener);
  source.onerror = () => {
    source.close();
    onStreamError?.();
  };

  return () => {
    source.removeEventListener("progress", handleProgress as EventListener);
    source.close();
  };
}

export async function createProjectExport(
  projectId: string,
  input: CreateProjectExportInput
): Promise<ExportRecordRead> {
  return apiRequest<ExportRecordRead>(
    `/projects/${encodeURIComponent(projectId)}/exports`,
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export const createProjectImageExport = createProjectExport;

export async function fetchExportRecord(exportId: string): Promise<ExportRecordRead> {
  return apiRequest<ExportRecordRead>(`/exports/${encodeURIComponent(exportId)}`);
}

export async function deleteExportRecord(exportId: string): Promise<void> {
  await apiRequest<void>(`/exports/${encodeURIComponent(exportId)}`, {
    method: "DELETE",
  });
}

export function getExportDownloadUrl(exportId: string): string {
  return `${resolveApiV1Url()}/exports/${encodeURIComponent(exportId)}/download`;
}

export function getExportThumbnailUrl(exportId: string): string {
  return `${resolveApiV1Url()}/exports/${encodeURIComponent(exportId)}/thumbnail`;
}

export function getExportMetadataDownloadUrl(exportId: string): string {
  return `${resolveApiV1Url()}/exports/${encodeURIComponent(exportId)}/metadata`;
}

export async function duplicateProject(projectId: string): Promise<ProjectRead> {
  return apiRequest<ProjectRead>(
    `/projects/${encodeURIComponent(projectId)}/duplicate`,
    { method: "POST" }
  );
}

export async function deleteProject(projectId: string): Promise<void> {
  await apiRequest<void>(`/projects/${encodeURIComponent(projectId)}`, {
    method: "DELETE",
  });
}

export async function fetchExports(): Promise<ExportListResponse> {
  return apiRequest<ExportListResponse>("/exports");
}

export async function fetchUserSettings(): Promise<UserPreferencesRead> {
  return apiRequest<UserPreferencesRead>("/settings");
}

export async function updateUserSettings(
  input: UserPreferencesUpdateInput
): Promise<UserPreferencesRead> {
  return apiRequest<UserPreferencesRead>("/settings", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export async function fetchStorageUsage(): Promise<StorageUsageResponse> {
  return apiRequest<StorageUsageResponse>("/settings/storage");
}

export async function clearUserCache(
  input: ClearUserCacheInput
): Promise<ClearUserCacheResponse> {
  return apiRequest<ClearUserCacheResponse>("/settings/cache/clear", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
