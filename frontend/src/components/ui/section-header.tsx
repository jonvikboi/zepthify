import { cn } from "@/lib/utils";

interface SectionHeaderProps {
  index: string;
  eyebrow: string;
  title: string;
  description?: string;
  align?: "left" | "center";
  className?: string;
}

export function SectionHeader({
  index,
  eyebrow,
  title,
  description,
  align = "left",
  className,
}: SectionHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-4",
        align === "center" && "items-center text-center",
        className
      )}
    >
      <div className="inline-flex items-center gap-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-z-text-secondary tabular-nums">
        <span className="text-z-accent">{index}</span>
        <span aria-hidden="true" className="h-px w-6 bg-z-border" />
        <span>{eyebrow}</span>
      </div>
      <h2 className="font-display text-[clamp(2rem,3.8vw,3.25rem)] font-medium leading-[1.04] tracking-[-0.03em] text-z-text-primary">
        {title}
      </h2>
      {description ? (
        <p
          className={cn(
            "text-base leading-relaxed text-z-text-secondary md:text-[17px]",
            align === "center" ? "max-w-2xl" : "max-w-xl"
          )}
        >
          {description}
        </p>
      ) : null}
    </div>
  );
}
