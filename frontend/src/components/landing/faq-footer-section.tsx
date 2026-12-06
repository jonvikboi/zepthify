"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useLenis } from "lenis/react";
import { Aperture, ArrowUp, ArrowUpRight, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type MouseEvent } from "react";
import { CtaDepthStage } from "@/components/landing/cta-depth-stage";
import { Accordion, type AccordionItemData } from "@/components/ui/accordion";
import { BrandMark } from "@/components/ui/brand-mark";
import { SectionHeader } from "@/components/ui/section-header";

gsap.registerPlugin(ScrollTrigger, useGSAP);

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
      "Yes. The inference engine is designed specifically around a 6 GB dedicated VRAM ceiling: it holds only one checkpoint resident in GPU memory at a time, runs sequential GPU jobs in bfloat16 precision, caps processing resolutions to multiples of 14 up to 1008px, and processes videos incrementally frame-by-frame.",
    tag: "RTX 4050 · 6 GB VRAM PROFILE",
  },
  {
    id: "models-comparison",
    question: "How do DA3-SMALL, DA3-BASE, and DA3MONO-LARGE differ?",
    answer:
      "DA3-SMALL (80M) and DA3-BASE (120M) use DualDPT heads with balanced speed and confidence maps, making them ideal for fast previews and video clips. DA3MONO-LARGE (335M) uses a ViT-L monocular backbone dedicated to maximum fine-detail depth estimation on hero still images and short clips.",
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
      "The public landing page renders bundled static demo depth placeholders through our real HTML5 2D Canvas LUT engine so visitors can explore grading controls instantly without firing up CUDA. Sign into the local studio to run live Depth Anything 3 inference on your own images and videos.",
    tag: "DEMO MEDIA DISCLOSURE",
  },
];

const STUDIO_LINKS = [
  { label: "OPEN WORKSPACE", href: "/projects", isAnchor: false },
  { label: "CREATE ACCOUNT", href: "/register", isAnchor: false },
  { label: "SIGN IN", href: "/login", isAnchor: false },
  { label: "DEPTH ANYTHING 3", href: "#technology", isAnchor: true },
  { label: "16-BIT PIPELINE", href: "#features", isAnchor: true },
] as const;

const SECTION_LINKS = [
  { label: "TOP", href: "#top" },
  { label: "FEATURES", href: "#features" },
  { label: "GALLERY", href: "#gallery" },
  { label: "WORKFLOW", href: "#workflow" },
  { label: "TECHNOLOGY", href: "#technology" },
  { label: "FAQ", href: "#faq" },
] as const;

interface FaqAndFooterProps {
  onStartCreatingClick: () => void;
  onOpenStudioClick: () => void;
}

