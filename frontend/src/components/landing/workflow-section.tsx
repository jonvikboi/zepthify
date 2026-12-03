"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Cpu, Sliders, Upload } from "lucide-react";
import { useRef } from "react";
import { SectionHeader } from "@/components/ui/section-header";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const WORKFLOW_STEPS = [
  {
    number: "01",
    title: "Import",
    subtitle: "Local Media Ingestion",
    description:
      "Drop still photography or video footage directly into a project workspace. Assets stay strictly on your local filesystem with immediate thumbnailing, EXIF normalization, and FFprobe stream inspection.",
    specs: ["JPEG / PNG / WebP / HEIC / TIFF", "MP4 / MOV / WebM / MKV", "Zero Cloud Uploads"],
    icon: Upload,
  },
  {
    number: "02",
    title: "Generate",
    subtitle: "CUDA Depth Inference",
    description:
      "Select DA3-SMALL, DA3-BASE, or DA3MONO-LARGE and run Depth Anything 3 locally in bfloat16 precision. Output saves into a lossless 16-bit raw depth cache so GPU compute runs only once per configuration.",
    specs: ["Single-Resident 6 GB VRAM Policy", "Sliding-Window Video Chunks", "16-Bit Raw Depth Cache"],
    icon: Cpu,
  },
  {
    number: "03",
    title: "Refine and Export",
    subtitle: "Non-Destructive Grading & Output",
    description:
      "Adjust near/far depth clipping, gamma, contrast, edge clarity, inversion, and scientific colormaps at 60 FPS on HTML5 2D Canvas. When ready, export 16-bit PNG/TIFF stills, colorized MP4s, or side-by-side splits.",
    specs: ["Instant 2D Canvas LUT Grading", "16-Bit Lossless PNG & TIFF", "H.264 MP4 & Sequence ZIP"],
    icon: Sliders,
  },
] as const;

export function WorkflowSection() {
  const sectionRef = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-workflow-step]", {
          y: 28,
          opacity: 0,
          duration: 0.65,
          stagger: 0.14,
          ease: "power3.out",
          clearProps: "transform",
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 74%",
            once: true,
          },
        });
      });

      return () => mm.revert();
    },
    { scope: sectionRef }
  );

  return (
    <section
      id="workflow"
      ref={sectionRef}
      className="border-b border-z-border bg-z-bg py-24 sm:py-32"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeader
          index="03"
          eyebrow="How It Works"
          title="Three disciplined steps from frame to depth."
          description="Separate heavy neural inference from interactive visual refinement so every iteration stays responsive and non-destructive."
        />

        <ol className="mt-14 grid grid-cols-1 divide-y divide-z-border border border-z-border bg-z-surface md:grid-cols-3 md:divide-x md:divide-y-0">
          {WORKFLOW_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <li
                key={step.number}
                data-workflow-step
                className="flex flex-col justify-between gap-8 p-6 transition-colors hover:bg-z-elevated/45 sm:p-8"
              >
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-4xl font-semibold tracking-[-0.04em] text-z-accent tabular-nums sm:text-5xl">
                      {step.number}
                    </span>
                    <span
                      aria-hidden="true"
                      className="flex h-10 w-10 items-center justify-center rounded border border-z-border bg-z-bg text-z-text-secondary"
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                  </div>

                  <div className="space-y-2">
                    <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-z-text-muted">
                      {step.subtitle}
                    </p>
                    <h3 className="font-display text-2xl font-medium tracking-[-0.02em] text-z-text-primary">
                      {step.title}
                    </h3>
                  </div>

                  <p className="text-sm leading-relaxed text-z-text-secondary">
                    {step.description}
                  </p>
                </div>

                <ul className="space-y-2 border-t border-z-border pt-5 font-mono text-[11px] text-z-text-secondary">
                  {step.specs.map((spec) => (
                    <li key={spec} className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-1 w-1 rounded-full bg-z-accent"
                      />
                      <span>{spec}</span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
