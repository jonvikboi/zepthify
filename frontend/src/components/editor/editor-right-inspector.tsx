"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  Cpu,
  Palette,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchBackendHealth } from "@/lib/api/client";
import { DEPTH_PALETTES, getPaletteCssGradient } from "@/lib/depth-luts";
import { DEFAULT_ADJUSTMENTS, useEditorStore } from "@/stores/editor-store";
import { cn } from "@/lib/utils";
import type { DepthAdjustments } from "@/types/api";

const DA3_MODELS = [
  {
    id: "depth-anything/DA3-SMALL",
    tier: "Fast",
    name: "DA3-Small",
    spec: "ViT-S · 80M · ~1.8 GB",
  },
  {
    id: "depth-anything/DA3-BASE",
    tier: "Balanced",
    name: "DA3-Base",
    spec: "ViT-B · 120M · ~2.6 GB",
  },
  {
    id: "depth-anything/DA3MONO-LARGE",
    tier: "High Quality",
    name: "DA3Mono-Large",
    spec: "ViT-L · 335M · ~3.9 GB",
  },
] as const;

const PROCESS_RESOLUTIONS = [378, 504, 644, 756, 896, 1008] as const;

function InspectorSection({
  title,
  icon: Icon,
  defaultOpen = true,
  action,
  children,
}: {
  title: string;
  icon: typeof Cpu;
  defaultOpen?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section className="border-b border-z-border">
      <div className="flex items-center justify-between px-3.5 py-2.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex flex-1 items-center gap-2 text-left cursor-pointer"
        >
          <Icon className="h-3.5 w-3.5 text-z-accent" aria-hidden="true" />
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-z-text-primary">
            {title}
          </span>
          <ChevronDown
            className={cn(
              "ml-auto h-3.5 w-3.5 text-z-text-muted transition-transform duration-150",
              !open && "-rotate-90"
            )}
            aria-hidden="true"
          />
        </button>
        {action ? <div className="ml-2">{action}</div> : null}
      </div>

      {open ? <div className="space-y-4 px-3.5 pb-4 pt-1">{children}</div> : null}
    </section>
  );
}

interface PrecisionSliderProps {
  label: string;
  value: number;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  format?: (val: number) => string;
  onChange: (val: number) => void;
  onReset: () => void;
}

function PrecisionSlider({
  label,
  value,
  defaultValue,
  min,
  max,
  step,
  format = (v) => v.toFixed(2),
  onChange,
  onReset,
}: PrecisionSliderProps) {
  const isModified = Math.abs(value - defaultValue) > 0.0001;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span
          onDoubleClick={onReset}
          title="Double-click to reset"
          className="text-xs text-z-text-secondary select-none"
        >
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-z-text-primary tabular-nums">
            {format(value)}
          </span>
          <button
            type="button"
            onClick={onReset}
            disabled={!isModified}
            title={`Reset ${label}`}
            aria-label={`Reset ${label}`}
            className="flex h-5 w-5 items-center justify-center rounded text-z-text-muted transition-colors hover:bg-z-elevated hover:text-z-text-primary disabled:opacity-25 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-z-elevated accent-[#B5F36D]"
      />
    </div>
  );
}

