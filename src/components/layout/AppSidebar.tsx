import { useCallback, useEffect, useRef, type FocusEvent, type ReactNode } from "react";
import { PanelLeftClose, Pin, X, type LucideIcon } from "lucide-react";

import type { ServersState } from "@/api/config";
import { navigate } from "@/app/context";
import { useI18n } from "@/app/i18n";
import type { TopSection } from "@/app/routes";
import { Brand } from "@/components/shared/Brand";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ServerSwitcher } from "./ServerSwitcher";
import { hasOpenModalDialog } from "./SidebarContext";

export interface NavItem {
  id: TopSection;
  page: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  badge?: ReactNode;
}

export type SidebarOpenReason = "click" | "hover";
export type SidebarCloseSource = "nav" | "scrim" | "button" | "hover" | "escape" | "action";

export interface AppSidebarProps {
  items: NavItem[];
  coreVersion?: string | null;
  serversState: ServersState;
  onServersChange: (state: ServersState) => void;
  connected: boolean;
  started: boolean;
  isMobile: boolean;
  pinned: boolean;
  isOverlay: boolean;
  overlayOpen: boolean;
  openReason: SidebarOpenReason | null;
  serverMenuOpen: boolean;
  onServerMenuOpenChange: (open: boolean) => void;
  onPin: () => void;
  onUnpin: () => void;
  onHoverOpen: () => void;
  onClose: (source: SidebarCloseSource) => void;
}

const HOVER_OPEN_DELAY_MS = 120;
const HOVER_CLOSE_GRACE_MS = 250;

