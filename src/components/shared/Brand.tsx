import { cn } from "@/lib/utils";

export interface BrandProps {
  className?: string;
  version?: string | null;
  subtitle?: string | null;
  compact?: boolean;
  showIcon?: boolean;
}

export function Brand({
  className,
  version,
  subtitle,
  compact = false,
  showIcon = true,
}: BrandProps) {
  return (
    <div className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      {showIcon ? (
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground",
            compact ? "size-7" : "size-8",
          )}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={compact ? "size-4" : "size-4.5"}
          >
            <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" />
            <path d="M12 12 20 7.5" />
            <path d="M12 12v9" />
            <path d="M12 12 4 7.5" />
          </svg>
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        <span
          className={cn(
            "font-semibold tracking-[-0.01em] whitespace-nowrap text-foreground",
            compact ? "text-sm leading-5" : "text-base leading-5",
          )}
        >
          sing-box
        </span>
        {version ? (
          <span
            className="tabular-mono max-w-full truncate text-[11px] leading-3.5 text-muted-foreground"
            dir="ltr"
            title={version}
          >
            {version}
          </span>
        ) : null}
        {subtitle ? (
          <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            {subtitle}
          </span>
        ) : null}
      </div>
    </div>
  );
}
