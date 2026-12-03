"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ReactLenis, useLenis } from "lenis/react";
import { MotionConfig } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger);
}

function subscribeReducedMotion(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function LenisScrollTriggerSync() {
  useLenis(() => {
    ScrollTrigger.update();
  });

  useEffect(() => {
    const refreshId = window.setTimeout(() => {
      ScrollTrigger.refresh();
    }, 150);
    return () => window.clearTimeout(refreshId);
  }, []);

  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const prefersReducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false
  );

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10_000,
            refetchOnWindowFocus: false,
            retry: 0,
          },
        },
      })
  );

  // Per AGENTS.md & DESIGN_SYSTEM.md: disable Lenis inside /studio/* routes & when reduced motion is enabled
  const disableLenis =
    pathname?.startsWith("/studio") || prefersReducedMotion;

  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        {disableLenis ? (
          children
        ) : (
          <ReactLenis
            root
            options={{
              lerp: 0.1,
              duration: 1.15,
              smoothWheel: true,
              wheelMultiplier: 0.95,
            }}
          >
            <LenisScrollTriggerSync />
            {children}
          </ReactLenis>
        )}
      </MotionConfig>
    </QueryClientProvider>
  );
}
