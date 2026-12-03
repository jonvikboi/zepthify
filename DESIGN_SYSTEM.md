# DESIGN_SYSTEM.md — Zepthify Optical Studio Design System

## 1. Design Philosophy & Aesthetic Direction

**Zepthify** embodies an **Optical Precision & Cinema Grading Studio** aesthetic—inspired by professional color/VFX instruments such as DaVinci Resolve, Foundry Nuke, Leica optical HUDs, and Linear.

### Core Principles
1. **The Canvas is Sovereign:** UI chrome recedes into low-reflectance obsidian surfaces so grayscale tonality and scientific depth colormaps are judged without chromatic bias (matching SMPTE dark-surround grading environments).
2. **Tactile Instrument Feel:** Controls behave like calibrated optical instruments—detented sliders, double-click-to-reset knobs/scrubbers, crisp `1px` hairlines, and zero layout shift (`tabular-nums` everywhere).
3. **Zero "AI Slop" Visuals:** Avoid neon purple-to-magenta SaaS gradients, floating sparkles, heavy glassmorphism blur over active viewports, or decorative 3D gimmicks. Accent color is used strictly for active focus, optical telemetry, and depth ramp indicators.
4. **Strict Rendering Constraint:** All visual surfaces, histograms, comparison wipes, and interactive backgrounds use CSS, SVG, Motion, GSAP, and the **HTML5 2D Canvas API**—never Three.js or WebGL.

---

## 2. Color System & Semantic Tokens

Dark mode is the canonical and default studio environment. Surfaces step upward in subtle luminance increments rather than relying on heavy drop shadows.

### Surface & Neutral Palette

| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--bg-void` | `#07080A` | Canvas surround / letterbox backdrop (neutral zero-cast black) |
| `--bg-app` | `#0B0D11` | Primary studio shell background |
| `--bg-panel` | `#101319` | Docked sidebars, inspector panels, timeline bar |
| `--bg-elevated` | `#161A22` | Cards, dropdown menus, modals, active asset tiles |
| `--bg-control` | `#1C212C` | Inputs, slider tracks, segmented controls |
| `--border-subtle` | `#1F2532` | Standard `1px` panel dividers & section hairlines |
| `--border-strong` | `#2E3748` | Hover borders, active tool outlines, resize handles |
| `--text-primary` | `#F1F5F9` | Headings, active control values, primary labels |
| `--text-secondary` | `#94A3B8` | Inspector property names, secondary metadata |
| `--text-muted` | `#64748B` | Disabled states, subtle hints, shortcut badges |

### Brand & Telemetry Accents

| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--accent-primary` | `#38BDF8` | Optical Cyan — primary active state, focus ring, split-wipe line |
| `--accent-primary-muted` | `#0C4A6E` | Subtle selection tint / active badge background |
| `--accent-precision` | `#F59E0B` | Calibrated Amber — GPU/VRAM active indicator, near-clip marker |
| `--status-success` | `#10B981` | CUDA ready, job completed, lossless cache hit |
| `--status-warning` | `#F59E0B` | High VRAM utilization (`> 80%`), CPU fallback warning |
| `--status-danger` | `#EF4444` | Job failure, CUDA OOM, destructive delete action |

### Scientific & Studio Depth Colormaps (LUTs)
Zepthify ships deterministic 256-stop / 16-bit interpolated Lookup Tables identical across Frontend 2D Canvas and Backend OpenCV/NumPy export:
1. **`grayscale`** — Linear perceptual luminance (`Near = White 1.0`, `Far = Black 0.0` by default; invertible)
2. **`grayscale-inverted`** — (`Near = Black 0.0`, `Far = White 1.0`, Z-buffer convention)
3. **`turbo`** — High-contrast rainbow perceptual ramp (excellent for fine surface relief)
4. **`inferno`** — Black -> deep purple -> fiery orange -> bright yellow (classic Depth Anything showcase palette)
5. **`magma`** — Black -> violet -> warm coral -> pale cream
6. **`viridis`** — Colorblind-safe blue -> teal -> green -> yellow scientific standard
7. **`plasma`** — Deep indigo -> magenta -> orange -> yellow
8. **`spectral`** — Diverging cool-to-warm elevation ramp

---

## 3. Typography System

- **UI Sans (`--font-sans`):** `Geist` (fallback `Inter`, `system-ui`) — crisp geometric legibility at compact studio sizes (`12px`–`14px`).
- **Telemetry Mono (`--font-mono`):** `Geist Mono` (fallback `JetBrains Mono`, `Consolas`) with `font-variant-numeric: tabular-nums` enforced globally on numeric readouts.

### Type Scale

