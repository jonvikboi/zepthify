# DESIGN_SYSTEM.md — Zepthify Monochromatic Creative Studio Design System

## 1. Design Philosophy & Creative Identity

**Zepthify** establishes an original, cinematic, monochromatic creative software identity—combining the editorial poise of award-winning design studios with the restrained precision of optical cinema grading tools.

### Core Principles
1. **Monochromatic Restraint:** Near-black neutral obsidian (`#080809` -> `#111113` -> `#1B1B1F`) lets original photography, 16-bit grayscale depth gradients, and scientific colormaps command the viewport with zero chromatic distraction.
2. **Surgical Accent Discipline:** Acid-lime optical focus (`#B5F36D`) is reserved strictly for primary actions (`Start Creating`, `Open Studio`), active focus/selection telemetry, and comparison wipe indicators—never diffused into glowing SaaS blobs.
3. **Editorial Typography & Hairline Grids:** Architectural `1px` borders (`#2D2D33`), generous negative space, crisp typographic scale contrasts (`Space Grotesk` display vs. `Geist` interface vs. `JetBrains Mono` technical metadata), and strict `tabular-nums` alignment.
4. **Zero Visual Clutter:** No heavy glassmorphism over imagery, no repetitive generic SaaS card grids, no custom cursor interference, and no continuous CPU-intensive background loops.
5. **Strict Rendering Boundary:** All visuals, depth map LUTs, histograms, and interactive comparisons are built with HTML5 2D Canvas, CSS, SVG, Motion, GSAP, and Lenis—never Three.js or WebGL.

---

## 2. Color System & Global CSS Tokens

Defined canonically in `frontend/src/app/globals.css` (`:root` + Tailwind v4 `@theme inline`):

| Semantic Role | CSS Token | Tailwind Token | Hex | Usage |
| :--- | :--- | :--- | :--- | :--- |
| Background | `--z-bg` | `bg-z-bg` | `#080809` | Primary canvas & page background |
| Surface | `--z-surface` | `bg-z-surface` | `#111113` | Structural panels, editorial cards, floating nav, footer |
| Elevated Surface | `--z-elevated` | `bg-z-elevated` | `#1B1B1F` | Hover states, modals, active segmented controls, interactive handles |
| Borders | `--z-border` | `border-z-border` | `#2D2D33` | Crisp `1px` architectural hairlines, dividers, input outlines |
| Primary Text | `--z-text-primary` | `text-z-text-primary` | `#F4F4F5` | Headings, primary UI labels, high-contrast body text |
| Secondary Text | `--z-text-secondary` | `text-z-text-secondary` | `#A1A1AA` | Supporting prose, metadata, muted controls |
| Accent | `--z-accent` | `bg-z-accent` / `text-z-accent` | `#B5F36D` | Primary CTAs (`#080809` ink for WCAG AAA contrast), active indicators |
| Accent Hover | `--z-accent-hover` | `hover:bg-z-accent-hover` | `#C7F88C` | Tactile hover lift on primary CTA buttons |
| Error | `--z-error` | `text-z-error` | `#F87171` | Validation errors, OOM alerts, offline warnings |

### Scientific & Studio Depth Colormaps (`frontend/src/lib/depth-luts.ts`)
Deterministic 256-entry RGB Lookup Tables rendered on HTML5 2D Canvas (matching backend OpenCV/NumPy export math):
- `grayscale` — Linear optical depth (`Near = #FFFFFF`, `Far = #000000`)
- `grayscale-inverted` — Z-buffer convention (`Near = #000000`, `Far = #FFFFFF`)
- `inferno` — Perceptually uniform black -> violet -> amber -> incandescent yellow
- `turbo` — High-contrast spectral relief ramp for inspecting subtle geometry
- `viridis` — Colorblind-safe blue -> teal -> green -> yellow scientific standard
- `magma` — Deep obsidian -> plum -> coral -> warm parchment

---

## 3. Typography System

All three fonts are self-hosted via local npm packages so builds and runtime operate 100% offline with zero external Google Fonts network requests:

| Role | Font Family | Package | CSS Variable | Usage |
| :--- | :--- | :--- | :--- | :--- |
| Display Headings | **Space Grotesk** | `@fontsource-variable/space-grotesk` | `--font-display` | Hero headline (`See beyond the surface.`), section headings, step numerals |
| Interface Text | **Geist** | `geist` (`geist/font/sans`) | `--font-sans` | Navigation, buttons, body prose, FAQ copy, studio controls |
| Technical Labels | **JetBrains Mono** | `@fontsource-variable/jetbrains-mono` | `--font-mono` | Section indices (`01 / COMPARE`), depth readouts (`Z 0.842`), VRAM & model specs (`tabular-nums`) |

### Type Scale