export function AppSidebar({
  items,
  coreVersion,
  serversState,
  onServersChange,
  connected,
  started,
  isMobile,
  pinned,
  isOverlay,
  overlayOpen,
  openReason,
  serverMenuOpen,
  onServerMenuOpenChange,
  onPin,
  onUnpin,
  onHoverOpen,
  onClose,
}: AppSidebarProps) {
  const { t, isRtl } = useI18n();
  const asideRef = useRef<HTMLElement | null>(null);
  const pointerInsideSidebarRef = useRef(false);
  const hoverOpenTimerRef = useRef<number | null>(null);
  const closeGraceTimerRef = useRef<number | null>(null);
  const prevOverlayOpenRef = useRef(overlayOpen);

  const clearHoverOpenTimer = useCallback(() => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
  }, []);

  const clearCloseGraceTimer = useCallback(() => {
    if (closeGraceTimerRef.current !== null) {
      window.clearTimeout(closeGraceTimerRef.current);
      closeGraceTimerRef.current = null;
    }
  }, []);

  const scheduleCloseGrace = useCallback(() => {
    clearCloseGraceTimer();
    closeGraceTimerRef.current = window.setTimeout(() => {
      closeGraceTimerRef.current = null;
      pointerInsideSidebarRef.current = false;
      onClose("hover");
    }, HOVER_CLOSE_GRACE_MS);
  }, [clearCloseGraceTimer, onClose]);

  useEffect(() => {
    return () => {
      clearHoverOpenTimer();
      clearCloseGraceTimer();
    };
  }, [clearHoverOpenTimer, clearCloseGraceTimer]);

  useEffect(() => {
    if (!isOverlay || overlayOpen || isMobile) {
      clearHoverOpenTimer();
    }
  }, [isOverlay, overlayOpen, isMobile, clearHoverOpenTimer]);

  useEffect(() => {
    const wasOverlayOpen = prevOverlayOpenRef.current;
    prevOverlayOpenRef.current = overlayOpen;
    if (!isOverlay || !overlayOpen || isMobile || openReason !== "hover") {
      clearCloseGraceTimer();
    }
    if ((wasOverlayOpen && !overlayOpen) || !isOverlay) {
      pointerInsideSidebarRef.current = false;
    }
  }, [isOverlay, overlayOpen, isMobile, openReason, clearCloseGraceTimer]);

  useEffect(() => {
    if (serverMenuOpen) {
      clearCloseGraceTimer();
    }
  }, [serverMenuOpen, clearCloseGraceTimer]);

  // Coordinate hover-peek closing across fast pointer sweeps, outside clicks,
  // and portaled ServerSwitcher dismissals.
  useEffect(() => {
    if (!isOverlay || !overlayOpen || isMobile || openReason !== "hover" || serverMenuOpen) {
      return;
    }
    if (!pointerInsideSidebarRef.current) {
      scheduleCloseGrace();
    }

    const isPointInsideAside = (clientX: number, clientY: number): boolean => {
      const aside = asideRef.current;
      if (!aside) {
        return false;
      }
      const width = aside.offsetWidth;
      const left = isRtl ? window.innerWidth - width : 0;
      const right = isRtl ? window.innerWidth : width;
      return clientX >= left && clientX <= right && clientY >= 0 && clientY <= window.innerHeight;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (isPointInsideAside(event.clientX, event.clientY)) {
        pointerInsideSidebarRef.current = true;
        clearCloseGraceTimer();
      } else {
        pointerInsideSidebarRef.current = false;
        if (closeGraceTimerRef.current === null) {
          scheduleCloseGrace();
        }
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (
        asideRef.current !== null &&
        !asideRef.current.contains(event.target as Node | null)
      ) {
        pointerInsideSidebarRef.current = false;
        clearCloseGraceTimer();
        onClose("hover");
      }
    };

    const onDocumentPointerLeave = () => {
      pointerInsideSidebarRef.current = false;
      if (closeGraceTimerRef.current === null) {
        scheduleCloseGrace();
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.documentElement.addEventListener("pointerleave", onDocumentPointerLeave);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.documentElement.removeEventListener("pointerleave", onDocumentPointerLeave);
    };
  }, [
    isOverlay,
    overlayOpen,
    isMobile,
    openReason,
    serverMenuOpen,
    isRtl,
    scheduleCloseGrace,
    clearCloseGraceTimer,
    onClose,
  ]);

  // Move keyboard focus into the modal sidebar when opened via click/toggle.
  useEffect(() => {
    if (!isOverlay || !overlayOpen || openReason !== "click") {
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      if (!asideRef.current?.contains(document.activeElement)) {
        asideRef.current?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOverlay, overlayOpen, openReason]);

  const handleStripPointerEnter = () => {
    clearHoverOpenTimer();
    if (hasOpenModalDialog()) {
      return;
    }
    pointerInsideSidebarRef.current = true;
    hoverOpenTimerRef.current = window.setTimeout(() => {
      hoverOpenTimerRef.current = null;
      if (!hasOpenModalDialog()) {
        onHoverOpen();
      } else {
        pointerInsideSidebarRef.current = false;
      }
    }, HOVER_OPEN_DELAY_MS);
  };

  const handleStripPointerLeave = () => {
    clearHoverOpenTimer();
    if (!overlayOpen) {
      pointerInsideSidebarRef.current = false;
    }
  };

  const handleAsidePointerEnter = () => {
    if (!isOverlay) {
      return;
    }
    pointerInsideSidebarRef.current = true;
    clearCloseGraceTimer();
  };

  const handleAsidePointerLeave = () => {
    if (!isOverlay) {
      return;
    }
    pointerInsideSidebarRef.current = false;
    if (openReason === "hover" && !serverMenuOpen) {
      scheduleCloseGrace();
    }
  };

  const handleAsideBlur = (event: FocusEvent<HTMLElement>) => {
    if (
      isOverlay &&
      openReason === "hover" &&
      !serverMenuOpen &&
      !event.currentTarget.contains(event.relatedTarget as Node | null) &&
      !pointerInsideSidebarRef.current
    ) {
      scheduleCloseGrace();
    }
  };

  const handleNavClick = (page: string) => {
    navigate(page);
    if (isOverlay) {
      clearHoverOpenTimer();
      clearCloseGraceTimer();
      pointerInsideSidebarRef.current = false;
      onClose("nav");
    }
  };

  const handleServerAction = isOverlay
    ? () => {
        clearHoverOpenTimer();
        clearCloseGraceTimer();
        pointerInsideSidebarRef.current = false;
        onClose("action");
      }
    : undefined;

  const showScrim = isOverlay && overlayOpen && (isMobile || openReason === "click");
  const isModalOverlay = isOverlay && overlayOpen && (isMobile || openReason === "click");

  return (
    <>
      {isOverlay && !isMobile && !overlayOpen ? (
        <div
          aria-hidden="true"
          onPointerEnter={handleStripPointerEnter}
          onPointerLeave={handleStripPointerLeave}
          className="fixed inset-y-0 start-0 z-30 hidden w-2 [@media(hover:hover)_and_(pointer:fine)]:block"
        />
      ) : null}

      {showScrim ? (
        // Paint the scrim dim on ::before so the fixed element stays transparent
        // and does not poison iOS/iPadOS 26 WebKit edge sampling (WebKit bug 300965).
        <div
          aria-hidden="true"
          onClick={() => {
            clearHoverOpenTimer();
            clearCloseGraceTimer();
            pointerInsideSidebarRef.current = false;
            onClose("scrim");
          }}
          className={cn(
            "fixed inset-0 z-40 touch-none before:pointer-events-none before:absolute before:inset-0 before:content-['']",
            isMobile
              ? "before:bg-black/30 dark:before:bg-black/50"
              : "before:bg-black/25 dark:before:bg-black/45",
          )}
        />
      ) : null}

      <aside
        ref={asideRef}
        role={isOverlay && overlayOpen ? "dialog" : undefined}
        aria-modal={isModalOverlay ? true : undefined}
        aria-label={isOverlay && overlayOpen ? t("Navigation") : undefined}
        aria-hidden={isOverlay && !overlayOpen ? true : undefined}
        inert={isOverlay && !overlayOpen}
        tabIndex={isModalOverlay ? -1 : undefined}
        onPointerEnter={handleAsidePointerEnter}
        onPointerLeave={handleAsidePointerLeave}
        onBlur={handleAsideBlur}
        className={
          isOverlay
            ? cn(
                "pt-safe pb-safe pl-safe rtl:pl-0 rtl:pr-safe fixed inset-y-0 start-0 z-40 flex h-(--app-height) flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground outline-none select-none transition-transform duration-200 ease-out",
                isMobile ? "w-[min(272px,82vw)]" : "w-60",
                overlayOpen
                  ? "translate-x-0 pointer-events-auto shadow-lg"
                  : "-translate-x-full rtl:translate-x-full pointer-events-none shadow-none",
              )
            : "pt-safe pb-safe pl-safe rtl:pl-0 rtl:pr-safe flex h-full w-60 shrink-0 flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground select-none"
        }
      >
        <div className="flex shrink-0 items-start justify-between gap-2 ps-5.5 pe-3 pt-4 pb-3">
          <Brand version={coreVersion} showIcon={false} className="min-w-0 flex-1" />
          {!isMobile && pinned ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("Auto-collapse sidebar")}
              title={t("Auto-collapse sidebar")}
              onClick={onUnpin}
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              <PanelLeftClose className="size-4 rtl:-scale-x-100" />
            </Button>
          ) : !isMobile && !pinned ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("Pin sidebar")}
              title={t("Pin sidebar")}
              onClick={() => {
                clearHoverOpenTimer();
                clearCloseGraceTimer();
                pointerInsideSidebarRef.current = false;
                onPin();
              }}
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              <Pin className="size-4" />
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("Close")}
              title={t("Close")}
              onClick={() => {
                clearHoverOpenTimer();
                clearCloseGraceTimer();
                pointerInsideSidebarRef.current = false;
                onClose("button");
              }}
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </Button>
          )}
        </div>

        <nav
          aria-label={t("Navigation")}
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2.5 py-1"
        >
          {items.map((item) => {
            const IconComp = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={item.active ? "page" : undefined}
                onClick={() => handleNavClick(item.page)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-start text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                  item.active
                    ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
                    : "font-normal text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                )}
              >
                <IconComp
                  className={cn("size-4 shrink-0", item.active && "text-primary")}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.badge ? <span className="ms-auto shrink-0">{item.badge}</span> : null}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <ServerSwitcher
            serversState={serversState}
            onServersChange={onServersChange}
            connected={connected}
            started={started}
            open={serverMenuOpen}
            onOpenChange={onServerMenuOpenChange}
            onAction={handleServerAction}
          />
        </div>
      </aside>
    </>
  );
}
