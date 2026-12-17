import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, PanelLeft } from "lucide-react";

import { useI18n } from "@/app/i18n";
import { useSidebar } from "@/components/layout/SidebarContext";
import { Button } from "@/components/ui/button";
import { useViewport } from "@/hooks/useViewport";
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
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  badge,
  back,
  actions,
  className,
}: PageHeaderProps) {
  const { t } = useI18n();
  const { isLandscapePhone } = useViewport();
  const {
    isOverlay,
    overlayOpen,
    dockedHeader,
    headerSlot,
    toggleOverlay,
    triggerRef,
    navBadgeDot,
  } = useSidebar();

  const header = (
    <header
      className={cn(
        "flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 pb-1",
        isLandscapePhone && "pb-0",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        {isOverlay ? (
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
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-2xl leading-8 font-semibold tracking-[-0.02em] text-foreground">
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
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );

  if (dockedHeader) {
    return headerSlot ? createPortal(header, headerSlot) : null;
  }

  return header;
}
