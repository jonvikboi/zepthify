import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-z-accent focus-visible:ring-offset-2 focus-visible:ring-offset-z-bg disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
  {
    variants: {
      variant: {
        primary:
          "bg-z-accent text-z-accent-ink hover:bg-z-accent-hover font-medium",
        secondary:
          "border border-z-border bg-z-surface text-z-text-primary hover:bg-z-elevated hover:border-z-border-strong",
        outline:
          "border border-z-border bg-transparent text-z-text-primary hover:bg-z-surface hover:border-z-border-strong",
        ghost:
          "bg-transparent text-z-text-secondary hover:bg-z-surface hover:text-z-text-primary",
        destructive:
          "border border-z-error/40 bg-z-error/10 text-z-error hover:bg-z-error/20",
      },
      size: {
        sm: "h-8 rounded px-3 text-xs",
        default: "h-10 px-4 py-2 text-sm",
        lg: "h-12 px-6 text-sm tracking-tight",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { buttonVariants };
