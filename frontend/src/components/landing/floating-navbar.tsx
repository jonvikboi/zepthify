"use client";

import { useLenis } from "lenis/react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { ZepthifyCinemaLockup } from "@/components/landing/zepthify-cinema-lockup";
import { BrandMark } from "@/components/ui/brand-mark";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { label: "Features", href: "#features" },
  { label: "Gallery", href: "#gallery" },
  { label: "How It Works", href: "#workflow" },
] as const;

interface FloatingNavbarProps {
  heroBrandAnchorRef?: RefObject<HTMLDivElement | null>;
  onMorphReadyChange?: (ready: boolean) => void;
  entranceReady?: boolean;
  onSignInClick: () => void;
  onOpenStudioClick: () => void;
}

interface MorphGeometry {
  heroDocLeft: number;
  heroDocTop: number;
  heroHeight: number;
  navLeft: number;
  navTop: number;
  navHeight: number;
  morphDistance: number;
}

function smoothstep(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

export function FloatingNavbar({
  heroBrandAnchorRef,
  onMorphReadyChange,
  entranceReady = true,
  onSignInClick,
  onOpenStudioClick,
}: FloatingNavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [morphReady, setMorphReady] = useState(false);

  const navShellRef = useRef<HTMLElement>(null);
  const navBrandSlotRef = useRef<HTMLDivElement>(null);
  const morphBrandRef = useRef<HTMLAnchorElement>(null);
  const geometryRef = useRef<MorphGeometry | null>(null);
  const morphReadyRef = useRef(false);
  const reducedMotionRef = useRef(false);

  const applyScrollState = useCallback((scrollY: number) => {
    const navShell = navShellRef.current;
    const morphBrand = morphBrandRef.current;
    const geom = geometryRef.current;

    if (!navShell || !morphBrand || !geom || reducedMotionRef.current) {
      return;
    }

    const rawT = Math.max(0, Math.min(1, scrollY / geom.morphDistance));
    const t = smoothstep(rawT);

    // Smoothly shrink & glide hero [Logo] ZEPTHIFY into the exact navbar top-left slot
    const endScale =
      geom.heroHeight > 0 ? geom.navHeight / geom.heroHeight : 0.2;
    const currentScale = 1 + (endScale - 1) * t;
    const currentX = geom.heroDocLeft + (geom.navLeft - geom.heroDocLeft) * t;
    const currentY = geom.heroDocTop + (geom.navTop - geom.heroDocTop) * t;

    morphBrand.style.transform = `translate3d(${currentX.toFixed(2)}px, ${currentY.toFixed(2)}px, 0) scale(${currentScale.toFixed(4)})`;

    // Navbar shell blur-fades in cleanly while the brand shrinks into place
    const navReveal = smoothstep((rawT - 0.25) / 0.7);
    navShell.style.opacity = navReveal.toFixed(3);
    navShell.style.filter =
      navReveal >= 0.985 || navReveal <= 0.01
        ? "none"
        : `blur(${((1 - navReveal) * 8).toFixed(2)}px)`;
    navShell.style.pointerEvents = navReveal > 0.45 ? "auto" : "none";
  }, []);

  const measureGeometry = useCallback(() => {
    const heroAnchor = heroBrandAnchorRef?.current;
    const navSlot = navBrandSlotRef.current;
    if (!heroAnchor || !navSlot) return false;

    const heroRect = heroAnchor.getBoundingClientRect();
    const navRect = navSlot.getBoundingClientRect();
    if (heroRect.height < 10 || navRect.height < 10) return false;

    const heroDocTop = heroRect.top + window.scrollY;
    geometryRef.current = {
      heroDocLeft: heroRect.left,
      heroDocTop,
      heroHeight: heroRect.height,
      navLeft: navRect.left,
      navTop: navRect.top,
      navHeight: navRect.height,
      morphDistance: Math.max(200, Math.min(300, heroDocTop + 140)),
    };

    return true;
  }, [heroBrandAnchorRef]);

  // Hide navbar shell imperatively before first paint when scroll-morph is active
  // (never via JSX `style` prop, so React re-renders never overwrite scrolled opacity).
  useLayoutEffect(() => {
    const navShell = navShellRef.current;
    if (!navShell || !heroBrandAnchorRef) return;
    const reduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (reduced) {
      navShell.style.opacity = "1";
      navShell.style.pointerEvents = "auto";
      navShell.style.filter = "none";
    } else if (window.scrollY < 10) {
      navShell.style.opacity = "0";
      navShell.style.pointerEvents = "none";
    }
  }, [heroBrandAnchorRef]);

  useEffect(() => {
    if (!heroBrandAnchorRef) return;

    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mql.matches;
    if (mql.matches) {
      if (navShellRef.current) {
        navShellRef.current.style.opacity = "1";
        navShellRef.current.style.pointerEvents = "auto";
        navShellRef.current.style.filter = "none";
      }
      return;
    }

    let rafId = 0;

    const syncNow = () => {
      if (measureGeometry()) {
        if (!morphReadyRef.current) {
          morphReadyRef.current = true;
          setMorphReady(true);
        }
        applyScrollState(window.scrollY);
      }
    };

    const scheduleSync = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncNow);
    };

    const onScroll = () => {
      if (!geometryRef.current) {
        syncNow();
        return;
      }
      applyScrollState(window.scrollY);
    };

    // Measure immediately, after web fonts load, and on layout/resize changes
    scheduleSync();
    const settleTimer = window.setTimeout(scheduleSync, 120);

    if (document.fonts?.ready) {
      document.fonts.ready.then(scheduleSync);
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", scheduleSync, { passive: true });

    const resizeObserver = new ResizeObserver(scheduleSync);
    if (heroBrandAnchorRef.current) {
      resizeObserver.observe(heroBrandAnchorRef.current);
    }
    if (navBrandSlotRef.current) {
      resizeObserver.observe(navBrandSlotRef.current);
    }
    resizeObserver.observe(document.documentElement);

    return () => {
      window.clearTimeout(settleTimer);
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", scheduleSync);
      resizeObserver.disconnect();
    };
  }, [heroBrandAnchorRef, measureGeometry, applyScrollState]);

  // Re-measure right after intro loader finishes & scrollbar unlocks
  useEffect(() => {
    if (!entranceReady || reducedMotionRef.current) return;
    const id = requestAnimationFrame(() => {
      if (measureGeometry()) {
        if (!morphReadyRef.current) {
          morphReadyRef.current = true;
          setMorphReady(true);
        }
        applyScrollState(window.scrollY);
      }
    });
    return () => cancelAnimationFrame(id);
  }, [entranceReady, measureGeometry, applyScrollState]);

  // Keep morph locked in sync with Lenis smooth scroll ticks
  const lenis = useLenis(
    (instance) => {
      if (reducedMotionRef.current) return;
      if (!geometryRef.current) {
        if (measureGeometry()) {
          if (!morphReadyRef.current) {
            morphReadyRef.current = true;
            setMorphReady(true);
          }
        }
      }
      applyScrollState(instance.scroll);
    },
    [measureGeometry, applyScrollState]
  );

  // Notify parent declaratively when scroll morph takes over the hero anchor
  useEffect(() => {
    onMorphReadyChange?.(morphReady);
    return () => {
      onMorphReadyChange?.(false);
    };
  }, [morphReady, onMorphReadyChange]);

  const handleNavPointerMove = (event: PointerEvent<HTMLElement>) => {
    const nav = navShellRef.current;
    if (!nav) return;
    const rect = nav.getBoundingClientRect();
    nav.style.setProperty("--lg-x", `${(event.clientX - rect.left).toFixed(1)}px`);
    nav.style.setProperty("--lg-y", `${(event.clientY - rect.top).toFixed(1)}px`);
    nav.style.setProperty("--lg-on", "1");
  };

  const handleNavPointerLeave = () => {
    navShellRef.current?.style.setProperty("--lg-on", "0");
  };

  const handleAnchorClick = (
    event: MouseEvent<HTMLAnchorElement>,
    href: string
  ) => {
    event.preventDefault();
    setMobileOpen(false);
    if (lenis) {
      lenis.scrollTo(href, { offset: -88, duration: 1.05 });
    } else {
      const target = document.querySelector(href);
      target?.scrollIntoView({ behavior: "auto" });
    }
  };

  return (
    <>
      {/* Continuous Fixed Morphing Brand Lockup (Hero Enlarged -> Exact Navbar Top-Left) */}
      <a
        ref={morphBrandRef}
        href="#top"
        onClick={(e) => handleAnchorClick(e, "#top")}
        aria-label="Zepthify home"
        className={cn(
          "fixed left-0 top-0 z-50 origin-top-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-z-accent",
          morphReady ? "opacity-100" : "pointer-events-none opacity-0"
        )}
        style={{ willChange: "transform" }}
      >
        <ZepthifyCinemaLockup
          animateFocusPull
          waitForEntrance={!entranceReady}
        />
      </a>

      <header className="pointer-events-none fixed inset-x-0 top-0 z-40 px-4 pt-4 sm:px-6">
        <nav
          ref={navShellRef}
          onPointerMove={handleNavPointerMove}
          onPointerLeave={handleNavPointerLeave}
          aria-label="Primary navigation"
          className="z-liquid-glass-pill mx-auto flex max-w-5xl items-center justify-between px-5 py-2 sm:px-6 sm:py-2.5"
        >
          {/* Reserved exact top-left slot where the hero brand shrinks & docks */}
          <div
            ref={navBrandSlotRef}
            className="relative z-10 flex h-7 w-[132px] shrink-0 items-center sm:w-[144px]"
          >
            {/* Fallback visible brand when reduced-motion or no hero anchor */}
            {!morphReady ? (
              <a
                href="#top"
                onClick={(e) => handleAnchorClick(e, "#top")}
                className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-z-accent"
                aria-label="Zepthify home"
              >
                <BrandMark />
              </a>
            ) : (
              <span className="sr-only">Zepthify</span>
            )}
          </div>

          {/* Desktop Links */}
          <div className="relative z-10 hidden items-center gap-1 md:flex">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={(e) => handleAnchorClick(e, link.href)}
                className="rounded-full px-4 py-1.5 text-sm font-medium text-z-text-primary/80 transition-all duration-200 hover:bg-white/[0.09] hover:text-z-text-primary"
              >
                {link.label}
              </a>
            ))}
          </div>

          {/* Desktop Actions */}
          <div className="relative z-10 hidden items-center gap-2.5 md:flex">
            <Button
              variant="ghost"
              size="sm"
              onClick={onSignInClick}
              className="z-btn-outline-glow rounded-full border border-white/15 bg-white/[0.05] px-4 text-z-text-primary/90 hover:bg-white/[0.11]"
            >
              Sign In
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={onOpenStudioClick}
              className="z-btn-outline-glow rounded-full px-4"
            >
              Open Studio
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>

          {/* Mobile Toggle */}
          <Button
            variant="ghost"
            size="icon"
            className="z-pill-outline-glow relative z-10 rounded-full border border-white/15 bg-white/[0.05] md:hidden"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav-panel"
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
          >
            {mobileOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <Menu className="h-4 w-4" />
            )}
          </Button>
        </nav>

        {/* Mobile Dropdown Panel */}
        <AnimatePresence>
          {mobileOpen ? (
            <motion.div
              id="mobile-nav-panel"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="z-liquid-glass-pill pointer-events-auto mx-auto mt-2.5 max-w-5xl rounded-3xl p-4 md:hidden"
            >
              <div className="relative z-10 flex flex-col gap-1 border-b border-white/10 pb-4">
                {NAV_LINKS.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    onClick={(e) => handleAnchorClick(e, link.href)}
                    className="rounded-full px-4 py-2.5 text-sm font-medium text-z-text-primary hover:bg-white/[0.08]"
                  >
                    {link.label}
                  </a>
                ))}
              </div>
              <div className="relative z-10 mt-4 grid grid-cols-2 gap-2.5">
                <Button
                  variant="secondary"
                  size="default"
                  className="z-btn-outline-glow rounded-full border-white/15 bg-white/[0.06]"
                  onClick={() => {
                    setMobileOpen(false);
                    onSignInClick();
                  }}
                >
                  Sign In
                </Button>
                <Button
                  variant="primary"
                  size="default"
                  className="z-btn-outline-glow rounded-full"
                  onClick={() => {
                    setMobileOpen(false);
                    onOpenStudioClick();
                  }}
                >
                  Open Studio
                </Button>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </header>
    </>
  );
}
