"use client";

import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { useEffect, useId, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  eyebrow?: string;
  title: string;
  description?: string;
  size?: "md" | "lg" | "xl";
  children: ReactNode;
}

export function Dialog({
  open,
  onClose,
  eyebrow,
  title,
  description,
  size = "md",
  children,
}: DialogProps) {
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descId : undefined}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 bg-z-bg/85"
            aria-hidden="true"
          />
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className={cn(
              "relative z-10 flex max-h-[90dvh] w-full flex-col rounded-lg border border-z-border bg-z-surface p-6 shadow-2xl",
              size === "xl"
                ? "max-w-3xl"
                : size === "lg"
                  ? "max-w-2xl"
                  : "max-w-lg"
            )}
          >
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-z-border pb-4">
              <div className="space-y-1">
                {eyebrow ? (
                  <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-z-accent">
                    {eyebrow}
                  </p>
                ) : null}
                <h2
                  id={titleId}
                  className="font-display text-xl font-medium tracking-[-0.02em] text-z-text-primary"
                >
                  {title}
                </h2>
                {description ? (
                  <p id={descId} className="text-xs text-z-text-secondary">
                    {description}
                  </p>
                ) : null}
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={onClose}
                aria-label="Close dialog"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pt-5">{children}</div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
