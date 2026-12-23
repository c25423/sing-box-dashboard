import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Check, ChevronDown, ChevronUp, Loader2 } from "lucide-react";

import { useI18n } from "@/app/i18n";
import { useSidebar } from "@/components/layout/SidebarContext";
import {
  isStationaryOpenMouseMove,
  shouldShowHighlightOnOpen,
  type PointerPosition,
  type SelectOpenIntent,
} from "@/components/ui/selectModel";
import type { Group, GroupItem } from "@/gen/daemon/started_service_pb";
import { useViewport } from "@/hooks/useViewport";
import { cn } from "@/lib/utils";
import { itemDelayDisplay } from "./groupUrlTest";
import { OutboundLatencyButton } from "./OutboundLatencyButton";
import {
  computePopupLayout,
  computeScrollTopToRevealWithArrows,
  findTypeaheadIndex,
  isNavigationKey,
  LIST_PADDING_Y,
  POPUP_BORDER_WIDTH,
  READONLY_DOWN_ARROW_HEIGHT,
  READONLY_FOOTER_HEIGHT,
  ROW_HEIGHT_DESKTOP,
  ROW_HEIGHT_MOBILE,
  SCROLL_ARROW_HEIGHT,
  SCROLL_EDGE_TOLERANCE_PX,
  stepHighlightIndex,
  VIRTUALIZE_THRESHOLD,
  type PopupLayout,
  type SafeAreaInsets,
} from "./outboundSelectModel";

const useIsomorphicLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

const AUTO_SCROLL_SPEED_PX_PER_SEC = 360;
const TYPEAHEAD_RESET_MS = 500;