| Role | Size / Line-Height | Weight | Tracking | Font |
| :--- | :--- | :--- | :--- | :--- |
| Hero / Landing Display | `40px / 46px` | `600` | `-0.03em` | Sans |
| Page Title | `22px / 28px` | `600` | `-0.02em` | Sans |
| Panel Header | `11px / 16px` | `600` | `+0.08em` (Uppercase) | Sans |
| Body / Control Label | `13px / 18px` | `400–500` | `-0.005em` | Sans |
| Compact Inspector Label | `12px / 16px` | `500` | `0` | Sans |
| Telemetry / Pixel Value | `11.5px / 16px` | `500` | `0` (`tabular-nums`) | Mono |

---

## 4. Studio Workspace Layout (`react-resizable-panels`)

The `/studio/[projectId]` route uses a locked `100dvh` (`h-dvh w-screen overflow-hidden select-none`) multi-pane layout:

```text
+-----------------------------------------------------------------------------------+
| Top Command Bar (44px): Logo | Project Breadcrumb | View Mode | GPU/VRAM | Export |
+------------------+---------------------------------------------+------------------+
| Left Asset Rail  |       Center Interactive 2D Viewport        | Right Inspector  |
| (18% / min 220px)|             (60% / flex-1)                  | (22% / min 280px)|
|                  |                                             |                  |
| - Upload Dropzone|  +---------------------------------------+  | [Inference Tab]  |
| - Media List     |  |  Source RGB  <-- | -->  Depth LUT     |  | - DA3 Model      |
| - Cached Badge   |  |               (Split Wipe)            |  | - Resolution     |
| - Presets        |  +---------------------------------------+  | - Run Depth CTA  |
|                  |                                             |                  |
|                  |  Floating HUD: Zoom % | Fit | X,Y | Z=0.842 | [Adjust Tab]     |
|                  +---------------------------------------------+ - Colormap Grid  |
|                  | Bottom Timeline / Job Queue Drawer (Collapsible, 140px)       |
|                  | - Video Scrubber & Trim Range | Active Job Progress & Logs    |
+------------------+---------------------------------------------+------------------+
| Bottom Telemetry Bar (24px): CUDA Ready (RTX 4050) | Model Resident | Cache Size  |
+-----------------------------------------------------------------------------------+
```

### Viewport Interaction Modes
1. **Depth Only:** Full-frame rendered grayscale or colorized depth map.
2. **Split Wipe (Default when Depth Exists):** Draggable vertical/horizontal optical divider with `1px` `--accent-primary` line and grab handle comparing Source RGB (left) vs. Graded Depth (right).
3. **Side-by-Side Sync:** Synchronized dual 2D canvases sharing identical pan/zoom matrices.
4. **Difference / Confidence Overlay:** Visualizes `DA3-SMALL` / `DA3-BASE` confidence maps or edge gradients.

---

## 5. Motion Choreography & Library Boundaries

1. **Motion (`motion/react`):**
   - Snappy, critically damped springs (`stiffness: 420, damping: 34, mass: 0.8`) for segmented tab indicators, collapsible inspector accordions, modal/drawer entrances, and toast notifications.
   - Respect `prefers-reduced-motion` across all non-essential transitions.
2. **GSAP (`gsap` + `@gsap/react`):**
   - Precision timeline choreography for landing/hero optical depth reveal, smooth "Fit to Screen" / "100% Pixel" viewport camera tweens, and automated before/after comparison sweep previews.
3. **Lenis (`lenis/react`):**
   - Enabled **only** on scrollable document routes (`/`, `/projects`, `/settings`).
   - **Never mounted** on `/studio/[projectId]` so mouse wheel and trackpad pinch gestures drive zero-latency 2D Canvas cursor-centered zooming.
4. **React Bits (`-TS-TW` Non-WebGL Subset Only):**
   - Permitted: Pure TypeScript + Tailwind + CSS/Motion/GSAP primitives (`SpotlightCard`, `BlurText`, `DecryptedText` for numeric/status reveals, `StarBorder`, `AnimatedContent`).
   - Prohibited: Any background or shader component importing `three`, `ogl`, or WebGL contexts.

---

## 6. Core Component Ergonomics & Accessibility

- **Precision Scrub Sliders:** Every adjustment slider (`Near Clip`, `Far Clip`, `Gamma`, `Contrast`, `Brightness`, `Edge Sharpness`) displays its label on the left, live `tabular-nums` editable readout on the right, supports `Shift + Drag` for `0.1x` fine adjustment, and `Double-Click` to reset to canonical default (`0` or `1.00`).
- **Keyboard Shortcuts:**
  - `Space + Drag` / Middle-Mouse: Pan viewport
  - `Ctrl/Cmd + 0`: Fit media to viewport | `Ctrl/Cmd + 1`: 1:1 100% pixel zoom
  - `\`: Hold to peek original source RGB
  - `I`: Toggle depth inversion
  - `G` / `C`: Quick-toggle Grayscale vs. active Color LUT
  - `Left` / `Right` (`[` / `]`): Step video backward/forward 1 frame
  - `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z`: Undo / Redo non-destructive adjustment state
- **Contrast & Focus:** Maintain WCAG AA contrast (`>= 4.5:1`) for all primary text and controls, with visible `2px` `--accent-primary` keyboard focus rings.
