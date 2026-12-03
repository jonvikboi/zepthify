"use client";

import { useGSAP } from "@gsap/react";
import { useQuery } from "@tanstack/react-query";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Cpu, Lock, Layers, Zap } from "lucide-react";
import { useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { SectionHeader } from "@/components/ui/section-header";
import { fetchBackendHealth } from "@/lib/api/client";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const MODEL_PROFILES = [
  {
    id: "depth-anything/DA3-SMALL",
    shortName: "DA3-SMALL",
    backbone: "DINOv2 ViT-S + DualDPT",
    params: "80M",
    vram: "~1.4 – 2.3 GB",
    role: "Fast interactive previews & long video sequences with temporal attention.",
  },
  {
    id: "depth-anything/DA3-BASE",
    shortName: "DA3-BASE",
    backbone: "DINOv2 ViT-B + DualDPT",
    params: "120M",
    vram: "~1.9 – 3.1 GB",
    role: "Balanced studio default combining sharp spatial boundaries and confidence maps.",
  },
  {
    id: "depth-anything/DA3MONO-LARGE",
    shortName: "DA3MONO-LARGE",
    backbone: "DINOv2 ViT-L + DPT",
    params: "335M",
    vram: "~2.6 – 4.2 GB",
    role: "Maximum single-frame monocular fidelity for hero stills and short clips.",
  },
] as const;

const ARCHITECTURE_PILLARS = [
  {
    icon: Lock,
    title: "100% Local Execution",
    body: "Zero paid inference APIs, zero token meters, and zero cloud uploads. Models cache locally inside your workspace.",
  },
  {
    icon: Cpu,
    title: "6 GB VRAM Discipline",
    body: "Single-resident GPU model loading, sequential background queue, and bfloat16 autocast tuned specifically for laptop RTX GPUs.",
  },
  {
    icon: Layers,
    title: "Pure 2D Precision",
    body: "Built around 16-bit depth arrays and HTML5 2D Canvas—excluding Gaussian splatting, Three.js, and heavy 3D mesh overhead.",
  },
  {
    icon: Zap,
    title: "Deterministic Re-Grading",
    body: "Because canonical raw depth is cached on disk, adjusting LUTs, gamma, or near/far clipping never re-triggers CUDA inference.",
  },
] as const;

export function TechnologySection() {
  const sectionRef = useRef<HTMLElement>(null);
  const { data: health } = useQuery({
    queryKey: ["system", "health"],
    queryFn: fetchBackendHealth,
  });

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-tech-reveal]", {
          y: 20,
          opacity: 0,
          duration: 0.6,
          stagger: 0.08,
          ease: "power2.out",
          clearProps: "transform",
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top 75%",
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
      id="technology"
      ref={sectionRef}
      className="border-b border-z-border bg-z-surface/40 py-24 sm:py-32"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeader
            index="04"
            eyebrow="Technology"
            title="Depth Anything 3, tuned for your local GPU."
            description="Official ByteDance-Seed Depth Anything 3 architecture running locally via PyTorch CUDA with predictable memory ceilings and zero external API keys."
          />

          {/* Unobtrusive Live Local Runtime Readout */}
          <div
            data-tech-reveal
            className="flex items-center gap-3 self-start rounded-md border border-z-border bg-z-bg px-3.5 py-2.5 font-mono text-[11px] tabular-nums lg:self-end"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                health?.runtime.cuda_available ? "bg-z-accent" : "bg-z-text-muted"
              }`}
              aria-hidden="true"
            />
            {health?.runtime.cuda_available ? (
              <span className="text-z-text-primary">
                LOCAL GPU READY &bull; {health.runtime.gpu_name} ({health.runtime.vram_total_mb} MiB)
              </span>
            ) : (
              <span className="text-z-text-secondary">
                TARGET PROFILE &bull; RTX 4050 6 GB VRAM &bull; CUDA BF16
              </span>
            )}
          </div>
        </div>

        {/* Model Variant Ledger */}
        <div
          data-tech-reveal
          className="mt-14 overflow-x-auto rounded-lg border border-z-border bg-z-bg"
        >
          <table className="w-full min-w-[680px] border-collapse text-left">
            <thead>
              <tr className="border-b border-z-border bg-z-surface font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-muted">
                <th className="px-5 py-3.5 font-medium">Model Checkpoint</th>
                <th className="px-5 py-3.5 font-medium">Architecture</th>
                <th className="px-5 py-3.5 font-medium">Params</th>
                <th className="px-5 py-3.5 font-medium">Est. VRAM (bf16)</th>
                <th className="px-5 py-3.5 font-medium">Primary Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-z-border text-sm">
              {MODEL_PROFILES.map((model) => (
                <tr
                  key={model.id}
                  className="transition-colors hover:bg-z-surface/70"
                >
                  <td className="px-5 py-4">
                    <div className="font-display font-medium text-z-text-primary">
                      {model.shortName}
                    </div>
                    <div className="font-mono text-[11px] text-z-text-muted">
                      {model.id}
                    </div>
                  </td>
                  <td className="px-5 py-4 font-mono text-xs text-z-text-secondary">
                    {model.backbone}
                  </td>
                  <td className="px-5 py-4 font-mono text-xs text-z-text-primary tabular-nums">
                    <Badge variant="default">{model.params}</Badge>
                  </td>
                  <td className="px-5 py-4 font-mono text-xs text-z-accent tabular-nums">
                    {model.vram}
                  </td>
                  <td className="px-5 py-4 text-xs leading-relaxed text-z-text-secondary">
                    {model.role}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Four Engineering Pillars */}
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ARCHITECTURE_PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <div
                key={pillar.title}
                data-tech-reveal
                className="flex flex-col gap-3 rounded-lg border border-z-border bg-z-surface p-5"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded border border-z-border bg-z-bg text-z-accent">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </div>
                <h3 className="font-display text-base font-medium text-z-text-primary">
                  {pillar.title}
                </h3>
                <p className="text-xs leading-relaxed text-z-text-secondary">
                  {pillar.body}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