function readSafeAreaInsets(): SafeAreaInsets {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const style = getComputedStyle(document.documentElement);
  const parse = (name: string): number => {
    const parsed = Number.parseFloat(style.getPropertyValue(name));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  return {
    top: parse("--safe-area-inset-top"),
    right: parse("--safe-area-inset-right"),
    bottom: parse("--safe-area-inset-bottom"),
    left: parse("--safe-area-inset-left"),
  };
}

function readViewportMetrics() {
  if (typeof window === "undefined") {
    return { left: 0, top: 0, width: 1280, height: 800 };
  }
  const vv = window.visualViewport;
  if (vv !== null && vv !== undefined) {
    return {
      left: vv.offsetLeft,
      top: vv.offsetTop,
      width: vv.width,
      height: vv.height,
    };
  }
  return {
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

interface OpenSession {
  readonly layout: PopupLayout;
  readonly openIntent: SelectOpenIntent;
  readonly openPointerPos: PointerPosition | null;
}

export interface OutboundSelectProps {
  group: Group;
  selectedTag: string;
  isSelectionPending: boolean;
  isOpen: boolean;
  testingGroup: boolean;
  urlTestDisabled: boolean;
  testingTags: ReadonlySet<string>;
  failedTags: ReadonlySet<string>;
  onOpenChange: (open: boolean) => void;
  onTestTag: (tag: string) => void;
  onSelectItem: (item: GroupItem) => void;
}

export function OutboundSelect({
  group,
  selectedTag,
  isSelectionPending,
  isOpen,
  testingGroup,
  urlTestDisabled,
  testingTags,
  failedTags,
  onOpenChange,
  onTestTag,
  onSelectItem,
}: OutboundSelectProps) {
  const { isMobile } = useViewport();
  const gridId = useId();
  const rowHeight = isMobile ? ROW_HEIGHT_MOBILE : ROW_HEIGHT_DESKTOP;
  const footerHeight = group.selectable ? 0 : READONLY_FOOTER_HEIGHT;
  const bottomArrowHeight = group.selectable ? SCROLL_ARROW_HEIGHT : READONLY_DOWN_ARROW_HEIGHT;

  const triggerShellRef = useRef<HTMLDivElement>(null);
  const triggerButtonRef = useRef<HTMLButtonElement>(null);
  const pendingOpenIntentRef = useRef<SelectOpenIntent | null>(null);
  const pendingOpenPointerPosRef = useRef<PointerPosition | null>(null);

  const [openSession, setOpenSession] = useState<OpenSession | null>(null);

  const selectedIndex = useMemo(
    () => group.items.findIndex((item) => item.tag === selectedTag),
    [group.items, selectedTag],
  );
  const selectedItem = selectedIndex >= 0 ? group.items[selectedIndex] : undefined;

  const computeCurrentLayout = useCallback((): PopupLayout | null => {
    const shell = triggerShellRef.current;
    if (shell === null) {
      return null;
    }
    const rect = shell.getBoundingClientRect();
    const viewport = readViewportMetrics();
    const safeArea = readSafeAreaInsets();
    return computePopupLayout({
      triggerRect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      },
      viewportLeft: viewport.left,
      viewportTop: viewport.top,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      safeArea,
      itemCount: group.items.length,
      selectedIndex,
      rowHeight,
      footerHeight,
      bottomArrowHeight,
    });
  }, [bottomArrowHeight, footerHeight, group.items.length, rowHeight, selectedIndex]);

  useIsomorphicLayoutEffect(() => {
    if (!isOpen) {
      setOpenSession((prev) => (prev === null ? prev : null));
      return;
    }
    if (openSession === null) {
      const layout = computeCurrentLayout();
      if (layout !== null) {
        setOpenSession({
          layout,
          openIntent: "keyboard",
          openPointerPos: null,
        });
      }
    }
  }, [computeCurrentLayout, isOpen, openSession]);

  const openWithIntent = useCallback(
    (intent: SelectOpenIntent, pointerPos: PointerPosition | null) => {
      if (group.items.length === 0) {
        return;
      }
      const layout = computeCurrentLayout();
      if (layout === null) {
        return;
      }
      setOpenSession({
        layout,
        openIntent: intent,
        openPointerPos: pointerPos,
      });
      onOpenChange(true);
    },
    [computeCurrentLayout, group.items.length, onOpenChange],
  );

  const handleClose = useCallback(
    (restoreFocus: boolean) => {
      setOpenSession(null);
      onOpenChange(false);
      if (restoreFocus) {
        triggerButtonRef.current?.focus({ preventScroll: true });
      }
    },
    [onOpenChange],
  );

  const handleTriggerPointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    pendingOpenIntentRef.current = "pointer";
    pendingOpenPointerPosRef.current = { x: event.clientX, y: event.clientY };
  }, []);

  const handleTriggerClick = useCallback(() => {
    if (isOpen) {
      handleClose(false);
      return;
    }
    const intent = pendingOpenIntentRef.current ?? "keyboard";
    const pointerPos = intent === "pointer" ? pendingOpenPointerPosRef.current : null;
    pendingOpenIntentRef.current = null;
    pendingOpenPointerPosRef.current = null;
    openWithIntent(intent, pointerPos);
  }, [handleClose, isOpen, openWithIntent]);

  const handleTriggerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      if (isOpen) {
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        pendingOpenIntentRef.current = "keyboard";
        pendingOpenPointerPosRef.current = null;
        return;
      }
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Home" ||
        event.key === "End"
      ) {
        event.preventDefault();
        pendingOpenIntentRef.current = null;
        pendingOpenPointerPosRef.current = null;
        openWithIntent("keyboard", null);
      }
    },
    [isOpen, openWithIntent],
  );

  if (group.items.length === 0) {
    return (
      <div
        data-slot="outbound-select"
        className={cn(
          "relative flex w-full min-w-0 items-center gap-2 rounded-full border border-transparent bg-input/50 px-3.5 text-sm leading-5 font-normal text-muted-foreground opacity-60 select-none dark:bg-input/80",
          isMobile ? "h-10" : "h-9",
        )}
      >
        <span className="min-w-0 truncate">—</span>
      </div>
    );
  }

  const selectedDelayInfo = selectedItem !== undefined ? itemDelayDisplay(selectedItem) : null;
  const selectedTesting = selectedItem !== undefined && testingTags.has(selectedItem.tag);
  const selectedFailed =
    selectedItem !== undefined &&
    !selectedTesting &&
    selectedDelayInfo === null &&
    failedTags.has(selectedItem.tag);
  const selectedTitle = selectedTag !== "" ? selectedTag : undefined;
  const triggerAriaLabel =
    selectedTag !== "" ? `${group.tag}: ${selectedTag}` : group.tag;

  return (
    <>
      <div
        ref={triggerShellRef}
        data-slot="outbound-select"
        data-open={isOpen ? "" : undefined}
        className={cn(
          "relative flex w-full min-w-0 items-center gap-2 rounded-full border border-transparent bg-input/50 px-3.5 text-sm leading-5 font-normal text-foreground transition-[color,background-color,box-shadow,border-color] select-none hover:bg-input/80 has-[[data-slot=outbound-delay-wrap]:hover]:bg-input/50 dark:bg-input/80 dark:hover:bg-input dark:has-[[data-slot=outbound-delay-wrap]:hover]:bg-input/80",
          isMobile ? "h-10" : "h-9",
          "not-data-open:has-[>[data-slot=outbound-select-trigger]:focus-visible]:border-ring not-data-open:has-[>[data-slot=outbound-select-trigger]:focus-visible]:ring-[3px] not-data-open:has-[>[data-slot=outbound-select-trigger]:focus-visible]:ring-ring/30",
        )}
      >
        <button
          ref={triggerButtonRef}
          type="button"
          data-slot="outbound-select-trigger"
          role="combobox"
          aria-haspopup="grid"
          aria-expanded={isOpen}
          aria-readonly={!group.selectable || undefined}
          aria-controls={isOpen ? gridId : undefined}
          aria-label={triggerAriaLabel}
          title={selectedTitle}
          onPointerDown={handleTriggerPointerDown}
          onClick={handleTriggerClick}
          onKeyDown={handleTriggerKeyDown}
          onBlur={() => {
            pendingOpenIntentRef.current = null;
            pendingOpenPointerPosRef.current = null;
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-center text-start outline-none after:absolute after:inset-0 after:rounded-full after:content-['']"
        >
          <span className="min-w-0 truncate" dir="auto">
            {selectedTag || "—"}
          </span>
        </button>

        {selectedItem !== undefined && (
          <OutboundLatencyButton
            tag={selectedItem.tag}
            delayInfo={selectedDelayInfo}
            testing={selectedTesting}
            groupTesting={testingGroup}
            failed={selectedFailed}
            urlTestDisabled={urlTestDisabled}
            isMobile={isMobile}
            onTest={() => onTestTag(selectedItem.tag)}
          />
        )}

        <span
          aria-hidden="true"
          className="pointer-events-none flex size-4 shrink-0 items-center justify-center"
        >
          {isSelectionPending ? (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
          ) : (
            <ChevronDown className="size-4 text-muted-foreground" />
          )}
        </span>
      </div>

      {isOpen && openSession !== null && typeof document !== "undefined"
        ? createPortal(
            <OutboundSelectPopup
              gridId={gridId}
              group={group}
              selectedIndex={selectedIndex}
              rowHeight={rowHeight}
              isMobile={isMobile}
              layout={openSession.layout}
              openIntent={openSession.openIntent}
              openPointerPos={openSession.openPointerPos}
              testingGroup={testingGroup}
              urlTestDisabled={urlTestDisabled}
              testingTags={testingTags}
              failedTags={failedTags}
              triggerShellRef={triggerShellRef}
              triggerButtonRef={triggerButtonRef}
              onClose={handleClose}
              onTestTag={onTestTag}
              onSelectItem={onSelectItem}
            />,
            document.body,
          )
        : null}
    </>
  );
}

interface OutboundSelectPopupProps {
  gridId: string;
  group: Group;
  selectedIndex: number;
  rowHeight: number;
  isMobile: boolean;
  layout: PopupLayout;
  openIntent: SelectOpenIntent;
  openPointerPos: PointerPosition | null;
  testingGroup: boolean;
  urlTestDisabled: boolean;
  testingTags: ReadonlySet<string>;
  failedTags: ReadonlySet<string>;
  triggerShellRef: RefObject<HTMLDivElement | null>;
  triggerButtonRef: RefObject<HTMLButtonElement | null>;
  onClose: (restoreFocus: boolean) => void;
  onTestTag: (tag: string) => void;
  onSelectItem: (item: GroupItem) => void;
}

function OutboundSelectPopup({
  gridId,
  group,
  selectedIndex,
  rowHeight,
  isMobile,
  layout,
  openIntent,
  openPointerPos,
  testingGroup,
  urlTestDisabled,
  testingTags,
  failedTags,
  triggerShellRef,
  triggerButtonRef,
  onClose,
  onTestTag,
  onSelectItem,
}: OutboundSelectPopupProps) {
  const { t, isRtl } = useI18n();
  const { isOverlay, overlayOpen } = useSidebar();
  const initialSidebarRef = useRef({ isOverlay, overlayOpen });
  const popupRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollToOffsetRef = useRef<((offset: number) => void) | null>(null);
  const currentScrollTopRef = useRef(layout.scrollTop);
  const didInitialScrollRef = useRef(false);
  const openPointerPosRef = useRef<PointerPosition | null>(openPointerPos);
  const autoScrollRafRef = useRef<number | null>(null);
  const typeaheadBufferRef = useRef("");
  const typeaheadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialHighlight = selectedIndex >= 0 && selectedIndex < group.items.length ? selectedIndex : 0;
  const [highlightedIndex, setHighlightedIndex] = useState(initialHighlight);
  const [highlightVisible, setHighlightVisible] = useState(() =>
    shouldShowHighlightOnOpen({ openIntent }),
  );
  const [focusZone, setFocusZone] = useState<"row" | "delay">("row");
  const [canScrollUp, setCanScrollUp] = useState(layout.canScrollUp);
  const [canScrollDown, setCanScrollDown] = useState(layout.canScrollDown);

  const footerHeight = group.selectable ? 0 : READONLY_FOOTER_HEIGHT;
  const bottomArrowHeight = group.selectable ? SCROLL_ARROW_HEIGHT : READONLY_DOWN_ARROW_HEIGHT;

  const currentNaturalPopupHeight =
    2 * POPUP_BORDER_WIDTH + 2 * LIST_PADDING_Y + group.items.length * rowHeight + footerHeight;
  const effectivePopupHeight = Math.min(layout.height, currentNaturalPopupHeight);
  const effectiveListClientHeight = Math.max(
    0,
    effectivePopupHeight - 2 * POPUP_BORDER_WIDTH - footerHeight,
  );
  const effectiveListContentHeight = 2 * LIST_PADDING_Y + group.items.length * rowHeight;
  const useVirtual = group.items.length > VIRTUALIZE_THRESHOLD;

  const clampedHighlightedIndex =
    group.items.length === 0 ? -1 : Math.min(highlightedIndex, group.items.length - 1);

  const syncScrollIndicators = useCallback(() => {
    const el = listRef.current;
    if (el === null) {
      return;
    }
    currentScrollTopRef.current = el.scrollTop;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const nextUp = el.scrollTop > SCROLL_EDGE_TOLERANCE_PX;
    const nextDown = el.scrollTop < maxScroll - SCROLL_EDGE_TOLERANCE_PX;
    setCanScrollUp((prev) => (prev === nextUp ? prev : nextUp));
    setCanScrollDown((prev) => (prev === nextDown ? prev : nextDown));
  }, []);

  const verifyFocusContained = useCallback(() => {
    if (
      focusZone === "delay" &&
      popupRef.current !== null &&
      !popupRef.current.contains(document.activeElement)
    ) {
      setFocusZone("row");
      listRef.current?.focus({ preventScroll: true });
    }
  }, [focusZone]);

  const handleListScroll = useCallback(() => {
    syncScrollIndicators();
    verifyFocusContained();
  }, [syncScrollIndicators, verifyFocusContained]);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const startAutoScroll = useCallback(
    (direction: -1 | 1) => {
      stopAutoScroll();
      let lastTime = performance.now();
      const step = (now: number) => {
        const el = listRef.current;
        if (el === null) {
          autoScrollRafRef.current = null;
          return;
        }
        const dt = Math.min(64, Math.max(0, now - lastTime)) / 1000;
        lastTime = now;
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        const nextTop = Math.min(
          maxScroll,
          Math.max(0, el.scrollTop + direction * AUTO_SCROLL_SPEED_PX_PER_SEC * dt),
        );
        el.scrollTop = nextTop;
        syncScrollIndicators();
        const reachedEnd =
          direction < 0
            ? nextTop <= SCROLL_EDGE_TOLERANCE_PX
            : nextTop >= maxScroll - SCROLL_EDGE_TOLERANCE_PX;
        if (reachedEnd) {
          el.scrollTop = direction < 0 ? 0 : maxScroll;
          syncScrollIndicators();
          autoScrollRafRef.current = null;
          return;
        }
        autoScrollRafRef.current = requestAnimationFrame(step);
      };
      autoScrollRafRef.current = requestAnimationFrame(step);
    },
    [stopAutoScroll, syncScrollIndicators],
  );

  // Apply initial scroll position and focus synchronously before first paint,
  // and preserve scrollTop/focus if items.length crosses VIRTUALIZE_THRESHOLD while open.
  useIsomorphicLayoutEffect(() => {
    const el = listRef.current;
    if (el !== null) {
      const targetScrollTop = didInitialScrollRef.current
        ? currentScrollTopRef.current
        : layout.scrollTop;
      didInitialScrollRef.current = true;
      currentScrollTopRef.current = targetScrollTop;
      el.scrollTop = targetScrollTop;
      scrollToOffsetRef.current?.(targetScrollTop);
      el.focus({ preventScroll: true });
      syncScrollIndicators();
    }
  }, [layout.scrollTop, syncScrollIndicators, useVirtual]);

  // Re-sync scroll indicators if the list shrinks/grows dynamically while open.
  useIsomorphicLayoutEffect(() => {
    syncScrollIndicators();
  }, [effectiveListClientHeight, effectivePopupHeight, group.items.length, syncScrollIndicators]);

  // Cleanup auto-scroll rAF and typeahead timer on unmount.
  useEffect(() => {
    return () => {
      stopAutoScroll();
      if (typeaheadTimerRef.current !== null) {
        clearTimeout(typeaheadTimerRef.current);
      }
    };
  }, [stopAutoScroll]);

  // Close when anything outside the popup (e.g. <main>) scrolls.
  useEffect(() => {
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (
        popupRef.current !== null &&
        target instanceof Node &&
        popupRef.current.contains(target)
      ) {
        return;
      }
      onClose(false);
    };
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  // Close on meaningful viewport resize or visualViewport pan (> 1px delta).
  useEffect(() => {
    const initial = readViewportMetrics();
    const handleViewportChange = () => {
      const next = readViewportMetrics();
      if (
        Math.abs(next.width - initial.width) > 1 ||
        Math.abs(next.height - initial.height) > 1 ||
        Math.abs(next.left - initial.left) > 1 ||
        Math.abs(next.top - initial.top) > 1
      ) {
        onClose(false);
      }
    };
    window.addEventListener("resize", handleViewportChange);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", handleViewportChange);
    vv?.addEventListener("scroll", handleViewportChange);
    return () => {
      window.removeEventListener("resize", handleViewportChange);
      vv?.removeEventListener("resize", handleViewportChange);
      vv?.removeEventListener("scroll", handleViewportChange);
    };
  }, [onClose]);

  // Close when sidebar layout toggles (Cmd+B / Ctrl+B) or overlay opens underneath.
  useEffect(() => {
    if (
      overlayOpen ||
      isOverlay !== initialSidebarRef.current.isOverlay ||
      overlayOpen !== initialSidebarRef.current.overlayOpen
    ) {
      onClose(false);
    }
  }, [isOverlay, onClose, overlayOpen]);

  // Close if the trigger's own dimensions shift by > 1px while open.
  useEffect(() => {
    const shell = triggerShellRef.current;
    if (shell === null || typeof ResizeObserver !== "function") {
      return;
    }
    const initialRect = shell.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const nextRect = shell.getBoundingClientRect();
      if (
        Math.abs(nextRect.width - initialRect.width) > 1 ||
        Math.abs(nextRect.height - initialRect.height) > 1
      ) {
        onClose(false);
      }
    });
    observer.observe(shell);
    return () => {
      observer.disconnect();
    };
  }, [onClose, triggerShellRef]);

  // Defensive focus recovery if a focused delay button disables and blurs to body.
  useEffect(() => {
    if (
      popupRef.current !== null &&
      !popupRef.current.contains(document.activeElement)
    ) {
      listRef.current?.focus({ preventScroll: true });
    }
  }, [testingTags, urlTestDisabled]);

  // Keep roving focus on the highlighted row's delay button when focusZone === "delay",
  // retrying once via rAF in virtualized mode if the revealed row mounts on the next frame.
  useIsomorphicLayoutEffect(() => {
    if (focusZone !== "delay") {
      return;
    }
    const listEl = listRef.current;
    if (listEl === null || clampedHighlightedIndex < 0) {
      setFocusZone("row");
      return;
    }

    const tryFocusDelayButton = (): "focused" | "disabled" | "missing" => {
      const delayBtn = listEl.querySelector<HTMLButtonElement>(
        `[data-row-index="${clampedHighlightedIndex}"] [data-slot="outbound-delay-btn"]`,
      );
      if (delayBtn === null) {
        return "missing";
      }
      if (delayBtn.disabled) {
        return "disabled";
      }
      if (document.activeElement !== delayBtn) {
        delayBtn.focus({ preventScroll: true });
      }
      return "focused";
    };

    const status = tryFocusDelayButton();
    if (status === "focused") {
      return;
    }
    if (status === "disabled" || !useVirtual) {
      setFocusZone("row");
      listEl.focus({ preventScroll: true });
      return;
    }

    const rafId = requestAnimationFrame(() => {
      if (tryFocusDelayButton() !== "focused") {
        setFocusZone("row");
        listRef.current?.focus({ preventScroll: true });
      }
    });
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [clampedHighlightedIndex, focusZone, testingTags, urlTestDisabled, useVirtual]);

  const revealRowIndex = useCallback(
    (index: number) => {
      const el = listRef.current;
      if (el === null || index < 0) {
        return;
      }
      const nextTop = computeScrollTopToRevealWithArrows({
        currentScrollTop: el.scrollTop,
        listClientHeight: el.clientHeight || effectiveListClientHeight,
        listContentHeight: effectiveListContentHeight,
        itemIndex: index,
        rowHeight,
        bottomArrowHeight,
      });
      if (Math.abs(nextTop - el.scrollTop) > 0.5) {
        el.scrollTop = nextTop;
        scrollToOffsetRef.current?.(nextTop);
        syncScrollIndicators();
      }
    },
    [
      bottomArrowHeight,
      effectiveListClientHeight,
      effectiveListContentHeight,
      rowHeight,
      syncScrollIndicators,
    ],
  );

  const handleRowPointerMove = useCallback(
    (index: number, event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "touch") {
        return;
      }
      if (
        isStationaryOpenMouseMove(
          { x: event.clientX, y: event.clientY },
          openPointerPosRef.current,
        )
      ) {
        return;
      }
      openPointerPosRef.current = null;
      if (focusZone === "delay") {
        setFocusZone("row");
        listRef.current?.focus({ preventScroll: true });
      }
      if (!group.selectable) {
        if (highlightVisible) {
          setHighlightVisible(false);
        }
        return;
      }
      if ((event.target as Element | null)?.closest('[data-slot="outbound-delay-wrap"]') !== null) {
        setHighlightVisible(false);
        return;
      }
      setHighlightedIndex(index);
      setHighlightVisible(true);
    },
    [focusZone, group.selectable, highlightVisible],
  );

  const handleListPointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      openPointerPosRef.current = null;
      if (event.pointerType === "touch") {
        return;
      }
      if (focusZone === "row") {
        setHighlightVisible(false);
      }
    },
    [focusZone],
  );

  const handleRowClick = useCallback(
    (item: GroupItem, index: number, event: ReactMouseEvent<HTMLDivElement>) => {
      if ((event.target as Element | null)?.closest('[data-slot="outbound-delay-wrap"]') !== null) {
        return;
      }
      if (group.selectable) {
        onSelectItem(item);
        onClose(false);
      } else if (index === selectedIndex) {
        onClose(false);
      }
    },
    [group.selectable, onClose, onSelectItem, selectedIndex],
  );

  const handlePopupKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
        return;
      }

      if (event.key === "Tab") {
        triggerButtonRef.current?.focus({ preventScroll: true });
        onClose(false);
        return;
      }

      if (event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }

      const total = group.items.length;
      if (total === 0) {
        return;
      }

      const forwardKey = isRtl ? "ArrowLeft" : "ArrowRight";
      const backwardKey = isRtl ? "ArrowRight" : "ArrowLeft";

      if (event.key === forwardKey) {
        event.preventDefault();
        if (clampedHighlightedIndex < 0) {
          return;
        }
        setHighlightVisible(true);
        revealRowIndex(clampedHighlightedIndex);
        const item = group.items[clampedHighlightedIndex];
        const canFocusDelay =
          item !== undefined && !urlTestDisabled && !testingTags.has(item.tag);
        if (canFocusDelay) {
          setFocusZone("delay");
        }
        return;
      }

      if (event.key === backwardKey) {
        event.preventDefault();
        if (focusZone === "delay") {
          setFocusZone("row");
          setHighlightVisible(true);
          listRef.current?.focus({ preventScroll: true });
        }
        return;
      }

      if (isNavigationKey(event.key)) {
        event.preventDefault();
        let nextIndex = clampedHighlightedIndex;
        if (event.key === "ArrowDown") {
          nextIndex = stepHighlightIndex(clampedHighlightedIndex, 1, total);
        } else if (event.key === "ArrowUp") {
          nextIndex = stepHighlightIndex(clampedHighlightedIndex, -1, total);
        } else if (event.key === "Home") {
          nextIndex = 0;
        } else if (event.key === "End") {
          nextIndex = total - 1;
        } else if (event.key === "PageDown") {
          const pageStep = Math.max(1, Math.floor(effectiveListClientHeight / rowHeight) - 1);
          nextIndex = Math.min(total - 1, Math.max(0, clampedHighlightedIndex) + pageStep);
        } else if (event.key === "PageUp") {
          const pageStep = Math.max(1, Math.floor(effectiveListClientHeight / rowHeight) - 1);
          nextIndex = Math.max(0, Math.max(0, clampedHighlightedIndex) - pageStep);
        }
        if (focusZone === "delay") {
          setFocusZone("row");
          listRef.current?.focus({ preventScroll: true });
        }
        setHighlightedIndex(nextIndex);
        setHighlightVisible(true);
        revealRowIndex(nextIndex);
        return;
      }

      if (event.key === "Enter" || event.key === " ") {
        const target = event.target as Element | null;
        if (
          focusZone === "delay" ||
          target?.closest('[data-slot="outbound-delay-wrap"]') !== null
        ) {
          // Let the focused OutboundLatencyButton handle Enter / Space natively.
          return;
        }
        event.preventDefault();
        if (!highlightVisible) {
          onClose(true);
          return;
        }
        if (group.selectable) {
          const item =
            clampedHighlightedIndex >= 0 ? group.items[clampedHighlightedIndex] : undefined;
          if (item !== undefined) {
            onSelectItem(item);
          }
          onClose(true);
        } else if (clampedHighlightedIndex === selectedIndex) {
          onClose(true);
        }
        return;
      }

      if (event.key.length === 1 && event.key !== " ") {
        event.preventDefault();
        if (typeaheadTimerRef.current !== null) {
          clearTimeout(typeaheadTimerRef.current);
        }
        typeaheadTimerRef.current = setTimeout(() => {
          typeaheadBufferRef.current = "";
          typeaheadTimerRef.current = null;
        }, TYPEAHEAD_RESET_MS);

        const nextBuffer = typeaheadBufferRef.current + event.key;
        typeaheadBufferRef.current = nextBuffer;

        const searchStart =
          nextBuffer.length > 1
            ? (clampedHighlightedIndex - 1 + total) % total
            : clampedHighlightedIndex;
        let matchIndex = findTypeaheadIndex(group.items, nextBuffer, searchStart);

        if (matchIndex < 0 && nextBuffer.length > 1) {
          typeaheadBufferRef.current = event.key;
          matchIndex = findTypeaheadIndex(group.items, event.key, clampedHighlightedIndex);
        }

        if (matchIndex >= 0) {
          if (focusZone === "delay") {
            setFocusZone("row");
            listRef.current?.focus({ preventScroll: true });
          }
          setHighlightedIndex(matchIndex);
          setHighlightVisible(true);
          revealRowIndex(matchIndex);
        }
      }
    },
    [
      clampedHighlightedIndex,
      effectiveListClientHeight,
      focusZone,
      group.items,
      group.selectable,
      highlightVisible,
      isRtl,
      onClose,
      onSelectItem,
      revealRowIndex,
      rowHeight,
      selectedIndex,
      testingTags,
      triggerButtonRef,
      urlTestDisabled,
    ],
  );

  const handlePageScroll = useCallback(
    (direction: -1 | 1) => {
      const el = listRef.current;
      if (el === null) {
        return;
      }
      const step = Math.max(rowHeight, el.clientHeight - SCROLL_ARROW_HEIGHT - bottomArrowHeight);
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const nextTop = Math.min(maxScroll, Math.max(0, el.scrollTop + direction * step));
      el.scrollTop = nextTop;
      scrollToOffsetRef.current?.(nextTop);
      syncScrollIndicators();
    },
    [bottomArrowHeight, rowHeight, syncScrollIndicators],
  );

  const renderOptionRow = useCallback(
    (item: GroupItem, index: number) => {
      const isSelected = index === selectedIndex;
      const isHighlighted = index === clampedHighlightedIndex;
      const delayInfo = itemDelayDisplay(item);
      const testing = testingTags.has(item.tag);
      const failed = !testing && delayInfo === null && failedTags.has(item.tag);

      return (
        <div
          id={`${gridId}-row-${index}`}
          role="row"
          aria-rowindex={index + 1}
          aria-selected={isSelected}
          data-row-index={index}
          data-selected={isSelected ? "" : undefined}
          data-highlighted={isHighlighted ? "" : undefined}
          onPointerMove={(event) => handleRowPointerMove(index, event)}
          onClick={(event) => handleRowClick(item, index, event)}
          className={cn(
            "flex w-full items-center gap-2 rounded-2xl px-2.5 text-sm leading-5 font-normal select-none",
            isMobile ? "h-10" : "h-9",
            group.selectable || isSelected ? "cursor-pointer" : "cursor-default",
            "group-data-[highlight-visible]/outbound-popup:data-highlighted:not-has-[[data-slot=outbound-delay-wrap]:hover]:bg-popover-accent",
          )}
        >
          <span role="gridcell" className="flex min-w-0 flex-1 items-center" title={item.tag}>
            <span
              className={cn(
                "min-w-0 truncate",
                failed && !isSelected && "text-popover-foreground/50",
              )}
              dir="auto"
            >
              {item.tag}
            </span>
          </span>

          <span role="gridcell" className="flex shrink-0 items-center">
            <OutboundLatencyButton
              tag={item.tag}
              delayInfo={delayInfo}
              testing={testing}
              groupTesting={testingGroup}
              failed={failed}
              urlTestDisabled={urlTestDisabled}
              isMobile={isMobile}
              tabIndex={-1}
              preventFocusOnPress
              onTest={() => onTestTag(item.tag)}
            />
          </span>

          <span
            aria-hidden="true"
            className="pointer-events-none flex size-4 shrink-0 items-center justify-center"
          >
            {isSelected ? <Check className="size-4" /> : null}
          </span>
        </div>
      );
    },
    [
      clampedHighlightedIndex,
      failedTags,
      gridId,
      group.selectable,
      handleRowClick,
      handleRowPointerMove,
      isMobile,
      onTestTag,
      selectedIndex,
      testingGroup,
      testingTags,
      urlTestDisabled,
    ],
  );

  const activeDescendantId =
    focusZone === "row" && highlightVisible && clampedHighlightedIndex >= 0
      ? `${gridId}-row-${clampedHighlightedIndex}`
      : undefined;

  return (
    <>
      <div
        aria-hidden="true"
        data-slot="outbound-select-backdrop"
        className="fixed inset-0 z-50 bg-transparent"
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onClose(false);
        }}
      />
      <div
        ref={popupRef}
        data-slot="outbound-select-popup"
        data-highlight-visible={highlightVisible ? "" : undefined}
        onKeyDown={handlePopupKeyDown}
        onPointerDownCapture={(event) => {
          if (event.pointerType === "touch") {
            setHighlightVisible(false);
          }
        }}
        style={{
          left: `${layout.left}px`,
          top: `${layout.top}px`,
          width: `${layout.width}px`,
          height: `${effectivePopupHeight}px`,
        }}
        className="group/outbound-popup fixed z-50 flex flex-col overflow-hidden rounded-3xl border border-border bg-popover text-popover-foreground shadow-md outline-none animate-in fade-in-0 duration-100 dark:shadow-xl dark:shadow-black/35"
      >
        <div className="relative min-h-0 flex-1">
          {canScrollUp && (
            <div
              aria-hidden="true"
              data-slot="outbound-scroll-up"
              onPointerEnter={(event) => {
                if (event.pointerType !== "touch") {
                  startAutoScroll(-1);
                }
              }}
              onPointerLeave={stopAutoScroll}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                handlePageScroll(-1);
              }}
              className="absolute inset-x-0 top-0 z-20 flex h-7 cursor-default items-center justify-center bg-linear-to-b from-popover from-65% to-transparent pb-0.5 text-muted-foreground select-none coarse:pointer-events-none"
            >
              <ChevronUp className="size-4" />
            </div>
          )}

          {useVirtual ? (
            <VirtualizedOutboundGrid
              gridId={gridId}
              groupTag={group.tag}
              readOnly={!group.selectable}
              items={group.items}
              rowHeight={rowHeight}
              initialScrollTop={layout.scrollTop}
              initialWidth={Math.max(0, layout.width - 2 * POPUP_BORDER_WIDTH)}
              initialHeight={effectiveListClientHeight}
              activeDescendantId={activeDescendantId}
              focusZone={focusZone}
              listRef={listRef}
              scrollToOffsetRef={scrollToOffsetRef}
              onScroll={handleListScroll}
              onVerifyFocusContained={verifyFocusContained}
              onPointerLeave={handleListPointerLeave}
              renderRow={renderOptionRow}
            />
          ) : (
            <div
              ref={listRef}
              id={gridId}
              role="grid"
              tabIndex={-1}
              aria-label={group.tag}
              aria-readonly={!group.selectable || undefined}
              aria-rowcount={group.items.length}
              aria-activedescendant={activeDescendantId}
              onScroll={handleListScroll}
              onPointerLeave={handleListPointerLeave}
              className="no-scrollbar h-full w-full overflow-x-hidden overflow-y-auto overscroll-y-contain p-1 outline-none"
            >
              {group.items.map((item, index) => (
                <div key={`${index}:${item.tag}`} role="presentation">
                  {renderOptionRow(item, index)}
                </div>
              ))}
            </div>
          )}

          {canScrollDown && (
            <div
              aria-hidden="true"
              data-slot="outbound-scroll-down"
              onPointerEnter={(event) => {
                if (event.pointerType !== "touch") {
                  startAutoScroll(1);
                }
              }}
              onPointerLeave={stopAutoScroll}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                handlePageScroll(1);
              }}
              className={cn(
                "group/scroll-down absolute inset-x-0 bottom-0 z-20 flex cursor-default items-center justify-center bg-linear-to-t from-popover to-transparent pt-0.5 text-muted-foreground select-none coarse:pointer-events-none",
                group.selectable ? "h-7 from-65%" : "h-6 from-58%",
              )}
            >
              <ChevronDown
                className={cn(
                  "size-4",
                  !group.selectable &&
                    "opacity-72 transition-opacity group-hover/scroll-down:opacity-100",
                )}
              />
            </div>
          )}
        </div>

        {!group.selectable && (
          <div
            data-slot="outbound-readonly-footer"
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            className="relative flex h-[33px] shrink-0 cursor-default items-start px-3.5 pt-2 pb-2.5 text-[11px] leading-[15px] font-normal tracking-[0.01em] text-popover-foreground/48 select-none before:pointer-events-none before:absolute before:inset-x-3.5 before:top-0 before:h-px before:bg-popover-foreground/6 before:content-[''] dark:text-popover-foreground/40"
          >
            <span className="min-w-0 truncate">{t("Auto-selected")}</span>
          </div>
        )}
      </div>
    </>
  );
}

