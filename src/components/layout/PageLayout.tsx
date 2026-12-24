import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { PageHeader, type PageHeaderProps } from "./PageHeader";

export type PageLayoutVariant = "scroll" | "fill";

export interface PageLayoutProps extends Omit<PageHeaderProps, "className"> {
  variant?: PageLayoutVariant;
  /** Omit default bottom padding (used by `TerminalOverlay` when mobile keyboard is open). */
  disableBottomPadding?: boolean;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  children: ReactNode;
}

export function PageLayout({
  variant = "scroll",
  disableBottomPadding = false,
  title,
  subtitle,
  badge,
  back,
  actions,
  hideSidebarToggle,
  className,
  headerClassName,
  bodyClassName,
  children,
}: PageLayoutProps) {
  if (variant === "fill") {
    return (
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", className)}>
        <div className="shrink-0 bg-background pt-(--page-pt) pb-[calc(var(--page-gap)-0.25rem)] pl-[calc(var(--page-px)+var(--page-safe-pl))] pr-[calc(var(--page-px)+var(--page-safe-pr))]">
          <PageHeader
            title={title}
            subtitle={subtitle}
            badge={badge}
            back={back}
            actions={actions}
            hideSidebarToggle={hideSidebarToggle}
            className={headerClassName}
          />
        </div>
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-(--page-gap) pt-1 pl-[calc(var(--page-px)+var(--page-safe-pl))] pr-[calc(var(--page-px)+var(--page-safe-pr))]",
            !disableBottomPadding && "pb-(--page-fill-pb)",
            bodyClassName,
          )}
        >
          {children}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", className)}>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain scroll-pt-[calc(var(--page-pt)+2.25rem+var(--page-gap)+0.5rem)] pl-(--page-safe-pl) pr-(--page-safe-pr) [scrollbar-gutter:stable]">
        <div className="page-scroll-header sticky top-0 z-10 bg-background pt-(--page-pt) pb-[calc(var(--page-gap)-0.25rem)]">
          <div className="mx-auto w-full max-w-4xl px-(--page-px)">
            <PageHeader
              title={title}
              subtitle={subtitle}
              badge={badge}
              back={back}
              actions={actions}
              hideSidebarToggle={hideSidebarToggle}
              className={headerClassName}
            />
          </div>
        </div>
        <div
          className={cn(
            "mx-auto flex w-full max-w-4xl flex-col gap-(--page-section-gap) px-(--page-px) pt-1",
            !disableBottomPadding && "pb-(--page-scroll-pb)",
            bodyClassName,
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
