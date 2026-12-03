"use client";

import { useState } from "react";
import { DepthGallerySection } from "@/components/landing/depth-gallery";
import { FaqAndFooterSection } from "@/components/landing/faq-footer-section";
import { FeaturesShowcase } from "@/components/landing/features-showcase";
import { FloatingNavbar } from "@/components/landing/floating-navbar";
import { HeroSection } from "@/components/landing/hero-section";
import { StudioAccessDialogs } from "@/components/landing/studio-access-dialogs";
import { TechnologySection } from "@/components/landing/technology-section";
import { WorkflowSection } from "@/components/landing/workflow-section";

export default function LandingPage() {
  const [activeModal, setActiveModal] = useState<"signin" | "studio" | null>(
    null
  );

  return (
    <div className="relative flex min-h-screen flex-col bg-z-bg text-z-text-primary">
      {/* WCAG Skip Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-z-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-z-accent-ink"
      >
        Skip to main content
      </a>

      <FloatingNavbar
        onSignInClick={() => setActiveModal("signin")}
        onOpenStudioClick={() => setActiveModal("studio")}
      />

      <main id="main-content" className="flex-1">
        <HeroSection onStartCreatingClick={() => setActiveModal("studio")} />
        <FeaturesShowcase />
        <DepthGallerySection />
        <WorkflowSection />
        <TechnologySection />
        <FaqAndFooterSection
          onStartCreatingClick={() => setActiveModal("studio")}
          onOpenStudioClick={() => setActiveModal("studio")}
        />
      </main>

      <StudioAccessDialogs
        activeModal={activeModal}
        onClose={() => setActiveModal(null)}
      />
    </div>
  );
}