interface VirtualizedOutboundGridProps {
  gridId: string;
  groupTag: string;
  readOnly: boolean;
  items: readonly GroupItem[];
  rowHeight: number;
  initialScrollTop: number;
  initialWidth: number;
  initialHeight: number;
  activeDescendantId: string | undefined;
  focusZone: "row" | "delay";
  listRef: RefObject<HTMLDivElement | null>;
  scrollToOffsetRef: RefObject<((offset: number) => void) | null>;
  onScroll: () => void;
  onVerifyFocusContained: () => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLDivElement>) => void;
  renderRow: (item: GroupItem, index: number) => ReactNode;
}

function VirtualizedOutboundGrid({
  gridId,
  groupTag,
  readOnly,
  items,
  rowHeight,
  initialScrollTop,
  initialWidth,
  initialHeight,
  activeDescendantId,
  focusZone,
  listRef,
  scrollToOffsetRef,
  onScroll,
  onVerifyFocusContained,
  onPointerLeave,
  renderRow,
}: VirtualizedOutboundGridProps) {
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => rowHeight,
    paddingStart: LIST_PADDING_Y,
    paddingEnd: LIST_PADDING_Y,
    overscan: 8,
    initialOffset: initialScrollTop,
    initialRect: { width: initialWidth, height: initialHeight },
    getItemKey: (index) => `${index}:${items[index].tag}`,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const virtualRangeKey =
    virtualItems.length === 0
      ? ""
      : `${virtualItems[0].index}:${virtualItems[virtualItems.length - 1].index}`;

  useIsomorphicLayoutEffect(() => {
    scrollToOffsetRef.current = (offset: number) => {
      virtualizer.scrollToOffset(offset);
    };
    return () => {
      scrollToOffsetRef.current = null;
    };
  }, [scrollToOffsetRef, virtualizer]);

  useIsomorphicLayoutEffect(() => {
    if (focusZone === "delay") {
      onVerifyFocusContained();
    }
  }, [focusZone, onVerifyFocusContained, virtualRangeKey]);

  return (
    <div
      ref={listRef}
      id={gridId}
      role="grid"
      tabIndex={-1}
      aria-label={groupTag}
      aria-readonly={readOnly || undefined}
      aria-rowcount={items.length}
      aria-activedescendant={activeDescendantId}
      onScroll={onScroll}
      onPointerLeave={onPointerLeave}
      className="no-scrollbar h-full w-full overflow-x-hidden overflow-y-auto overscroll-y-contain px-1 outline-none"
    >
      <div
        role="rowgroup"
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualItems.map((virtualRow) => {
          const item = items[virtualRow.index];
          return (
            <div
              key={virtualRow.key}
              role="presentation"
              className="absolute inset-x-0 top-0"
              style={{
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              {renderRow(item, virtualRow.index)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
