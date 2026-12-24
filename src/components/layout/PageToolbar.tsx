import type { ReactNode } from "react";

import { useViewport } from "@/hooks/useViewport";
import { cn } from "@/lib/utils";

export interface PageToolbarProps {
  start?: ReactNode;
  /**
   * Secondary toolbar control (e.g. a segmented filter). When `start` and `end`
   * wrap onto two lines, the `end` slot expands to fill the full second line,
   * so full-width controls such as `Tabs` should use `min-w-0 flex-auto` with
   * `TabsList` `min-w-full`.
   */
  end?: ReactNode;
  className?: string;
}

export function PageToolbar({ start, end, className }: PageToolbarProps) {
  const { isPortraitMobile } = useViewport();

  return (
    <div
      className={cn(
        "flex shrink-0 gap-x-2 gap-y-(--page-gap)",
        isPortraitMobile
          ? "flex-col"
          : "flex-row flex-wrap items-center justify-between",
        className,
      )}
    >
      {start ? (
        <div
          className={cn(
            isPortraitMobile
              ? "w-full min-w-0"
              : end
                ? // High grow ratio keeps `end` at its natural compact width on a
                  // single line while letting `end` (`flex-auto`) fill the full
                  // second line as soon as `flex-wrap` breaks below 180px.
                  "min-w-[min(100%,180px)] flex-[9999_1_180px]"
                : "min-w-0 flex-1",
          )}
        >
          {start}
        </div>
      ) : null}
      {end ? (
        <div
          className={cn(
            "flex max-w-full min-w-0 items-center gap-2",
            isPortraitMobile
              ? "w-full"
              : start
                ? "flex-auto"
                : "ms-auto shrink-0",
          )}
        >
          {end}
        </div>
      ) : null}
    </div>
  );
}
