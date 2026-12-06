import { create } from "zustand";
import type {
  DepthAdjustments,
  DepthColormap,
  EditorSettingsRead,
  ProjectMediaType,
  SavedPreset,
  VideoFpsMode,
  VideoStabilizationMode,
} from "@/types/api";

export type ViewportMode = "original" | "depth" | "side-by-side" | "split";
export type SaveStatus = "saved" | "saving" | "unsaved" | "error";

export interface AiInferenceConfig {
  selected_model_id: string;
  process_res: number;
  preferred_device: "cuda" | "cpu";
  video_fps_mode: VideoFpsMode;
  stabilization_mode: VideoStabilizationMode;
  temporal_smoothing: number;
}

interface EditorSnapshot {
  adjustments: DepthAdjustments;
  aiConfig: AiInferenceConfig;
  trimStart: number;
  trimEnd: number;
}

export const DEFAULT_ADJUSTMENTS: DepthAdjustments = {
  colormap: "grayscale",
  invert: false,
  near_clip: 0.0,
  far_clip: 1.0,
  gamma: 1.0,
  contrast: 1.0,
  brightness: 0.0,
  percentile_norm: true,
  gaussian_smoothing: 0.0,
  edge_refinement: 0.0,
};

export const DEFAULT_AI_CONFIG: AiInferenceConfig = {
  selected_model_id: "depth-anything/DA3-BASE",
  process_res: 504,
  preferred_device: "cuda",
  video_fps_mode: "original",
  stabilization_mode: "stabilized",
  temporal_smoothing: 0.25,
};

export const STUDIO_BUILTIN_PRESETS: readonly SavedPreset[] = [
  {
    id: "builtin_optical_linear",
    name: "Optical Neutral (16-Bit Ready)",
    colormap: "grayscale",
    invert: false,
    near_clip: 0.0,
    far_clip: 1.0,
    gamma: 1.0,
    contrast: 1.0,
    brightness: 0.0,
    percentile_norm: true,
    gaussian_smoothing: 0.0,
    edge_refinement: 0.0,
  },
  {
    id: "builtin_matte_isolation",
    name: "Foreground Matte Isolation",
    colormap: "grayscale",
    invert: false,
    near_clip: 0.18,
    far_clip: 0.86,
    gamma: 0.85,
    contrast: 1.35,
    brightness: 0.02,
    percentile_norm: true,
    gaussian_smoothing: 0.0,
    edge_refinement: 0.35,
  },
  {
    id: "builtin_inferno_scientific",
    name: "Inferno Scientific",
    colormap: "inferno",
    invert: false,
    near_clip: 0.0,
    far_clip: 1.0,
    gamma: 0.95,
    contrast: 1.12,
    brightness: 0.0,
    percentile_norm: true,
    gaussian_smoothing: 0.0,
    edge_refinement: 0.2,
  },
  {
    id: "builtin_turbo_topographic",
    name: "Turbo Topographic",
    colormap: "turbo",
    invert: false,
    near_clip: 0.02,
    far_clip: 0.98,
    gamma: 1.0,
    contrast: 1.08,
    brightness: 0.0,
    percentile_norm: true,
    gaussian_smoothing: 0.5,
    edge_refinement: 0.25,
  },
  {
    id: "builtin_far_mist",
    name: "Atmospheric Z-Mist (Far Bright)",
    colormap: "grayscale",
    invert: true,
    near_clip: 0.05,
    far_clip: 0.95,
    gamma: 1.25,
    contrast: 1.05,
    brightness: 0.0,
    percentile_norm: true,
    gaussian_smoothing: 1.0,
    edge_refinement: 0.15,
  },
] as const;

const MAX_HISTORY = 60;

interface EditorStoreState {
  projectId: string | null;
  adjustments: DepthAdjustments;
  aiConfig: AiInferenceConfig;
  presets: SavedPreset[];
  past: EditorSnapshot[];
  future: EditorSnapshot[];

  // Save state
  isDirty: boolean;
  saveStatus: SaveStatus;

  // Viewport controls
  viewMode: ViewportMode;
  zoom: number;
  panX: number;
  panY: number;
  fitNonce: number;
  splitPosition: number;
  checkerboard: boolean;
  activeDepthResultId: string | null;
  useDevFixtureDepth: boolean;

  // Video transport & timeline controls
  isPlaying: boolean;
  isMuted: boolean;
  isLooping: boolean;
  currentTime: number;
  duration: number;
  fps: number;
  playbackRate: number;
  trimStart: number;
  trimEnd: number;
  timelineZoom: number;

