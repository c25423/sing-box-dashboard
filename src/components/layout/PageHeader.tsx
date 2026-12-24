import type { ReactNode } from "react";
import { ArrowLeft, PanelLeft } from "lucide-react";

import { useI18n } from "@/app/i18n";
import { useSidebar } from "@/components/layout/SidebarContext";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PageHeaderBack {
  label: string;
  onClick: () => void;
}

export interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  back?: PageHeaderBack;
  actions?: ReactNode;
  hideSidebarToggle?: boolean;
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  badge,
  back,
  actions,
  hideSidebarToggle = false,
  className,
}: PageHeaderProps) {
  const { t } = useI18n();
  const {
    isOverlay,
    overlayOpen,
    toggleOverlay,
    triggerRef,
    navBadgeDot,
  } = useSidebar();

  return (
    <header
      className={cn(
        "flex shrink-0 flex-wrap items-start justify-between gap-2",
        className,
      )}
    >
      <div
        className={cn(
          "flex flex-1 items-start gap-2",
          back ? "min-w-[min(100%,10.5rem)]" : "min-w-[min(100%,7.5rem)]",
        )}
      >
        {!hideSidebarToggle && isOverlay ? (
          <Button
            ref={triggerRef}
            type="button"
            variant="outline"
            size="icon"
            className="relative shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={t("Toggle navigation")}
            aria-expanded={overlayOpen}
            title={t("Toggle navigation")}
            onClick={toggleOverlay}
          >
            <PanelLeft className="size-4 rtl:-scale-x-100" />
            {navBadgeDot ? (
              <span className="pointer-events-none absolute top-1.5 end-1.5">
                {navBadgeDot}
              </span>
            ) : null}
          </Button>
        ) : null}
        {back ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={back.label}
            title={back.label}
            onClick={back.onClick}
          >
            <ArrowLeft className="size-4 rtl:rotate-180" />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex min-h-9 items-center gap-2">
            <h1 className="truncate text-xl leading-[26px] font-semibold tracking-[-0.015em] text-foreground sm:text-2xl sm:leading-8 sm:tracking-[-0.02em]">
              {title}
            </h1>
            {badge}
          </div>
          {subtitle ? (
            <p className="truncate text-xs leading-4 text-muted-foreground">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="ms-auto flex min-h-9 shrink-0 items-center gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
