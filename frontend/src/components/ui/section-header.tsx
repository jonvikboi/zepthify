import { TapeHeading, type TapeVariant } from "@/components/ui/tape-heading";
import { cn } from "@/lib/utils";

interface SectionHeaderProps {
  index: string;
  eyebrow: string;
  title: string;
  description?: string;
  align?: "left" | "center";
  tapeVariant?: TapeVariant;
  className?: string;
}

const INDEX_TO_VARIANT: Record<string, TapeVariant> = {
  "01": "diagonal-up",
  "02": "diagonal-down",
  "03": "horizontal-cross",
  "04": "diagonal-up",
  "05": "diagonal-down",
};

export function SectionHeader({
  index,
  eyebrow,
  title,
  description,
  align = "left",
  tapeVariant,
  className,
}: SectionHeaderProps) {
  const hasTrailingDot = title.endsWith(".");
  const cleanTitle = hasTrailingDot ? title.slice(0, -1) : title;
  const resolvedVariant =
    tapeVariant ?? INDEX_TO_VARIANT[index] ?? "diagonal-up";

  return (
    <div
      className={cn(
        "flex flex-col gap-3",
        align === "center" && "items-center text-center",
        className
      )}
    >
      <div className="inline-flex items-center gap-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-z-text-secondary tabular-nums">
        <span className="text-z-accent">{index}</span>
        <span aria-hidden="true" className="h-px w-6 bg-z-border" />
        <span>{eyebrow}</span>
      </div>

      <TapeHeading
        text={cleanTitle}
        accentPeriod={hasTrailingDot}
        variant={resolvedVariant}
        wrapperClassName={align === "left" ? "-ml-4 sm:-ml-6" : undefined}
        className="text-[clamp(1.95rem,3.6vw,3.1rem)] font-semibold leading-[1.04] tracking-[-0.03em]"
      />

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
