"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { BrandMark } from "@/components/ui/brand-mark";

interface AuthSplitShellProps {
  eyebrow: string;
  title: string;
  subtitle: string;
  artworkSrc: string;
  artworkAlt: string;
  artworkLabel: string;
  artworkCaption: string;
  footerPrompt: string;
  footerLinkLabel: string;
  footerLinkHref: string;
  children: ReactNode;
}

/**
 * Premium monochromatic split-screen authentication layout:
 * minimal form surface on one side, cinematic grayscale depth-map artwork on the other.
 */
export function AuthSplitShell({
  eyebrow,
  title,
  subtitle,
  artworkSrc,
  artworkAlt,
  artworkLabel,
  artworkCaption,
  footerPrompt,
  footerLinkLabel,
  footerLinkHref,
  children,
}: AuthSplitShellProps) {
  return (
    <div className="grid min-h-screen w-full grid-cols-1 bg-z-bg text-z-text-primary lg:grid-cols-12">
      {/* Form Column */}
      <div className="flex flex-col justify-between px-6 py-8 sm:px-10 lg:col-span-5 lg:border-r lg:border-z-border lg:px-12 lg:py-10">
        <header className="flex items-center justify-between">
          <Link
            href="/"
            aria-label="Back to Zepthify home"
            className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-z-accent"
          >
            <BrandMark />
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-secondary transition-colors hover:text-z-text-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Home
          </Link>
        </header>

        <main className="mx-auto my-12 w-full max-w-sm">
          <div className="space-y-3">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-z-accent">
              {eyebrow}
            </p>
            <h1 className="font-display text-3xl font-semibold tracking-[-0.03em] text-z-text-primary sm:text-4xl">
              {title}
            </h1>
            <p className="text-sm leading-relaxed text-z-text-secondary">
              {subtitle}
            </p>
          </div>

          <div className="mt-8">{children}</div>

          <p className="mt-8 border-t border-z-border pt-6 text-center text-sm text-z-text-secondary">
            {footerPrompt}{" "}
            <Link
              href={footerLinkHref}
              className="font-medium text-z-text-primary underline decoration-z-border underline-offset-4 transition-colors hover:text-z-accent hover:decoration-z-accent"
            >
              {footerLinkLabel}
            </Link>
          </p>
        </main>

        <footer className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted">
          <span>LOCAL SQLITE · ARGON2ID</span>
          <span>HTTPONLY SESSION</span>
        </footer>
      </div>

      {/* Cinematic Grayscale Depth Artwork Column */}
      <aside
        aria-label="Grayscale depth map artwork"
        className="relative hidden overflow-hidden bg-z-surface lg:col-span-7 lg:flex lg:flex-col lg:justify-between"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={artworkSrc}
          alt={artworkAlt}
          className="absolute inset-0 h-full w-full object-cover opacity-85"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-z-bg via-z-bg/30 to-z-bg/60"
        />

        {/* Top Optical Frame Bar */}
        <div className="relative z-10 flex items-center justify-between border-b border-z-border/80 bg-z-bg/65 px-8 py-4 font-mono text-[11px] uppercase tracking-[0.12em] text-z-text-secondary">
          <span className="inline-flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-z-accent" aria-hidden="true" />
            {artworkLabel}
          </span>
          <span className="tabular-nums text-z-text-muted">Z-PLANE // 16-BIT LINEAR</span>
        </div>

        {/* Bottom Caption & Depth Scale */}
        <div className="relative z-10 mt-auto border-t border-z-border/80 bg-z-bg/80 px-8 py-6">
          <div className="flex flex-col gap-4">
            <p className="max-w-lg font-display text-xl font-medium tracking-[-0.02em] text-z-text-primary">
              {artworkCaption}
            </p>
            <div className="space-y-1.5">
              <div
                aria-hidden="true"
                className="h-2 w-full rounded-sm border border-z-border bg-gradient-to-r from-[#080809] via-[#71717A] to-[#F4F4F5]"
              />
              <div className="flex justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-z-text-muted tabular-nums">
                <span>FAR 0.000</span>
                <span>MID 0.500</span>
                <span>NEAR 1.000</span>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
