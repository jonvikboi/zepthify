import { create } from "zustand";
import type { DepthAdjustments, DepthColormap } from "@/types/api";

interface EditorState {
  adjustments: DepthAdjustments;
  setColormap: (colormap: DepthColormap) => void;
  toggleInvert: () => void;
  resetAdjustments: () => void;
}

const DEFAULT_ADJUSTMENTS: DepthAdjustments = {
  colormap: "inferno",
  invert: false,
  near_clip: 0.0,
  far_clip: 1.0,
  gamma: 1.0,
  contrast: 1.0,
  brightness: 0.0,
};

export const useEditorStore = create<EditorState>((set) => ({
  adjustments: DEFAULT_ADJUSTMENTS,
  setColormap: (colormap) =>
    set((state) => ({
      adjustments: { ...state.adjustments, colormap },
    })),
  toggleInvert: () =>
    set((state) => ({
      adjustments: { ...state.adjustments, invert: !state.adjustments.invert },
    })),
  resetAdjustments: () => set({ adjustments: DEFAULT_ADJUSTMENTS }),
}));
