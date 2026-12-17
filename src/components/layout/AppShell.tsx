import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  Layers,
  LayoutDashboard,
  Loader2,
  ScrollText,
  Settings,
  Wrench,
} from "lucide-react";

import type { ServersState } from "@/api/config";
import type { ServerCapabilities } from "@/app/capabilities";
import { useI18n } from "@/app/i18n";
import type { Route } from "@/app/routes";
import { useViewport } from "@/hooks/useViewport";
import { loadStoredString, saveStoredString, watchStoredValues } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { TaildropNavBadge, TaildropNavDot } from "@/views/TaildropView";
import {
  AppSidebar,
  type NavItem,
  type SidebarCloseSource,
  type SidebarOpenReason,
} from "./AppSidebar";
import {
  SidebarProvider,
  hasOpenModalDialog,
  type SidebarContextValue,
} from "./SidebarContext";

const SIDEBAR_PINNED_KEY = "sidebar-pinned";

function loadSidebarPinned(): boolean {
  return loadStoredString(SIDEBAR_PINNED_KEY) !== "false";
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export interface AppShellProps {
  route: Route;
  coreVersion?: string | null;
  serversState: ServersState;
  onServersChange: (state: ServersState) => void;
  connected: boolean;
  started: boolean;
  hasGroups: boolean;
  capabilities: ServerCapabilities;
  reconnecting: boolean;
  children: ReactNode;
}

export function AppShell({
  route,
  coreVersion,
  serversState,
  onServersChange,
  connected,
  started,
  hasGroups,
  capabilities,
  reconnecting,
  children,
}: AppShellProps) {
  const { t } = useI18n();
  const { isLandscapePhone, isPortraitMobile, isMobile } = useViewport();
  const [pinned, setPinnedState] = useState<boolean>(loadSidebarPinned);
  const [openReason, setOpenReason] = useState<SidebarOpenReason | null>(null);
  const [serverMenuOpen, setServerMenuOpen] = useState(false);
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const setPinned = useCallback((next: boolean) => {
    setPinnedState(next);
    saveStoredString(SIDEBAR_PINNED_KEY, String(next));
  }, []);

  useEffect(() => watchStoredValues(() => setPinnedState(loadSidebarPinned())), []);

  const isOverlay = isMobile || !pinned;
  const overlayOpen = isOverlay && openReason !== null;

  useEffect(() => {
    if (!isOverlay) {
      setOpenReason(null);
    }
  }, [isOverlay]);

  useEffect(() => {
    if (isMobile && openReason === "hover") {
      setOpenReason(null);
    }
  }, [isMobile, openReason]);

  useEffect(() => {
    setOpenReason(null);
  }, [route]);

  useEffect(() => {
    if (isOverlay && !overlayOpen) {
      setServerMenuOpen(false);
    }
  }, [isOverlay, overlayOpen]);

  const restoreTriggerFocus = useCallback(() => {
    requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  }, []);

  const toggleOverlay = useCallback(() => {
    if (!isOverlay) {
      return;
    }
    setOpenReason((current) => (current === null ? "click" : null));
  }, [isOverlay]);

  const closeOverlay = useCallback(
    (source: SidebarCloseSource) => {
      const shouldRestoreFocus =
        openReason === "click" && (source === "button" || source === "escape");
      setOpenReason(null);
      if (shouldRestoreFocus) {
        restoreTriggerFocus();
      }
    },
    [openReason, restoreTriggerFocus],
  );

  const handlePin = useCallback(() => {
    setPinned(true);
    setOpenReason(null);
    setServerMenuOpen(false);
  }, [setPinned]);

  const handleUnpin = useCallback(() => {
    setPinned(false);
    setOpenReason(null);
    setServerMenuOpen(false);
  }, [setPinned]);

  const handleHoverOpen = useCallback(() => {
    if (!isOverlay || isMobile) {
      return;
    }
    setOpenReason((current) => current ?? "hover");
  }, [isOverlay, isMobile]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "b"
      ) {
        return;
      }
      if (isEditableTarget(event.target) || hasOpenModalDialog()) {
        return;
      }
      event.preventDefault();
      if (isMobile) {
        if (openReason === "click") {
          closeOverlay("escape");
        } else {
          setOpenReason("click");
        }
      } else {
        setPinned(!pinned);
        setOpenReason(null);
        setServerMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobile, openReason, pinned, closeOverlay, setPinned]);

  useEffect(() => {
    if (!overlayOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        serverMenuOpen ||
        hasOpenModalDialog()
      ) {
        return;
      }
      event.preventDefault();
      closeOverlay("escape");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlayOpen, serverMenuOpen, closeOverlay]);

  const items: NavItem[] = [
    {
      id: "overview",
      page: "overview",
      label: t("Overview"),
      icon: LayoutDashboard,
      active: route.page === "overview",
    },
  ];
  if (hasGroups) {
    items.push({
      id: "groups",
      page: "groups",
      label: t("Groups"),
      icon: Layers,
      active: route.page === "groups",
    });
  }
  if (started) {
    items.push({
      id: "connections",
      page: "connections",
      label: t("Connections"),
      icon: ArrowLeftRight,
      active: route.page === "connections",
    });
  }
  items.push(
    {
      id: "logs",
      page: "logs",
      label: t("Logs"),
      icon: ScrollText,
      active: route.page === "logs",
    },
    {
      id: "tools",
      page: "tools",
      label: t("Tools"),
      icon: Wrench,
      active: route.page.startsWith("tools"),
      badge: started && capabilities.supports("taildrop") ? <TaildropNavBadge /> : undefined,
    },
    {
      id: "settings",
      page: "settings",
      label: t("Settings"),
      icon: Settings,
      active: route.page.startsWith("settings"),
    },
  );

  const isFullHeightView =
    route.page === "connections" ||
    route.page === "logs" ||
    route.page === "tools/tailscale/ssh";
  const isFullWidthView = isFullHeightView || route.page === "groups";
  const dockedHeader = isOverlay && !isFullHeightView;

  const hasTaildrop = started && capabilities.supports("taildrop");
  const navBadgeDot = useMemo(
    () => (hasTaildrop ? <TaildropNavDot /> : undefined),
    [hasTaildrop],
  );
  const sidebarContextValue = useMemo<SidebarContextValue>(
    () => ({
      isOverlay,
      overlayOpen,
      dockedHeader,
      headerSlot,
      toggleOverlay,
      triggerRef,
      navBadgeDot,
    }),
    [isOverlay, overlayOpen, dockedHeader, headerSlot, toggleOverlay, navBadgeDot],
  );

  const pagePxClass = isLandscapePhone
    ? "[--page-px:0.75rem]"
    : isPortraitMobile
      ? "[--page-px:1rem]"
      : "[--page-px:1.5rem]";

  return (
    <SidebarProvider value={sidebarContextValue}>
      <div className={cn("flex h-(--app-height) w-full overflow-hidden bg-background text-foreground", pagePxClass)}>
        <AppSidebar
          items={items}
          coreVersion={coreVersion}
          serversState={serversState}
          onServersChange={onServersChange}
          connected={connected}
          started={started}
          isMobile={isMobile}
          pinned={pinned}
          isOverlay={isOverlay}
          overlayOpen={overlayOpen}
          openReason={openReason}
          serverMenuOpen={serverMenuOpen}
          onServerMenuOpenChange={setServerMenuOpen}
          onPin={handlePin}
          onUnpin={handleUnpin}
          onHoverOpen={handleHoverOpen}
          onClose={closeOverlay}
        />

        <div
          inert={overlayOpen && (isMobile || openReason === "click")}
          className={cn(
            "pt-safe flex min-w-0 flex-1 flex-col overflow-hidden",
            isOverlay ? "pl-safe pr-safe" : "pr-safe rtl:pl-safe rtl:pr-0",
          )}
        >
          {isFullHeightView ? (
            <main
              className={cn(
                "flex min-h-0 flex-1 flex-col overflow-hidden px-(--page-px) pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]",
                isLandscapePhone ? "pt-2" : isPortraitMobile ? "pt-3" : "pt-5",
              )}
            >
              {children}
            </main>
          ) : (
            <>
              {dockedHeader ? (
                <div className="shrink-0 bg-background">
                  <div
                    ref={setHeaderSlot}
                    className={cn(
                      "w-full px-(--page-px)",
                      !isFullWidthView && "mx-auto max-w-4xl",
                      isLandscapePhone ? "pt-2 pb-1" : isPortraitMobile ? "pt-3 pb-2" : "pt-5 pb-2",
                    )}
                  />
                </div>
              ) : null}
              <main className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain">
                <div
                  className={cn(
                    "w-full px-(--page-px) pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]",
                    !isFullWidthView && "mx-auto max-w-4xl",
                    dockedHeader
                      ? "pt-1"
                      : isLandscapePhone
                        ? "pt-2"
                        : isFullWidthView
                          ? "pt-5"
                          : "pt-6",
                  )}
                >
                  {children}
                </div>
              </main>
            </>
          )}
        </div>

        {reconnecting ? (
          <div
            role="status"
            className="fixed right-[calc(1rem+env(safe-area-inset-right,0px))] bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-30 inline-flex items-center gap-2 rounded-full border border-border bg-popover/95 px-3.5 py-2 text-xs font-normal text-foreground shadow-md backdrop-blur-sm rtl:right-auto rtl:left-[calc(1rem+env(safe-area-inset-left,0px))]"
          >
            <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
            <span>{t("Reconnecting...")}</span>
          </div>
        ) : null}
      </div>
    </SidebarProvider>
  );
}
