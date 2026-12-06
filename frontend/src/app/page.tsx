"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { DepthGallerySection } from "@/components/landing/depth-gallery";
import { DirectionalCursor } from "@/components/landing/directional-cursor";
import { FaqAndFooterSection } from "@/components/landing/faq-footer-section";
import { FeaturesShowcase } from "@/components/landing/features-showcase";
import { FloatingNavbar } from "@/components/landing/floating-navbar";
import { HeroSection } from "@/components/landing/hero-section";
import { IntroLoader } from "@/components/landing/intro-loader";
import { TechnologySection } from "@/components/landing/technology-section";
import { useButtonCursorGlow } from "@/components/landing/use-button-cursor-glow";
import { WorkflowSection } from "@/components/landing/workflow-section";

export default function LandingPage() {
  const router = useRouter();
  useButtonCursorGlow();
  const heroBrandAnchorRef = useRef<HTMLDivElement>(null);
  const [heroMorphReady, setHeroMorphReady] = useState(false);
  const [heroEntranceReady, setHeroEntranceReady] = useState(false);
  const [introDone, setIntroDone] = useState(false);

  const handleRevealStart = useCallback(() => {
    setHeroEntranceReady(true);
  }, []);

  const handleIntroComplete = useCallback(() => {
    setIntroDone(true);
  }, []);

  return (
    <div className="relative flex min-h-screen flex-col bg-z-bg text-z-text-primary">
      {/* Custom Directional Motion-Blur Arrow Cursor (Landing Page Only) */}
      <DirectionalCursor />

      {/* Intro / Loading Sequence: Liquid Glass Logo -> Staggered 5-Bar Palette Curtain */}
      {!introDone ? (
        <IntroLoader
          onRevealStart={handleRevealStart}
          onComplete={handleIntroComplete}
        />
      ) : null}

      {/* WCAG Skip Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-z-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-z-accent-ink"
      >
        Skip to main content
      </a>

      <FloatingNavbar
        heroBrandAnchorRef={heroBrandAnchorRef}
        onMorphReadyChange={setHeroMorphReady}
        entranceReady={heroEntranceReady}
        onSignInClick={() => router.push("/login")}
        onOpenStudioClick={() => router.push("/projects")}
      />

      <main id="main-content" className="flex-1">
        <HeroSection
          brandAnchorRef={heroBrandAnchorRef}
          isBrandMorphActive={heroMorphReady}
          entranceReady={heroEntranceReady}
          onStartCreatingClick={() => router.push("/projects")}
        />
        <FeaturesShowcase />
        <DepthGallerySection />
        <WorkflowSection />
        <TechnologySection />
        <FaqAndFooterSection
          onStartCreatingClick={() => router.push("/projects")}
          onOpenStudioClick={() => router.push("/projects")}
        />
      </main>
    </div>
  );
}
