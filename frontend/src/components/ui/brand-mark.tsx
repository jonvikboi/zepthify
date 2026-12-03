import { cn } from "@/lib/utils";

interface BrandMarkProps {
  className?: string;
  showWordmark?: boolean;
}

/**
 * Original geometric stacked depth-plane aperture mark for Zepthify.
 */
export function BrandMark({
  className,
  showWordmark = true,
}: BrandMarkProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="2"
          y="2"
          width="20"
          height="20"
          rx="4"
          stroke="#2D2D33"
          strokeWidth="1.25"
          fill="#111113"
        />
        <path
          d="M6.5 7.5H17.5L13.5 12H6.5V7.5Z"
          fill="#F4F4F5"
        />
        <path
          d="M10.5 12H17.5V16.5H6.5L10.5 12Z"
          fill="#B5F36D"
        />
      </svg>
      {showWordmark ? (
        <span className="font-display text-base font-semibold tracking-[-0.03em] text-z-text-primary">
          Zepthify
        </span>
      ) : null}
    </span>
  );
}