  // Hydration & non-destructive mutations
  hydrateFromServer: (
    projectId: string,
    mediaType: ProjectMediaType,
    settings: EditorSettingsRead | null,
    availableDepthIds: string[]
  ) => void;
  updateAdjustment: <K extends keyof DepthAdjustments>(
    key: K,
    value: DepthAdjustments[K]
  ) => void;
  resetAdjustment: <K extends keyof DepthAdjustments>(key: K) => void;
  resetAllAdjustments: () => void;
  setAiConfig: (partial: Partial<AiInferenceConfig>) => void;

  // Undo / Redo
  undo: () => void;
  redo: () => void;

  // Presets
  saveCurrentAsPreset: (name: string) => SavedPreset | null;
  applyPreset: (preset: SavedPreset) => void;
  deletePreset: (presetId: string) => void;

  // Save status
  setSaveStatus: (status: SaveStatus) => void;
  markSaved: () => void;

  // Viewport actions
  setViewMode: (mode: ViewportMode) => void;
  setZoom: (zoom: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  setPan: (x: number, y: number) => void;
  fitToScreen: () => void;
  actualSize: () => void;
  setSplitPosition: (pct: number) => void;
  toggleCheckerboard: () => void;
  setActiveDepthResultId: (id: string | null, markDirty?: boolean) => void;
  setUseDevFixtureDepth: (enabled: boolean) => void;

  // Video actions
  setVideoMeta: (duration: number, fps: number) => void;
  setCurrentTime: (time: number) => void;
  setIsPlaying: (playing: boolean) => void;
  togglePlaying: () => void;
  setIsMuted: (muted: boolean) => void;
  toggleMuted: () => void;
  setIsLooping: (looping: boolean) => void;
  toggleLooping: () => void;
  setPlaybackRate: (rate: number) => void;
  setTrimRange: (start: number, end: number, markDirty?: boolean) => void;
  setTimelineZoom: (zoom: number) => void;
  stepFrames: (deltaFrames: number) => void;
}

function pushHistory(state: EditorStoreState): EditorSnapshot[] {
  const snapshot: EditorSnapshot = {
    adjustments: { ...state.adjustments },
    aiConfig: { ...state.aiConfig },
    trimStart: state.trimStart,
    trimEnd: state.trimEnd,
  };
  const next = [...state.past, snapshot];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

function normalizeColormap(raw: string | undefined): DepthColormap {
  const allowed: DepthColormap[] = [
    "grayscale",
    "grayscale-inverted",
    "inferno",
    "magma",
    "plasma",
    "viridis",
    "turbo",
    "coolwarm",
  ];
  return allowed.includes(raw as DepthColormap)
    ? (raw as DepthColormap)
    : "grayscale";
}

function normalizeFpsMode(raw: string | undefined): VideoFpsMode {
  const cleaned = (raw ?? "original").replace("fps", "");
  if (cleaned === "24" || cleaned === "15" || cleaned === "12") {
    return cleaned;
  }
  return "original";
}

export const useEditorStore = create<EditorStoreState>((set, get) => ({
  projectId: null,
  adjustments: { ...DEFAULT_ADJUSTMENTS },
  aiConfig: { ...DEFAULT_AI_CONFIG },
  presets: [],
  past: [],
  future: [],

  isDirty: false,
  saveStatus: "saved",

  viewMode: "original",
  zoom: 1,
  panX: 0,
  panY: 0,
  fitNonce: 0,
  splitPosition: 50,
  checkerboard: false,
  activeDepthResultId: null,
  useDevFixtureDepth: false,

  isPlaying: false,
  isMuted: false,
  isLooping: false,
  currentTime: 0,
  duration: 0,
  fps: 30,
  playbackRate: 1,
  trimStart: 0,
  trimEnd: 0,
  timelineZoom: 1,

  hydrateFromServer: (projectId, mediaType, settings, availableDepthIds) =>
    set((state) => {
      const latestDepthId =
        availableDepthIds.length > 0
          ? availableDepthIds[availableDepthIds.length - 1]
          : null;
      const persistedDepthId =
        settings?.active_depth_result_id &&
        availableDepthIds.includes(settings.active_depth_result_id)
          ? settings.active_depth_result_id
          : latestDepthId;

      if (state.projectId === projectId && state.isDirty) {
        return {
          activeDepthResultId:
            state.activeDepthResultId &&
            availableDepthIds.includes(state.activeDepthResultId)
              ? state.activeDepthResultId
              : persistedDepthId,
        };
      }

      const defaultModelForType =
        mediaType === "video"
          ? "depth-anything/DA3-SMALL"
          : "depth-anything/DA3-BASE";

      const hydratedAdjustments: DepthAdjustments = settings
        ? {
            colormap: normalizeColormap(settings.colormap),
            invert: settings.invert,
            near_clip: settings.near_clip,
            far_clip: settings.far_clip,
            gamma: settings.gamma,
            contrast: settings.contrast,
            brightness: settings.brightness,
            percentile_norm: settings.percentile_norm,
            gaussian_smoothing: settings.gaussian_smoothing,
            edge_refinement: settings.edge_refinement,
          }
        : { ...DEFAULT_ADJUSTMENTS };

      const hydratedAi: AiInferenceConfig = settings
        ? {
            selected_model_id: settings.selected_model_id || defaultModelForType,
            process_res: settings.process_res || 504,
            preferred_device:
              settings.preferred_device === "cpu" ? "cpu" : "cuda",
            video_fps_mode: normalizeFpsMode(settings.video_fps_mode),
            stabilization_mode:
              settings.stabilization_mode === "raw" ? "raw" : "stabilized",
            temporal_smoothing:
              typeof settings.temporal_smoothing === "number"
                ? settings.temporal_smoothing
                : 0.25,
          }
        : {
            ...DEFAULT_AI_CONFIG,
            selected_model_id: defaultModelForType,
          };

      return {
        projectId,
        adjustments: hydratedAdjustments,
        aiConfig: hydratedAi,
        presets: settings?.presets ?? [],
        past: [],
        future: [],
        isDirty: false,
        saveStatus: "saved",
        activeDepthResultId: persistedDepthId,
        viewMode: persistedDepthId ? "split" : "original",
        useDevFixtureDepth: false,
        zoom: 1,
        panX: 0,
        panY: 0,
        isPlaying: false,
        trimStart: settings?.trim_start ?? 0,
        trimEnd: settings?.trim_end ?? 0,
      };
    }),

  updateAdjustment: (key, value) =>
    set((state) => {
      if (state.adjustments[key] === value) return state;
      return {
        past: pushHistory(state),
        future: [],
        adjustments: { ...state.adjustments, [key]: value },
        isDirty: true,
        saveStatus: "unsaved",
      };
    }),

  resetAdjustment: (key) =>
    set((state) => {
      const def = DEFAULT_ADJUSTMENTS[key];
      if (state.adjustments[key] === def) return state;
      return {
        past: pushHistory(state),
        future: [],
        adjustments: { ...state.adjustments, [key]: def },
        isDirty: true,
        saveStatus: "unsaved",
      };
    }),

  resetAllAdjustments: () =>
    set((state) => ({
      past: pushHistory(state),
      future: [],
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      isDirty: true,
      saveStatus: "unsaved",
    })),

  setAiConfig: (partial) =>
    set((state) => ({
      past: pushHistory(state),
      future: [],
      aiConfig: { ...state.aiConfig, ...partial },
      isDirty: true,
      saveStatus: "unsaved",
    })),

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      const current: EditorSnapshot = {
        adjustments: { ...state.adjustments },
        aiConfig: { ...state.aiConfig },
        trimStart: state.trimStart,
        trimEnd: state.trimEnd,
      };
      return {
        past: state.past.slice(0, -1),
        future: [current, ...state.future].slice(0, MAX_HISTORY),
        adjustments: previous.adjustments,
        aiConfig: previous.aiConfig,
        trimStart: previous.trimStart,
        trimEnd: previous.trimEnd,
        isDirty: true,
        saveStatus: "unsaved",
      };
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      const current: EditorSnapshot = {
        adjustments: { ...state.adjustments },
        aiConfig: { ...state.aiConfig },
        trimStart: state.trimStart,
        trimEnd: state.trimEnd,
      };
      return {
        past: [...state.past, current].slice(-MAX_HISTORY),
        future: state.future.slice(1),
        adjustments: next.adjustments,
        aiConfig: next.aiConfig,
        trimStart: next.trimStart,
        trimEnd: next.trimEnd,
        isDirty: true,
        saveStatus: "unsaved",
      };
    }),

  saveCurrentAsPreset: (name) => {
    const cleaned = name.trim();
    if (!cleaned) return null;
    const state = get();
    const preset: SavedPreset = {
      id: `preset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleaned,
      ...state.adjustments,
    };
    set({
      presets: [...state.presets, preset],
      isDirty: true,
      saveStatus: "unsaved",
    });
    return preset;
  },

  applyPreset: (preset) =>
    set((state) => ({
      past: pushHistory(state),
      future: [],
      adjustments: {
        colormap: normalizeColormap(preset.colormap),
        invert: preset.invert,
        near_clip: preset.near_clip,
        far_clip: preset.far_clip,
        gamma: preset.gamma,
        contrast: preset.contrast,
        brightness: preset.brightness,
        percentile_norm: preset.percentile_norm,
        gaussian_smoothing: preset.gaussian_smoothing,
        edge_refinement: preset.edge_refinement,
      },
      isDirty: true,
      saveStatus: "unsaved",
    })),

  deletePreset: (presetId) =>
    set((state) => ({
      presets: state.presets.filter((p) => p.id !== presetId),
      isDirty: true,
      saveStatus: "unsaved",
    })),

  setSaveStatus: (saveStatus) => set({ saveStatus }),
  markSaved: () => set({ isDirty: false, saveStatus: "saved" }),

  setViewMode: (viewMode) => set({ viewMode }),
  setZoom: (zoom) => set({ zoom: Math.max(0.2, Math.min(4, Number(zoom.toFixed(2)))) }),
  zoomIn: () =>
    set((state) => ({ zoom: Math.min(4, Number((state.zoom * 1.25).toFixed(2))) })),
  zoomOut: () =>
    set((state) => ({ zoom: Math.max(0.2, Number((state.zoom / 1.25).toFixed(2))) })),
  setPan: (panX, panY) => set({ panX, panY }),
  fitToScreen: () =>
    set((state) => ({
      zoom: 1,
      panX: 0,
      panY: 0,
      fitNonce: state.fitNonce + 1,
    })),
  actualSize: () => set({ zoom: 1, panX: 0, panY: 0 }),
  setSplitPosition: (pct) => set({ splitPosition: Math.max(4, Math.min(96, pct)) }),
  toggleCheckerboard: () => set((state) => ({ checkerboard: !state.checkerboard })),
  setActiveDepthResultId: (activeDepthResultId, markDirty = false) =>
    set((state) => ({
      activeDepthResultId,
      isDirty: markDirty ? true : state.isDirty,
      saveStatus: markDirty ? "unsaved" : state.saveStatus,
    })),
  setUseDevFixtureDepth: (useDevFixtureDepth) =>
    set((state) => ({
      useDevFixtureDepth,
      viewMode:
        useDevFixtureDepth && state.viewMode === "original"
          ? "split"
          : !useDevFixtureDepth && !state.activeDepthResultId && state.viewMode !== "original"
            ? "original"
            : state.viewMode,
    })),

  setVideoMeta: (duration, fps) =>
    set((state) => ({
      duration,
      fps: fps > 0 ? fps : 30,
      trimStart: state.trimStart >= 0 && state.trimStart < duration ? state.trimStart : 0,
      trimEnd:
        state.trimEnd > 0.05 && state.trimEnd <= duration + 0.05
          ? Math.min(duration, state.trimEnd)
          : duration,
    })),
  setCurrentTime: (currentTime) =>
    set((state) => ({
      currentTime: Math.max(0, Math.min(state.duration || currentTime, currentTime)),
    })),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  togglePlaying: () => set((state) => ({ isPlaying: !state.isPlaying })),
  setIsMuted: (isMuted) => set({ isMuted }),
  toggleMuted: () => set((state) => ({ isMuted: !state.isMuted })),
  setIsLooping: (isLooping) => set({ isLooping }),
  toggleLooping: () => set((state) => ({ isLooping: !state.isLooping })),
  setPlaybackRate: (playbackRate) => set({ playbackRate }),
  setTrimRange: (trimStart, trimEnd, markDirty = true) =>
    set((state) => {
      const maxDur = state.duration > 0 ? state.duration : Math.max(trimEnd, 0.1);
      const clampedStart = Math.max(0, Math.min(trimStart, maxDur - 0.08));
      const clampedEnd = Math.min(maxDur, Math.max(trimEnd, clampedStart + 0.08));
      const nextStart = Number(clampedStart.toFixed(3));
      const nextEnd = Number(clampedEnd.toFixed(3));
      if (state.trimStart === nextStart && state.trimEnd === nextEnd) return state;
      return {
        past: markDirty ? pushHistory(state) : state.past,
        future: markDirty ? [] : state.future,
        trimStart: nextStart,
        trimEnd: nextEnd,
        isDirty: markDirty ? true : state.isDirty,
        saveStatus: markDirty ? "unsaved" : state.saveStatus,
      };
    }),
  setTimelineZoom: (timelineZoom) =>
    set({ timelineZoom: Math.max(1, Math.min(8, Number(timelineZoom.toFixed(2)))) }),
  stepFrames: (deltaFrames) =>
    set((state) => {
      const frameSec = 1 / (state.fps > 0 ? state.fps : 30);
      const maxBound = state.trimEnd > 0 ? state.trimEnd : state.duration;
      const next = Math.max(
        state.trimStart,
        Math.min(maxBound, state.currentTime + deltaFrames * frameSec)
      );
      return { currentTime: next, isPlaying: false };
    }),
}));