export function FaqAndFooterSection({
  onStartCreatingClick,
  onOpenStudioClick,
}: FaqAndFooterProps) {
  const lenis = useLenis();
  const router = useRouter();
  const footerRef = useRef<HTMLElement>(null);
  const watermarkRef = useRef<HTMLDivElement>(null);
  const [quickEmail, setQuickEmail] = useState("");

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        // Pure GPU transform parallax on the static pre-blurred watermark layer
        if (watermarkRef.current) {
          gsap.fromTo(
            watermarkRef.current,
            { yPercent: 8 },
            {
              yPercent: -6,
              ease: "none",
              scrollTrigger: {
                trigger: footerRef.current,
                start: "top bottom",
                end: "bottom bottom",
                scrub: 0.7,
              },
            }
          );
        }

        // Crisp transform + opacity staggered reveals (zero heavy per-frame blur repaints)
        gsap.from("[data-footer-col]", {
          y: 18,
          opacity: 0,
          duration: 0.65,
          stagger: 0.08,
          ease: "power3.out",
          clearProps: "transform",
          scrollTrigger: {
            trigger: footerRef.current,
            start: "top 84%",
            once: true,
          },
        });

        gsap.from("[data-footer-lime-line]", {
          y: 28,
          opacity: 0,
          duration: 0.75,
          stagger: 0.12,
          ease: "power3.out",
          clearProps: "transform",
          scrollTrigger: {
            trigger: "[data-footer-bottom]",
            start: "top 92%",
            once: true,
          },
        });

        gsap.from("[data-footer-action]", {
          y: 20,
          opacity: 0,
          duration: 0.68,
          delay: 0.12,
          ease: "power3.out",
          clearProps: "transform",
          scrollTrigger: {
            trigger: "[data-footer-bottom]",
            start: "top 92%",
            once: true,
          },
        });
      });

      return () => mm.revert();
    },
    { scope: footerRef }
  );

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

  const handleBackToTop = () => {
    if (lenis) {
      lenis.scrollTo(0, { duration: 1.35 });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleQuickStartSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = quickEmail.trim();
    if (trimmed) {
      router.push(`/register?email=${encodeURIComponent(trimmed)}`);
    } else {
      router.push("/register");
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

      {/* Section 11: Animated Interactive Optical Depth CTA Stage */}
      <CtaDepthStage
        onStartCreatingClick={onStartCreatingClick}
        onOpenStudioClick={onOpenStudioClick}
      />

      {/* Section 12: Monumental Animated Dark Editorial Footer */}
      <footer
        ref={footerRef}
        className="relative overflow-hidden bg-[#070709] text-z-text-primary"
      >
        {/* Colossal Clearly-Legible Soft-Blurred ZEPTHIFY Backdrop */}
        <div
          ref={watermarkRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden select-none"
          style={{ willChange: "transform" }}
        >
          <span
            className="whitespace-nowrap font-cinema uppercase leading-[0.78] tracking-[0.01em] text-white/[0.15] blur-[7px] sm:blur-[10px]"
            style={{ fontSize: "clamp(10rem, 30vw, 29rem)" }}
          >
            ZEPTHIFY
          </span>
        </div>

        {/* Fine Film-Grain Texture + Subtle Edge Depth Vignette */}
        <div
          aria-hidden="true"
          className="z-film-grain pointer-events-none absolute inset-0 opacity-20 mix-blend-overlay"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_38%,rgba(7,7,9,0.52)_100%)]"
        />

        {/* Footer Foreground Content */}
        <div className="relative z-10 mx-auto max-w-6xl px-4 pb-10 pt-16 sm:px-6 sm:pb-12 sm:pt-20">
          {/* Upper 3-Column Editorial Grid */}
          <div className="grid grid-cols-1 gap-10 md:grid-cols-12 md:gap-8">
            {/* Column 1 (Left): Underlined Studio Action Link */}
            <div data-footer-col className="space-y-4 md:col-span-5">
              <button
                type="button"
                onClick={onOpenStudioClick}
                className="group inline-flex cursor-pointer items-center gap-2.5 font-mono text-xs font-medium uppercase tracking-[0.12em] text-z-text-primary transition-colors hover:text-z-accent"
              >
                <Aperture
                  className="h-4 w-4 shrink-0 text-z-accent transition-transform duration-500 group-hover:rotate-90"
                  aria-hidden="true"
                />
                <span className="relative pb-0.5 after:absolute after:bottom-0 after:left-0 after:h-px after:w-full after:bg-z-accent/70 after:transition-all after:duration-300 group-hover:after:bg-z-accent">
                  LAUNCH DEPTH STUDIO
                </span>
              </button>

              <p className="max-w-xs font-mono text-[11px] leading-relaxed text-z-text-secondary/80">
                Local-first Depth Anything 3 workspace for 16-bit grayscale
                &amp; colorized depth maps. Zero cloud telemetry.
              </p>
            </div>

            {/* Column 2 (Center): Studio & Account Stack */}
            <div data-footer-col className="md:col-span-4">
              <ul className="flex flex-col items-start gap-2.5">
                {STUDIO_LINKS.map((item) => (
                  <li key={item.label}>
                    {item.isAnchor ? (
                      <a
                        href={item.href}
                        onClick={(e) => handleAnchorClick(e, item.href)}
                        className="group inline-flex items-center gap-1.5 font-mono text-xs font-medium uppercase tracking-[0.1em] text-z-text-primary/95 transition-all duration-200 hover:translate-x-1 hover:text-z-accent"
                      >
                        <span>{item.label}</span>
                      </a>
                    ) : (
                      <Link
                        href={item.href}
                        className="group inline-flex items-center gap-1.5 font-mono text-xs font-medium uppercase tracking-[0.1em] text-z-text-primary/95 transition-all duration-200 hover:translate-x-1 hover:text-z-accent"
                      >
                        <span>{item.label}</span>
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            {/* Column 3 (Right): Right-Aligned Section Navigation Stack */}
            <nav
              data-footer-col
              aria-label="Footer navigation"
              className="md:col-span-3"
            >
              <ul className="flex flex-col items-start gap-2.5 md:items-end">
                {SECTION_LINKS.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      onClick={(e) => handleAnchorClick(e, link.href)}
                      className="inline-block font-mono text-xs font-medium uppercase tracking-[0.1em] text-z-text-primary/95 transition-all duration-200 hover:text-z-accent md:hover:-translate-x-1"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>

          {/* Lower Monumental Split Row: Giant Lime Lockup + Quick-Start Studio Input */}
          <div
            data-footer-bottom
            className="mt-20 grid grid-cols-1 gap-10 lg:mt-28 lg:grid-cols-12 lg:items-end"
          >
            {/* Bottom-Left: Monumental Stacked Lime Display Lockup (Explicit clamp fontSize!) */}
            <div className="lg:col-span-7">
              <button
                type="button"
                onClick={onStartCreatingClick}
                aria-label="Open Zepthify Depth Studio"
                className="group block cursor-pointer text-left focus-visible:rounded"
              >
                <span
                  className="block font-cinema leading-[0.9] tracking-[-0.01em] text-z-accent transition-colors duration-300 group-hover:text-z-accent-hover"
                  style={{ fontSize: "clamp(3.1rem, 7.6vw, 6.6rem)" }}
                >
                  <span data-footer-lime-line className="block">
                    zepthify
                  </span>
                  <span
                    data-footer-lime-line
                    className="inline-flex items-baseline gap-2.5 sm:gap-3"
                  >
                    <span>depth.studio</span>
                    <ArrowUpRight
                      className="h-[0.42em] w-[0.42em] shrink-0 translate-y-[0.04em] opacity-80 transition-transform duration-300 group-hover:translate-x-1 group-hover:-translate-y-1 group-hover:opacity-100"
                      aria-hidden="true"
                    />
                  </span>
                </span>
              </button>
            </div>

            {/* Bottom-Right: Functional Quick-Start Studio Input + Square Lime Submit Box */}
            <div data-footer-action className="lg:col-span-5 lg:pb-1">
              <form onSubmit={handleQuickStartSubmit} className="space-y-3">
                <label
                  htmlFor="footer-quickstart-email"
                  className="block font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-z-text-primary"
                >
                  START YOUR LOCAL STUDIO
                </label>
                <div className="flex items-stretch">
                  <input
                    id="footer-quickstart-email"
                    type="email"
                    value={quickEmail}
                    onChange={(e) => setQuickEmail(e.target.value)}
                    placeholder="Your email to register"
                    autoComplete="email"
                    className="h-14 min-w-0 flex-1 border border-r-0 border-z-border-strong/75 bg-z-elevated/80 px-4 text-sm text-z-text-primary placeholder:text-z-text-muted transition-colors focus:border-z-accent focus:bg-z-elevated focus:outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Continue to studio registration"
                    className="z-btn-outline-glow group flex h-14 w-14 shrink-0 cursor-pointer items-center justify-center bg-z-accent text-z-accent-ink hover:bg-z-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-z-accent focus-visible:ring-offset-2 focus-visible:ring-offset-[#070709]"
                  >
                    <ChevronRight
                      className="h-5 w-5 transition-transform duration-200 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Minimal Bottom Metadata Baseline & Fancy Back-to-Top Pill */}
          <div className="mt-14 flex flex-col justify-between gap-4 border-t border-dashed border-z-border/60 pt-6 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <BrandMark className="opacity-90" />
              <span className="hidden text-z-border-strong sm:inline">|</span>
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-z-text-muted">
                &copy; 2026 Zepthify &bull; Local-First Depth Studio
              </span>
            </div>

            <button
              type="button"
              onClick={handleBackToTop}
              aria-label="Scroll back to top"
              className="z-btn-outline-glow group inline-flex w-fit cursor-pointer items-center gap-3 rounded-full border border-z-border-strong/75 bg-z-surface/75 py-1.5 pl-4 pr-1.5 backdrop-blur-md transition-colors duration-200 hover:bg-z-elevated/90 focus-visible:outline-none"
            >
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-z-text-secondary transition-colors duration-200 group-hover:text-z-text-primary">
                Back to Top
              </span>
              <span className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-z-accent text-z-accent-ink shadow-[0_0_16px_rgba(181,243,109,0.35)]">
                <ArrowUp
                  className="h-3.5 w-3.5 transition-transform duration-300 ease-out group-hover:-translate-y-7"
                  aria-hidden="true"
                />
                <ArrowUp
                  className="absolute h-3.5 w-3.5 translate-y-7 transition-transform duration-300 ease-out group-hover:translate-y-0"
                  aria-hidden="true"
                />
              </span>
            </button>
          </div>
        </div>
      </footer>
    </>
  );
}
