"use client";

import { useLenis } from "lenis/react";
import { ArrowUpRight } from "lucide-react";
import type { MouseEvent } from "react";
import { Accordion, type AccordionItemData } from "@/components/ui/accordion";
import { BrandMark } from "@/components/ui/brand-mark";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/section-header";

const FAQ_ITEMS: readonly AccordionItemData[] = [
  {
    id: "local-privacy",
    question: "Does Zepthify upload my images or videos to external cloud servers?",
    answer:
      "No. Zepthify is engineered as a local-first studio. All Depth Anything 3 inference, 16-bit caching, FFmpeg video processing, and SQLite project storage happen directly on your workstation with zero paid AI APIs.",
    tag: "LOCAL STORAGE · ZERO CLOUD FEES",
  },
  {
    id: "vram-requirements",
    question: "Can it run reliably on a 6 GB VRAM laptop GPU like an RTX 4050?",
    answer:
      "Yes. The inference engine is designed specifically around a 6 GB dedicated VRAM ceiling: it holds only one checkpoint resident in GPU memory at a time, runs sequential GPU jobs in bfloat16 precision, caps processing resolutions to multiples of 14 up to 1008px, and processes videos in bounded overlapping chunks.",
    tag: "RTX 4050 · 6 GB VRAM PROFILE",
  },
  {
    id: "models-comparison",
    question: "How do DA3-SMALL, DA3-BASE, and DA3MONO-LARGE differ?",
    answer:
      "DA3-SMALL (80M) and DA3-BASE (120M) use DualDPT heads with cross-frame temporal attention and confidence maps, making them ideal for fast previews and video clips. DA3MONO-LARGE (335M) uses a ViT-L monocular backbone dedicated to maximum fine-detail depth estimation on hero still images and short clips.",
    tag: "BYTEDANCE-SEED / DEPTH-ANYTHING-3",
  },
  {
    id: "why-2d-only",
    question: "Why focus strictly on 2D depth maps instead of 3D meshes or Gaussian splats?",
    answer:
      "Depth maps are an essential creative and compositing primitive—used for realistic lens blur, atmospheric haze, relighting masks, parallax plates, and displacement. By omitting 3D mesh viewers, COLMAP pipelines, and Gaussian splatting, Zepthify stays lightweight, fast, and laser-focused on visual precision.",
    tag: "FOCUSED 2D DEPTH STUDIO",
  },
  {
    id: "export-bit-depth",
    question: "Are depth maps exported in 16-bit precision for compositing tools?",
    answer:
      "Yes. Alongside 8-bit sRGB grayscale and colorized PNGs, Zepthify caches canonical 16-bit depth arrays and exports lossless 16-bit grayscale PNG and TIFF stills—preventing depth banding in Nuke, After Effects, Blender, and DaVinci Resolve—as well as H.264 colorized MP4s and side-by-side comparison videos.",
    tag: "16-BIT PNG · TIFF · H.264 MP4 · ZIP",
  },
  {
    id: "placeholder-media",
    question: "Are the comparison and gallery depth maps on this landing page live AI outputs?",
    answer:
      "Not yet—during Phase 2, these local demo plates use clearly labeled simulated grayscale depth placeholders rendered through our real HTML5 2D Canvas LUT engine. Once local Depth Anything 3 inference is wired in Phase 3, each placeholder map will be replaced with real checkpoint outputs.",
    tag: "PHASE 2 DEMO MEDIA DISCLOSURE",
  },
];

interface FaqAndFooterProps {
  onStartCreatingClick: () => void;
  onOpenStudioClick: () => void;
}