| Token / Role | Desktop | Mobile | Weight | Line Height | Tracking | Font |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Hero Display | `clamp(3rem, 7.2vw, 6.25rem)` | `48px` | `600` | `0.96` | `-0.04em` | Space Grotesk |
| Section Display | `clamp(2rem, 3.8vw, 3.25rem)` | `32px` | `500` | `1.04` | `-0.03em` | Space Grotesk |
| Feature Title | `24px` | `20px` | `500` | `1.18` | `-0.02em` | Space Grotesk |
| Lead Body | `18px` | `16px` | `400` | `1.6` | `-0.005em` | Geist |
| Body / UI | `14px–15px` | `14px` | `400–500` | `1.55` | `0` | Geist |
| Technical Label | `11px–12px` | `11px` | `500` | `1.4` | `+0.1em` (Uppercase) | JetBrains Mono |

---

## 4. Reusable UI Component Foundation (`frontend/src/components/ui/`)

| Component | File | Purpose |
| :--- | :--- | :--- |
| `Button` | `ui/button.tsx` | Primary (`#B5F36D`), Secondary (`#111113`), Outline (`#2D2D33`), and Ghost actions with keyboard focus rings |
| `Badge` | `ui/badge.tsx` | Technical JetBrains Mono labels (`default`, `accent`, `outline`, `placeholder`, `error`) |
| `Card` | `ui/card.tsx` | Monochromatic surface containers (`#111113` / `#1B1B1F`) with `1px` `#2D2D33` hairline borders |
| `SectionHeader` | `ui/section-header.tsx` | Standardized editorial index (`01 / ...`), Space Grotesk heading, and Geist lead text |
| `Accordion` | `ui/accordion.tsx` | Accessible keyboard-navigable disclosure list with smooth Motion height transitions |
| `Dialog` | `ui/dialog.tsx` | Accessible Escape-closable modal sheet for Sign In and Local Studio Preview flows |
| `Separator` | `ui/separator.tsx` | Architectural `1px` horizontal/vertical dividers (`#2D2D33`) |
| `DepthCanvasImage` | `canvas/depth-canvas-image.tsx` | On-demand HTML5 2D Canvas renderer mapping grayscale depth plates through 256-stop LUTs (zero RAF loops) |
| `DepthComparisonSlider` | `canvas/depth-comparison-slider.tsx` | Interactive Original-vs-Depth split comparator with pointer drag, click-to-scrub, and `ArrowLeft`/`ArrowRight` slider accessibility |

---

## 5. Motion & Interaction Choreography

- **GSAP + ScrollTrigger (`gsap`, `@gsap/react`):**
  - Orchestrates initial hero line-mask entrance, selective scroll-driven section reveals, gallery image clip-path masks, and subtle GPU-composited vertical parallax (`yPercent` only).
  - Synced to Lenis scroll ticks via `ScrollTrigger.update()`.
  - Wrapped in `gsap.matchMedia()` so animations execute **only** under `(prefers-reduced-motion: no-preference)`.
- **Lenis (`lenis/react`):**
  - Enabled on public/scrollable routes (`/`) for smooth inertial scrolling; automatically disabled on `/studio/*` routes and whenever `prefers-reduced-motion: reduce` is active.
- **Motion (`motion/react`):**
  - Global `<MotionConfig reducedMotion="user">` in `AppProviders`.
  - Powers floating navbar transitions, interactive feature/gallery state indicators (`layoutId`), FAQ accordion disclosures, and modal entrances.

---

## 6. Demo Media Inventory & Post-AI Replacement Register

Per Phase 2 scope (no Depth Anything 3 checkpoints downloaded yet), the landing page pairs original local demo photography with **clearly labeled simulated grayscale depth map placeholders** (colorized live in-browser via HTML5 2D Canvas LUTs).

> **Action Required After Phase 2/3 AI Inference Integration:** Replace the placeholder depth maps listed below with real 16-bit/8-bit grayscale outputs generated locally by `depth-anything/DA3MONO-LARGE` or `depth-anything/DA3-BASE`, and remove the `PLACEHOLDER DEPTH` badge flag in `frontend/src/lib/demo-media.ts`.

| Scene ID | Source Plate (Keep) | Placeholder Depth Map (Replace Post-AI) | Recommended DA3 Model |
| :--- | :--- | :--- | :--- |
| `corridor` | `frontend/public/demo/hero-corridor.jpg` | `frontend/public/demo/hero-corridor-depth.jpg` | `depth-anything/DA3MONO-LARGE` (`1008px`) |
| `sculpture` | `frontend/public/demo/gallery-sculpture.jpg` | `frontend/public/demo/gallery-sculpture-depth.jpg` | `depth-anything/DA3MONO-LARGE` (`1008px`) |
| `street` | `frontend/public/demo/gallery-street.jpg` | `frontend/public/demo/gallery-street-depth.jpg` | `depth-anything/DA3-BASE` (`756px`) |