export function EditorRightInspector() {
  const adjustments = useEditorStore((s) => s.adjustments);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const presets = useEditorStore((s) => s.presets);
  const updateAdjustment = useEditorStore((s) => s.updateAdjustment);
  const resetAdjustment = useEditorStore((s) => s.resetAdjustment);
  const resetAllAdjustments = useEditorStore((s) => s.resetAllAdjustments);
  const setAiConfig = useEditorStore((s) => s.setAiConfig);
  const saveCurrentAsPreset = useEditorStore((s) => s.saveCurrentAsPreset);
  const applyPreset = useEditorStore((s) => s.applyPreset);
  const deletePreset = useEditorStore((s) => s.deletePreset);

  const [presetName, setPresetName] = useState("");
  const healthQuery = useQuery({
    queryKey: ["system", "health"],
    queryFn: fetchBackendHealth,
  });

  const handleSavePreset = () => {
    if (!presetName.trim()) return;
    saveCurrentAsPreset(presetName);
    setPresetName("");
  };

  const setNumeric = <K extends keyof DepthAdjustments>(
    key: K,
    val: DepthAdjustments[K]
  ) => updateAdjustment(key, val);

  return (
    <aside
      aria-label="Inspector controls"
      className="flex h-full flex-col overflow-y-auto bg-z-surface text-z-text-primary"
    >
      {/* 1. AI PROCESSING */}
      <InspectorSection title="AI Processing" icon={Sparkles} defaultOpen>
        <div className="space-y-2">
          <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
            Depth Anything 3 Model
          </span>
          <div className="space-y-1.5">
            {DA3_MODELS.map((model) => {
              const selected = aiConfig.selected_model_id === model.id;
              return (
                <button
                  key={model.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setAiConfig({ selected_model_id: model.id })}
                  className={cn(
                    "flex w-full items-center justify-between rounded-md border px-3 py-2 text-left transition-colors cursor-pointer",
                    selected
                      ? "border-z-accent bg-z-elevated"
                      : "border-z-border bg-z-bg hover:border-z-border-strong"
                  )}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-z-text-primary">
                        {model.tier}: {model.name}
                      </span>
                    </div>
                    <p className="font-mono text-[10px] text-z-text-muted tabular-nums">
                      {model.spec}
                    </p>
                  </div>
                  {selected ? (
                    <span className="h-2 w-2 rounded-full bg-z-accent" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Inference Resolution & Device */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1.5">
            <label
              htmlFor="inspector-res"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Resolution
            </label>
            <select
              id="inspector-res"
              value={aiConfig.process_res}
              onChange={(e) => setAiConfig({ process_res: Number(e.target.value) })}
              className="h-8 w-full rounded border border-z-border bg-z-bg px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
            >
              {PROCESS_RESOLUTIONS.map((res) => (
                <option key={res} value={res}>
                  {res}px
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="inspector-device"
              className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted"
            >
              Device
            </label>
            <select
              id="inspector-device"
              value={aiConfig.preferred_device}
              onChange={(e) =>
                setAiConfig({
                  preferred_device: e.target.value === "cpu" ? "cpu" : "cuda",
                })
              }
              className="h-8 w-full rounded border border-z-border bg-z-bg px-2 font-mono text-xs text-z-text-primary focus:border-z-accent focus:outline-none cursor-pointer"
            >
              <option value="cuda">
                CUDA ({healthQuery.data?.runtime.cuda_available ? "RTX Ready" : "Auto"})
              </option>
              <option value="cpu">CPU Fallback</option>
            </select>
          </div>
        </div>

        {/* Generate Depth Button & Honest Progress/Cancellation Slot */}
        <div className="space-y-2 rounded-md border border-z-border bg-z-bg p-3">
          <div className="flex gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled
              title="Local Depth Anything 3 inference worker connects in Phase 5"
              className="flex-1"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Generate Depth
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled
              title="Cancel running inference job"
              aria-label="Cancel running inference job"
              className="h-8 w-8 shrink-0"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between font-mono text-[10px] text-z-text-muted">
              <span>INFERENCE PIPELINE</span>
              <Badge variant="outline" className="px-1.5 py-0 text-[9px]">
                PHASE 5
              </Badge>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-z-elevated">
              <div className="h-full w-0 bg-z-accent" />
            </div>
            <p className="text-[10px] leading-relaxed text-z-text-muted">
              CUDA inference runs in Phase 5. Import a depth map or enable the labeled Dev Fixture in the left panel to test grading now.
            </p>
          </div>
        </div>
      </InspectorSection>

      {/* 2. DEPTH ADJUSTMENT */}
      <InspectorSection
        title="Depth Adjustment"
        icon={SlidersHorizontal}
        defaultOpen
        action={
          <button
            type="button"
            onClick={resetAllAdjustments}
            title="Reset all depth adjustments"
            className="font-mono text-[10px] uppercase tracking-[0.08em] text-z-text-muted transition-colors hover:text-z-accent cursor-pointer"
          >
            Reset All
          </button>
        }
      >
        <PrecisionSlider
          label="Brightness"
          value={adjustments.brightness}
          defaultValue={DEFAULT_ADJUSTMENTS.brightness}
          min={-0.5}
          max={0.5}
          step={0.01}
          format={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`}
          onChange={(v) => setNumeric("brightness", v)}
          onReset={() => resetAdjustment("brightness")}
        />
        <PrecisionSlider
          label="Contrast"
          value={adjustments.contrast}
          defaultValue={DEFAULT_ADJUSTMENTS.contrast}
          min={0.2}
          max={2.5}
          step={0.02}
          onChange={(v) => setNumeric("contrast", v)}
          onReset={() => resetAdjustment("contrast")}
        />
        <PrecisionSlider
          label="Gamma"
          value={adjustments.gamma}
          defaultValue={DEFAULT_ADJUSTMENTS.gamma}
          min={0.25}
          max={3.0}
          step={0.02}
          onChange={(v) => setNumeric("gamma", v)}
          onReset={() => resetAdjustment("gamma")}
        />
        <PrecisionSlider
          label="Near Clipping"
          value={adjustments.near_clip}
          defaultValue={DEFAULT_ADJUSTMENTS.near_clip}
          min={0.0}
          max={0.95}
          step={0.01}
          onChange={(v) =>
            setNumeric("near_clip", Math.min(v, adjustments.far_clip - 0.02))
          }
          onReset={() => resetAdjustment("near_clip")}
        />
        <PrecisionSlider
          label="Far Clipping"
          value={adjustments.far_clip}
          defaultValue={DEFAULT_ADJUSTMENTS.far_clip}
          min={0.05}
          max={1.0}
          step={0.01}
          onChange={(v) =>
            setNumeric("far_clip", Math.max(v, adjustments.near_clip + 0.02))
          }
          onReset={() => resetAdjustment("far_clip")}
        />

        {/* Boolean Toggles */}
        <div className="space-y-2 border-t border-z-border pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-z-text-secondary">Invert Depth</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={adjustments.invert}
                aria-label="Invert depth"
                onClick={() => updateAdjustment("invert", !adjustments.invert)}
                className={cn(
                  "h-5 w-9 rounded-full border p-0.5 transition-colors cursor-pointer",
                  adjustments.invert
                    ? "border-z-accent bg-z-accent/25"
                    : "border-z-border bg-z-bg"
                )}
              >
                <span
                  className={cn(
                    "block h-3.5 w-3.5 rounded-full transition-transform",
                    adjustments.invert
                      ? "translate-x-4 bg-z-accent"
                      : "translate-x-0 bg-z-text-muted"
                  )}
                />
              </button>
              <button
                type="button"
                onClick={() => resetAdjustment("invert")}
                disabled={adjustments.invert === DEFAULT_ADJUSTMENTS.invert}
                aria-label="Reset invert depth"
                className="flex h-5 w-5 items-center justify-center rounded text-z-text-muted hover:text-z-text-primary disabled:opacity-25 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-z-text-secondary">
              Percentile Normalization
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={adjustments.percentile_norm}
                aria-label="Percentile normalization"
                onClick={() =>
                  updateAdjustment("percentile_norm", !adjustments.percentile_norm)
                }
                className={cn(
                  "h-5 w-9 rounded-full border p-0.5 transition-colors cursor-pointer",
                  adjustments.percentile_norm
                    ? "border-z-accent bg-z-accent/25"
                    : "border-z-border bg-z-bg"
                )}
              >
                <span
                  className={cn(
                    "block h-3.5 w-3.5 rounded-full transition-transform",
                    adjustments.percentile_norm
                      ? "translate-x-4 bg-z-accent"
                      : "translate-x-0 bg-z-text-muted"
                  )}
                />
              </button>
              <button
                type="button"
                onClick={() => resetAdjustment("percentile_norm")}
                disabled={
                  adjustments.percentile_norm === DEFAULT_ADJUSTMENTS.percentile_norm
                }
                aria-label="Reset percentile normalization"
                className="flex h-5 w-5 items-center justify-center rounded text-z-text-muted hover:text-z-text-primary disabled:opacity-25 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Smoothing Sliders */}
        <div className="space-y-3 border-t border-z-border pt-3">
          <PrecisionSlider
            label="Gaussian Smoothing"
            value={adjustments.gaussian_smoothing}
            defaultValue={DEFAULT_ADJUSTMENTS.gaussian_smoothing}
            min={0}
            max={6}
            step={0.5}
            format={(v) => `${v.toFixed(1)}px`}
            onChange={(v) => setNumeric("gaussian_smoothing", v)}
            onReset={() => resetAdjustment("gaussian_smoothing")}
          />
          <PrecisionSlider
            label="Edge-Preserving Smoothing"
            value={adjustments.edge_refinement}
            defaultValue={DEFAULT_ADJUSTMENTS.edge_refinement}
            min={0}
            max={1}
            step={0.05}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => setNumeric("edge_refinement", v)}
            onReset={() => resetAdjustment("edge_refinement")}
          />
        </div>
      </InspectorSection>

      {/* 3. APPEARANCE */}
      <InspectorSection title="Appearance" icon={Palette} defaultOpen>
        {/* Palette Selector */}
        <div className="grid grid-cols-2 gap-1.5">
          {DEPTH_PALETTES.map((pal) => {
            const active = adjustments.colormap === pal.id;
            return (
              <button
                key={pal.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateAdjustment("colormap", pal.id)}
                className={cn(
                  "flex items-center gap-2 rounded border px-2.5 py-1.5 text-left font-mono text-[11px] transition-colors cursor-pointer",
                  active
                    ? "border-z-accent bg-z-elevated text-z-text-primary"
                    : "border-z-border bg-z-bg text-z-text-secondary hover:border-z-border-strong hover:text-z-text-primary"
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 rounded-sm border border-z-border"
                  style={{ background: getPaletteCssGradient(pal.id, false) }}
                />
                <span className="truncate">{pal.label}</span>
              </button>
            );
          })}
        </div>

        {/* Live Gradient Preview */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-z-text-muted">
            <span>Gradient Preview</span>
            <span>{adjustments.colormap}</span>
          </div>
          <div
            aria-label={`${adjustments.colormap} palette gradient preview`}
            className="h-4 w-full rounded border border-z-border"
            style={{
              background: getPaletteCssGradient(
                adjustments.colormap,
                adjustments.invert
              ),
            }}
          />
          <div className="flex justify-between font-mono text-[10px] text-z-text-muted tabular-nums">
            <span>FAR {adjustments.near_clip.toFixed(2)}</span>
            <span>NEAR {adjustments.far_clip.toFixed(2)}</span>
          </div>
        </div>

        {/* Saved Adjustment Presets */}
        <div className="space-y-2.5 border-t border-z-border pt-3">
          <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
            Saved Presets
          </span>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSavePreset();
                }
              }}
              placeholder="Preset name..."
              aria-label="New preset name"
              className="h-8 min-w-0 flex-1 rounded border border-z-border bg-z-bg px-2.5 text-xs text-z-text-primary placeholder:text-z-text-muted focus:border-z-accent focus:outline-none"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!presetName.trim()}
              onClick={handleSavePreset}
              className="h-8 px-2.5"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Save
            </Button>
          </div>

          {presets.length > 0 ? (
            <div className="space-y-1.5">
              {presets.map((preset) => (
                <div
                  key={preset.id}
                  className="flex items-center justify-between gap-1.5 rounded border border-z-border bg-z-bg px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="min-w-0 flex-1 truncate text-left text-xs text-z-text-primary hover:text-z-accent cursor-pointer"
                  >
                    {preset.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => deletePreset(preset.id)}
                    aria-label={`Delete preset ${preset.name}`}
                    className="rounded p-1 text-z-text-muted hover:text-z-error cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </InspectorSection>
    </aside>
  );
}