export function FaqAndFooterSection({
  onStartCreatingClick,
  onOpenStudioClick,
}: FaqAndFooterProps) {
  const lenis = useLenis();

  const handleAnchorClick = (
    event: MouseEvent<HTMLAnchorElement>,
    href: string
  ) => {
    event.preventDefault();
    if (lenis) {
      lenis.scrollTo(href, { offset: -88, duration: 1.05 });
    } else {
      document.querySelector(href)?.scrollIntoView({ behavior: "auto" });
    }
  };

  return (
    <>
      {/* Section 10: Frequently Asked Questions */}
      <section
        id="faq"
        className="border-b border-z-border bg-z-bg py-24 sm:py-32"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid gap-12 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <div className="lg:sticky lg:top-28">
                <SectionHeader
                  index="05"
                  eyebrow="Questions"
                  title="Built with clear boundaries."
                  description="Straight technical answers on hardware budgets, model choices, and export precision."
                />
              </div>
            </div>

            <div className="lg:col-span-8">
              <Accordion items={FAQ_ITEMS} defaultOpenId="local-privacy" />
            </div>
          </div>
        </div>
      </section>

      {/* Section 11: Final CTA & Minimal Footer */}
      <section className="border-b border-z-border bg-z-surface/50 py-24 sm:py-32">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="relative overflow-hidden rounded-lg border border-z-border bg-z-bg px-6 py-16 text-center sm:px-12 sm:py-24">
            <div
              aria-hidden="true"
              className="z-editorial-grid pointer-events-none absolute inset-0 opacity-30"
            />
            <div className="relative mx-auto flex max-w-2xl flex-col items-center gap-6">
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-z-accent">
                LOCAL AI DEPTH STUDIO
              </span>
              <h2 className="font-display text-[clamp(2.25rem,5vw,4.25rem)] font-semibold leading-[0.98] tracking-[-0.04em] text-z-text-primary">
                Turn flat frames into calibrated depth<span className="text-z-accent">.</span>
              </h2>
              <p className="max-w-lg text-base leading-relaxed text-z-text-secondary">
                Run Depth Anything 3 on your own CUDA hardware, refine grayscale
                and colorized planes in real time, and export without limits.
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
                <Button
                  variant="primary"
                  size="lg"
                  onClick={onStartCreatingClick}
                >
                  Start Creating
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={onOpenStudioClick}
                >
                  Open Studio
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="bg-z-bg py-12">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-col gap-8 border-b border-z-border pb-8 md:flex-row md:items-center md:justify-between">
            <div className="space-y-2">
              <BrandMark />
              <p className="max-w-sm text-xs text-z-text-secondary">
                Focused 2D AI depth estimation studio powered by Depth Anything 3
                and local CUDA compute.
              </p>
            </div>

            <nav
              aria-label="Footer navigation"
              className="flex flex-wrap items-center gap-6 text-xs text-z-text-secondary"
            >
              <a
                href="#features"
                onClick={(e) => handleAnchorClick(e, "#features")}
                className="transition-colors hover:text-z-text-primary"
              >
                Features
              </a>
              <a
                href="#gallery"
                onClick={(e) => handleAnchorClick(e, "#gallery")}
                className="transition-colors hover:text-z-text-primary"
              >
                Gallery
              </a>
              <a
                href="#workflow"
                onClick={(e) => handleAnchorClick(e, "#workflow")}
                className="transition-colors hover:text-z-text-primary"
              >
                How It Works
              </a>
              <a
                href="#technology"
                onClick={(e) => handleAnchorClick(e, "#technology")}
                className="transition-colors hover:text-z-text-primary"
              >
                Technology
              </a>
              <a
                href="#faq"
                onClick={(e) => handleAnchorClick(e, "#faq")}
                className="transition-colors hover:text-z-text-primary"
              >
                FAQ
              </a>
            </nav>
          </div>

          <div className="mt-6 flex flex-col justify-between gap-3 font-mono text-[11px] text-z-text-muted sm:flex-row sm:items-center">
            <span>&copy; 2026 Zepthify &bull; Local-First Optical Depth Studio</span>
            <span>PHASE 02 &bull; DEMO DEPTH MAPS LABELED AS PLACEHOLDERS</span>
          </div>
        </div>
      </footer>
    </>
  );
}
