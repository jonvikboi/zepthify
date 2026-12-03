"use client";

import { useLenis } from "lenis/react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";
import { BrandMark } from "@/components/ui/brand-mark";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { label: "Features", href: "#features" },
  { label: "Gallery", href: "#gallery" },
  { label: "How It Works", href: "#workflow" },
] as const;

interface FloatingNavbarProps {
  onSignInClick: () => void;
  onOpenStudioClick: () => void;
}

export function FloatingNavbar({
  onSignInClick,
  onOpenStudioClick,
}: FloatingNavbarProps) {
  const lenis = useLenis();
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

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
    <header className="fixed inset-x-0 top-0 z-40 px-4 pt-4 sm:px-6">
      <nav
        aria-label="Primary navigation"
        className={cn(
          "mx-auto flex max-w-6xl items-center justify-between rounded-lg border px-4 py-2.5 transition-colors duration-200 sm:px-5",
          scrolled
            ? "border-z-border-strong bg-z-surface/95 shadow-[0_12px_36px_rgba(0,0,0,0.55)]"
            : "border-z-border bg-z-surface/85"
        )}
      >
        <a
          href="#top"
          onClick={(e) => handleAnchorClick(e, "#top")}
          className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-z-accent"
          aria-label="Zepthify home"
        >
          <BrandMark />
        </a>

        {/* Desktop Links */}
        <div className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={(e) => handleAnchorClick(e, link.href)}
              className="rounded-md px-3.5 py-2 text-sm text-z-text-secondary transition-colors hover:bg-z-elevated hover:text-z-text-primary"
            >
              {link.label}
            </a>
          ))}
        </div>

        {/* Desktop Actions */}
        <div className="hidden items-center gap-2 md:flex">
          <Button variant="ghost" size="sm" onClick={onSignInClick}>
            Sign In
          </Button>
          <Button variant="primary" size="sm" onClick={onOpenStudioClick}>
            Open Studio
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>

        {/* Mobile Toggle */}
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav-panel"
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
        >
          {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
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
            className="mx-auto mt-2 max-w-6xl rounded-lg border border-z-border bg-z-surface p-4 shadow-2xl md:hidden"
          >
            <div className="flex flex-col gap-1 border-b border-z-border pb-4">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={(e) => handleAnchorClick(e, link.href)}
                  className="rounded-md px-3 py-2.5 text-sm font-medium text-z-text-primary hover:bg-z-elevated"
                >
                  {link.label}
                </a>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="default"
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
  );
}
