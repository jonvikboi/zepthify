import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] tabular-nums transition-colors",
  {
    variants: {
      variant: {
        default: "border-z-border bg-z-surface text-z-text-secondary",
        accent: "border-z-accent/35 bg-z-accent/10 text-z-accent",
        outline: "border-z-border bg-transparent text-z-text-secondary",
        placeholder:
          "border-z-border-strong bg-z-bg/90 text-z-text-primary",
        error: "border-z-error/40 bg-z-error/10 text-z-error",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
