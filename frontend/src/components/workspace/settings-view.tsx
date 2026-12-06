"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  HardDrive,
  Keyboard,
  Loader2,
  LogOut,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { EDITOR_SHORTCUTS } from "@/components/editor/editor-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useLogout } from "@/hooks/use-auth";
import {
  ApiClientError,
  clearUserCache,
  fetchBackendHealth,
  fetchModelsCatalog,
  fetchStorageUsage,
  fetchUserSettings,
  revokeOtherSessions,
  unloadResidentModel,
  updateAccount,
  updateUserSettings,
} from "@/lib/api/client";
import { DEPTH_PALETTES } from "@/lib/depth-luts";
import type {
  ClearUserCacheInput,
  DepthColormap,
  ImageExportFormat,
  UserRead,
  VideoExportFormat,
  VideoQualityPreset,
} from "@/types/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const PROCESS_RESOLUTIONS = [378, 504, 644, 756, 896, 1008] as const;

export function SettingsView({ user }: { user: UserRead }) {
  const queryClient = useQueryClient();
  const logoutMutation = useLogout();

  const prefsQuery = useQuery({
    queryKey: ["settings", "preferences"],
    queryFn: fetchUserSettings,
  });
  const storageQuery = useQuery({
    queryKey: ["settings", "storage"],
    queryFn: fetchStorageUsage,
  });
  const modelsQuery = useQuery({
    queryKey: ["models", "catalog"],
    queryFn: fetchModelsCatalog,
  });
  const healthQuery = useQuery({
    queryKey: ["system", "health"],
    queryFn: fetchBackendHealth,
  });

  const [prefsBanner, setPrefsBanner] = useState<string | null>(null);
  const [accountBanner, setAccountBanner] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [cacheBanner, setCacheBanner] = useState<string | null>(null);
  const [pendingCacheTarget, setPendingCacheTarget] = useState<
    ClearUserCacheInput["target"] | null
  >(null);

  const [displayNameDraft, setDisplayNameDraft] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const updatePrefsMutation = useMutation({
    mutationFn: updateUserSettings,
    onSuccess: () => {
      setPrefsBanner("Preferences saved for future projects and exports.");
      void queryClient.invalidateQueries({ queryKey: ["settings", "preferences"] });
    },
  });

  const clearCacheMutation = useMutation({
    mutationFn: (target: ClearUserCacheInput["target"]) =>
      clearUserCache({ target, confirm: true }),
    onSuccess: (res) => {
      setPendingCacheTarget(null);
      setCacheBanner(
        `Reclaimed ${formatBytes(res.reclaimed_bytes)} (${res.cleared_depth_results} cached depth results, ${res.cleared_exports} exports removed for your account).`
      );
      void queryClient.invalidateQueries({ queryKey: ["settings", "storage"] });
      void queryClient.invalidateQueries({ queryKey: ["exports"] });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const unloadGpuMutation = useMutation({
    mutationFn: unloadResidentModel,
    onSuccess: () => {
      setCacheBanner("Unloaded resident Depth Anything 3 checkpoint from GPU VRAM.");
      void queryClient.invalidateQueries({ queryKey: ["models", "catalog"] });
    },
  });

  const accountMutation = useMutation({
    mutationFn: updateAccount,
    onSuccess: () => {
      setAccountError(null);
      setAccountBanner("Account settings updated.");
      setCurrentPassword("");
      setNewPassword("");
      void queryClient.invalidateQueries({ queryKey: ["auth"] });
    },
    onError: (err) => {
      setAccountBanner(null);
      setAccountError(
        err instanceof ApiClientError ? err.message : "Failed to update account."
      );
    },
  });

  const revokeOthersMutation = useMutation({
    mutationFn: revokeOtherSessions,
    onSuccess: (res) => {
      setAccountError(null);
      setAccountBanner(
        `Revoked ${res.revoked_count} other session${res.revoked_count === 1 ? "" : "s"}.`
      );
    },
  });

  const handleAccountSubmit = (e: FormEvent) => {
    e.preventDefault();
    setAccountError(null);
    setAccountBanner(null);
    const effectiveName = (displayNameDraft ?? user.display_name).trim();
    const payload: {
      display_name?: string;
      current_password?: string;
      new_password?: string;
    } = {};
    if (effectiveName && effectiveName !== user.display_name) {
      payload.display_name = effectiveName;
    }
    if (newPassword) {
      payload.current_password = currentPassword;
      payload.new_password = newPassword;
    }
    if (!payload.display_name && !payload.new_password) {
      setAccountBanner("No account changes to save.");
      return;
    }
    accountMutation.mutate(payload);
  };

  const prefs = prefsQuery.data;
  const storage = storageQuery.data;
  const gpu = modelsQuery.data?.gpu;
  const models = modelsQuery.data?.models ?? [
    { id: "depth-anything/DA3-SMALL", label: "DA3 Small (Fast & Temporal)" },
    { id: "depth-anything/DA3-BASE", label: "DA3 Base (Balanced Studio Default)" },
    { id: "depth-anything/DA3MONO-LARGE", label: "DA3 Mono Large (Maximum Detail)" },
  ];

  const totalUserBytes = Math.max(1, storage?.total_user_bytes ?? 0);

  return (
    <section className="space-y-8">
      {/* Page Header */}
      <div className="space-y-1.5 border-b border-z-border pb-6">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-z-accent">
          WORKSPACE / STUDIO PREFERENCES &amp; TELEMETRY
        </p>
        <h1 className="font-display text-2xl font-semibold tracking-[-0.03em] text-z-text-primary sm:text-3xl">
          Settings
        </h1>
        <p className="text-sm text-z-text-secondary">
          Configure default Depth Anything 3 inference models, palettes, export formats, per-user cache storage, GPU VRAM, shortcuts, and local account security.
        </p>
      </div>

      {prefsBanner ? (
        <div className="flex items-center gap-2 rounded-md border border-z-accent/40 bg-z-accent/10 px-4 py-2.5 text-xs text-z-text-primary">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-z-accent" aria-hidden="true" />
          <span>{prefsBanner}</span>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* 1. AI INFERENCE & PALETTE DEFAULTS */}
        <div className="space-y-4 rounded-lg border border-z-border bg-z-surface p-6">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            Default AI Model &amp; Grading
          </div>

          {prefs ? (
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <label
                  htmlFor="pref-img-model"
                  className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                >
                  Default Image Model
                </label>
                <select
                  id="pref-img-model"
                  value={prefs.default_image_model_id}
                  onChange={(e) =>
                    updatePrefsMutation.mutate({
                      default_image_model_id: e.target.value,
                    })
                  }
                  className="h-9 w-full rounded border border-z-border bg-z-bg px-3 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pref-vid-model"
                  className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                >
                  Default Video Model
                </label>
                <select
                  id="pref-vid-model"
                  value={prefs.default_video_model_id}
                  onChange={(e) =>
                    updatePrefsMutation.mutate({
                      default_video_model_id: e.target.value,
                    })
                  }
                  className="h-9 w-full rounded border border-z-border bg-z-bg px-3 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1.5">
                  <label
                    htmlFor="pref-res"
                    className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                  >
                    Resolution
                  </label>
                  <select
                    id="pref-res"
                    value={prefs.default_process_res}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        default_process_res: Number(e.target.value),
                      })
                    }
                    className="h-9 w-full rounded border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                  >
                    {PROCESS_RESOLUTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}px
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pref-device"
                    className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                  >
                    Device
                  </label>
                  <select
                    id="pref-device"
                    value={prefs.preferred_device}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        preferred_device:
                          e.target.value === "cpu" ? "cpu" : "cuda",
                      })
                    }
                    className="h-9 w-full rounded border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                  >
                    <option value="cuda">CUDA GPU</option>
                    <option value="cpu">CPU Fallback</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pref-palette"
                    className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                  >
                    Default Palette
                  </label>
                  <select
                    id="pref-palette"
                    value={prefs.default_colormap}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        default_colormap: e.target.value as DepthColormap,
                      })
                    }
                    className="h-9 w-full rounded border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                  >
                    {DEPTH_PALETTES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          ) : (
            <div className="h-44 animate-pulse rounded border border-z-border bg-z-bg" />
          )}
        </div>

        {/* 2. EXPORT PREFERENCES */}
        <div className="space-y-4 rounded-lg border border-z-border bg-z-surface p-6">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
            <Download className="h-4 w-4" aria-hidden="true" />
            Export Preferences
          </div>

          {prefs ? (
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1.5">
                  <label
                    htmlFor="pref-img-export"
                    className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                  >
                    Default Image Format
                  </label>
                  <select
                    id="pref-img-export"
                    value={prefs.default_image_export_format}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        default_image_export_format:
                          e.target.value as ImageExportFormat,
                      })
                    }
                    className="h-9 w-full rounded border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                  >
                    <option value="png_16bit">16-Bit Grayscale PNG</option>
                    <option value="png_gray8">8-Bit Grayscale PNG</option>
                    <option value="png_color">Colorized PNG</option>
                    <option value="jpeg">JPEG</option>
                    <option value="npy_float32">Raw Float32 .npy</option>
                    <option value="tiff_16bit">16-Bit TIFF</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pref-vid-export"
                    className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                  >
                    Default Video Format
                  </label>
                  <select
                    id="pref-vid-export"
                    value={prefs.default_video_export_format}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        default_video_export_format:
                          e.target.value as VideoExportFormat,
                      })
                    }
                    className="h-9 w-full rounded border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                  >
                    <option value="mp4_h264">MP4 (H.264)</option>
                    <option value="webm_vp9">WebM (VP9)</option>
                    <option value="png_sequence_zip">PNG Sequence (.zip)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1.5">
                  <label
                    htmlFor="pref-jpeg-q"
                    className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                  >
                    JPEG Quality ({prefs.default_jpeg_quality}%)
                  </label>
                  <input
                    id="pref-jpeg-q"
                    type="range"
                    min={50}
                    max={100}
                    value={prefs.default_jpeg_quality}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        default_jpeg_quality: Number(e.target.value),
                      })
                    }
                    className="mt-2 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-z-elevated accent-[#B5F36D]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pref-vid-q"
                    className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                  >
                    Video Encoding Preset
                  </label>
                  <select
                    id="pref-vid-q"
                    value={prefs.default_video_quality}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        default_video_quality:
                          e.target.value as VideoQualityPreset,
                      })
                    }
                    className="h-9 w-full rounded border border-z-border bg-z-bg px-2.5 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
                  >
                    <option value="high">High (Master CRF)</option>
                    <option value="balanced">Balanced (Studio)</option>
                    <option value="compact">Compact</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 border-t border-z-border pt-3">
                <label className="flex items-center justify-between gap-2 text-xs text-z-text-secondary cursor-pointer">
                  <span>Include companion metadata JSON by default</span>
                  <input
                    type="checkbox"
                    checked={prefs.default_include_metadata}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        default_include_metadata: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#B5F36D]"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-xs text-z-text-secondary cursor-pointer">
                  <span>Preserve original video audio by default</span>
                  <input
                    type="checkbox"
                    checked={prefs.default_preserve_audio}
                    onChange={(e) =>
                      updatePrefsMutation.mutate({
                        default_preserve_audio: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#B5F36D]"
                  />
                </label>
              </div>
            </div>
          ) : (
            <div className="h-44 animate-pulse rounded border border-z-border bg-z-bg" />
          )}
        </div>

        {/* 3. STORAGE USAGE & CACHE MANAGEMENT */}
        <div className="space-y-4 rounded-lg border border-z-border bg-z-surface p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
              <HardDrive className="h-4 w-4" aria-hidden="true" />
              Storage Usage &amp; Cache Management
            </div>
            {storage ? (
              <Badge variant="default" className="tabular-nums">
                {formatBytes(storage.total_user_bytes)} Used
              </Badge>
            ) : null}
          </div>

          {cacheBanner ? (
            <div className="rounded border border-z-accent/40 bg-z-accent/10 px-3 py-2 text-xs text-z-text-primary">
              {cacheBanner}
            </div>
          ) : null}

          {storage ? (
            <div className="space-y-3">
              {(
                [
                  {
                    label: "Source Media Uploads",
                    bytes: storage.uploads.bytes,
                    count: storage.uploads.item_count,
                    note: "Protected",
                  },
                  {
                    label: "Cached Depth Predictions",
                    bytes: storage.depth_cache.bytes,
                    count: storage.depth_cache.item_count,
                    note: "Clearable",
                  },
                  {
                    label: "Rendered Exports",
                    bytes: storage.exports.bytes,
                    count: storage.exports.item_count,
                    note: "Clearable",
                  },
                  {
                    label: "Preview Thumbnails & Strips",
                    bytes: storage.thumbnails.bytes,
                    count: storage.thumbnails.item_count,
                    note: "Indexed",
                  },
                ] as const
              ).map((row) => {
                const pct =
                  storage.total_user_bytes > 0
                    ? Math.round((row.bytes / totalUserBytes) * 100)
                    : 0;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-z-text-secondary">
                        {row.label}{" "}
                        <span className="font-mono text-[10px] text-z-text-muted">
                          ({row.count})
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-z-text-primary tabular-nums">
                        {formatBytes(row.bytes)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-z-bg">
                      <div
                        style={{ width: `${Math.max(row.bytes > 0 ? 4 : 0, pct)}%` }}
                        className="h-full rounded-full bg-z-accent"
                      />
                    </div>
                  </div>
                );
              })}

              {storage.disk_free_bytes && storage.disk_total_bytes ? (
                <p className="pt-1 font-mono text-[10px] text-z-text-muted tabular-nums">
                  Local Drive Free Space: {formatBytes(storage.disk_free_bytes)} of{" "}
                  {formatBytes(storage.disk_total_bytes)}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 border-t border-z-border pt-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={storage.depth_cache.item_count === 0}
                  onClick={() => setPendingCacheTarget("depth_cache")}
                >
                  <Database className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear My Depth Cache
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={storage.exports.item_count === 0}
                  onClick={() => setPendingCacheTarget("exports")}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear My Exports
                </Button>
              </div>
            </div>
          ) : (
            <div className="h-44 animate-pulse rounded border border-z-border bg-z-bg" />
          )}
        </div>

        {/* 4. GPU & RUNTIME INFORMATION */}
        <div className="space-y-4 rounded-lg border border-z-border bg-z-surface p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
              <Cpu className="h-4 w-4" aria-hidden="true" />
              GPU &amp; Local Runtime
            </div>
            <Badge variant={gpu?.cuda_available ? "accent" : "outline"}>
              {gpu?.cuda_available ? "CUDA ONLINE" : "CPU MODE"}
            </Badge>
          </div>

          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between border-b border-z-border pb-2">
              <dt className="text-z-text-secondary">Accelerator</dt>
              <dd className="font-mono text-z-text-primary">
                {gpu?.gpu_name ?? healthQuery.data?.runtime.gpu_name ?? "CPU Only"}
              </dd>
            </div>
            <div className="flex justify-between border-b border-z-border pb-2">
              <dt className="text-z-text-secondary">VRAM Budget (Allocated / Total)</dt>
              <dd className="font-mono text-z-text-primary tabular-nums">
                {gpu?.total_mb
                  ? `${gpu.allocated_mb ?? 0} MiB / ${gpu.total_mb} MiB (${gpu.free_mb ?? 0} MiB Free)`
                  : healthQuery.data?.runtime.vram_total_mb
                    ? `${healthQuery.data.runtime.vram_total_mb} MiB`
                    : "—"}
              </dd>
            </div>
            <div className="flex justify-between border-b border-z-border pb-2">
              <dt className="text-z-text-secondary">Resident Model in VRAM</dt>
              <dd className="font-mono text-z-accent">
                {gpu?.resident_model_id
                  ? gpu.resident_model_id.replace("depth-anything/", "")
                  : "None (0 MiB Resident)"}
              </dd>
            </div>
            <div className="flex justify-between border-b border-z-border pb-2">
              <dt className="text-z-text-secondary">Precision &amp; Video Muxer</dt>
              <dd className="font-mono text-z-text-primary">
                {gpu?.bf16_supported ? "bfloat16 Autocast" : "float16 / float32"} &bull;{" "}
                {healthQuery.data?.runtime.ffmpeg_available
                  ? "FFmpeg Ready"
                  : "FFmpeg Missing"}
              </dd>
            </div>
          </dl>

          <div className="pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={unloadGpuMutation.isPending || !gpu?.resident_model_id}
              onClick={() => unloadGpuMutation.mutate()}
            >
              {unloadGpuMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Unload Resident GPU Model
            </Button>
          </div>
        </div>

        {/* 5. KEYBOARD SHORTCUTS */}
        <div className="space-y-4 rounded-lg border border-z-border bg-z-surface p-6">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
            <Keyboard className="h-4 w-4" aria-hidden="true" />
            Keyboard Shortcuts
          </div>

          <div className="divide-y divide-z-border rounded-md border border-z-border bg-z-bg">
            {EDITOR_SHORTCUTS.map((item) => (
              <div
                key={item.keys}
                className="flex items-center justify-between gap-4 px-3 py-2 text-xs"
              >
                <span className="text-z-text-secondary">{item.description}</span>
                <kbd className="shrink-0 rounded border border-z-border bg-z-surface px-2 py-0.5 font-mono text-[10px] text-z-accent">
                  {item.keys}
                </kbd>
              </div>
            ))}
          </div>
        </div>

        {/* 6. ACCOUNT SETTINGS */}
        <div className="space-y-4 rounded-lg border border-z-border bg-z-surface p-6">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Account &amp; Security
          </div>

          <form onSubmit={handleAccountSubmit} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="acct-email"
                className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
              >
                Account Email
              </label>
              <input
                id="acct-email"
                type="email"
                disabled
                value={user.email}
                className="h-9 w-full rounded border border-z-border bg-z-bg/60 px-3 font-mono text-xs text-z-text-muted"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="acct-name"
                className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
              >
                Display Name
              </label>
              <input
                id="acct-name"
                type="text"
                minLength={2}
                maxLength={120}
                value={displayNameDraft ?? user.display_name}
                onChange={(e) => setDisplayNameDraft(e.target.value)}
                className="h-9 w-full rounded border border-z-border bg-z-bg px-3 text-xs text-z-text-primary focus:border-z-accent focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label
                  htmlFor="acct-cur-pw"
                  className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                >
                  Current Password
                </label>
                <input
                  id="acct-cur-pw"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Required for password change"
                  className="h-9 w-full rounded border border-z-border bg-z-bg px-3 text-xs text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="acct-new-pw"
                  className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
                >
                  New Password (8+ chars)
                </label>
                <input
                  id="acct-new-pw"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Leave blank to keep current"
                  className="h-9 w-full rounded border border-z-border bg-z-bg px-3 text-xs text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
                />
              </div>
            </div>

            {accountBanner ? (
              <div className="rounded border border-z-accent/40 bg-z-accent/10 px-3 py-2 text-xs text-z-text-primary">
                {accountBanner}
              </div>
            ) : null}

            {accountError ? (
              <div
                role="alert"
                className="rounded border border-z-error/40 bg-z-error/10 px-3 py-2 text-xs text-z-error"
              >
                {accountError}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-z-border pt-3">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={accountMutation.isPending}
              >
                {accountMutation.isPending ? "Saving..." : "Save Account Changes"}
              </Button>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={revokeOthersMutation.isPending}
                  onClick={() => revokeOthersMutation.mutate()}
                >
                  Revoke Other Sessions
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={logoutMutation.isPending}
                  onClick={() => logoutMutation.mutate()}
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign Out
                </Button>
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Confirmation Dialog for Destructive Cache Cleanup */}
      <Dialog
        open={Boolean(pendingCacheTarget)}
        onClose={() => setPendingCacheTarget(null)}
        eyebrow="DESTRUCTIVE CLEANUP CONFIRMATION"
        title={
          pendingCacheTarget === "depth_cache"
            ? "Clear Cached Depth Predictions?"
            : "Clear Rendered Exports?"
        }
        description="Only cached files belonging to your account will be removed. Original uploaded source media and other users' files are never touched."
      >
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-100">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
              aria-hidden="true"
            />
            <p className="leading-relaxed">
              {pendingCacheTarget === "depth_cache"
                ? "Clearing your depth cache deletes cached .npy / 16-bit depth maps for your projects. Source images/videos and adjustment sliders are preserved, so you can regenerate depth anytime."
                : "Clearing your exports deletes rendered deliverable files from /exports. Your projects and cached depth maps remain intact."}
            </p>
          </div>

          <div className="flex justify-end gap-2 border-t border-z-border pt-4">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPendingCacheTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={clearCacheMutation.isPending || !pendingCacheTarget}
              onClick={() => {
                if (pendingCacheTarget) {
                  clearCacheMutation.mutate(pendingCacheTarget);
                }
              }}
              className="bg-z-error text-white hover:bg-z-error/90"
            >
              {clearCacheMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Clearing...
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Confirm Clear
                </>
              )}
            </Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
