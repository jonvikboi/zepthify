"use client";

import { AnimatePresence, motion } from "motion/react";
import { Plus } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";

export interface AccordionItemData {
  id: string;
  question: string;
  answer: string;
  tag?: string;
}

interface AccordionProps {
  items: readonly AccordionItemData[];
  defaultOpenId?: string;
  className?: string;
}

export function Accordion({
  items,
  defaultOpenId,
  className,
}: AccordionProps) {
  const [openId, setOpenId] = useState<string | null>(defaultOpenId ?? null);
  const baseId = useId();

  return (
    <div
      className={cn(
        "divide-y divide-z-border border-y border-z-border",
        className
      )}
    >
      {items.map((item, idx) => {
        const isOpen = openId === item.id;
        const triggerId = `${baseId}-trigger-${item.id}`;
        const panelId = `${baseId}-panel-${item.id}`;

        return (
          <div key={item.id} className="group">
            <h3 className="m-0">
              <button
                id={triggerId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpenId(isOpen ? null : item.id)}
                className="flex w-full items-center justify-between gap-6 py-6 text-left transition-colors hover:text-z-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-z-accent cursor-pointer"
              >
                <div className="flex items-baseline gap-4 md:gap-6">
                  <span className="font-mono text-xs text-z-text-muted tabular-nums">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <span className="font-display text-lg font-medium tracking-[-0.02em] text-z-text-primary md:text-xl">
                    {item.question}
                  </span>
                </div>
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-8 w-8 shrink-0 items-center justify-center rounded border border-z-border bg-z-surface text-z-text-secondary transition-transform duration-200 group-hover:border-z-border-strong group-hover:text-z-text-primary",
                    isOpen && "rotate-45 border-z-accent/50 text-z-accent"
                  )}
                >
                  <Plus className="h-4 w-4" />
                </span>
              </button>
            </h3>

            <AnimatePresence initial={false}>
              {isOpen ? (
                <motion.div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="pb-6 pl-8 pr-10 md:pl-11 md:pr-14">
                    <p className="max-w-3xl text-sm leading-relaxed text-z-text-secondary md:text-[15px]">
                      {item.answer}
                    </p>
                    {item.tag ? (
                      <div className="mt-3 font-mono text-[11px] uppercase tracking-[0.1em] text-z-text-muted">
                        {item.tag}
                      </div>
                    ) : null}
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}
