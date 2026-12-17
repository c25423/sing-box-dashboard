import type { ReactNode } from "react";

import { useViewport } from "@/hooks/useViewport";
import { cn } from "@/lib/utils";

export interface PageToolbarProps {
  start?: ReactNode;
  end?: ReactNode;
  className?: string;
}

export function PageToolbar({ start, end, className }: PageToolbarProps) {
  const { isPortraitMobile } = useViewport();

  return (
    <div
      className={cn(
        "flex shrink-0 gap-2",
        isPortraitMobile
          ? "flex-col"
          : "flex-row flex-wrap items-center justify-between",
        className,
      )}
    >
      {start ? (
        <div className={cn(isPortraitMobile ? "w-full min-w-0" : "min-w-[180px] flex-1")}>
          {start}
        </div>
      ) : null}
      {end ? (
        <div
          className={cn(
            "flex max-w-full min-w-0 shrink-0 items-center gap-2",
            isPortraitMobile && "w-full",
          )}
        >
          {end}
        </div>
      ) : null}
    </div>
  );
}
