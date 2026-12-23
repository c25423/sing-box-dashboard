import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertTriangle,
  Check,
  Folder,
  Loader2,
  Search,
  Sparkles,
  X,
  Zap,
} from "lucide-react";

import { proxyDisplayType, type DelayTone } from "@/api/format";
import { useI18n } from "@/app/i18n";
import { EmptyState } from "@/components/shared/EmptyState";
import { Badge } from "@/components/ui/badge";
import type { Group, GroupItem } from "@/gen/daemon/started_service_pb";
import { cn } from "@/lib/utils";
import {
  computeScrollTopToReveal,
  filterOutbounds,
  ITEM_ROW_HEIGHT,
  stepHighlightIndex,
  VIRTUALIZE_THRESHOLD,
} from "./groupPickerModel";
import { itemDelayDisplay } from "./groupUrlTest";

const INITIAL_SCROLL_SETTLE_MS = 250;
const VIRTUAL_LIST_PADDING = 6;

function useInitialScrollToSelected({
  listRef,
  didInitialScrollRef,
  selectedIndex,
  getItemMetrics,
  onScrolled,
}: {
  listRef: RefObject<HTMLDivElement | null>;
  didInitialScrollRef: RefObject<boolean>;
  selectedIndex: number;
  getItemMetrics: (container: HTMLDivElement) => { top: number; height: number } | null;
  onScrolled?: (scrollTop: number) => void;
}) {
  const getItemMetricsRef = useRef(getItemMetrics);
  const onScrolledRef = useRef(onScrolled);
  useLayoutEffect(() => {
    getItemMetricsRef.current = getItemMetrics;
    onScrolledRef.current = onScrolled;
  });

  useEffect(() => {
    if (didInitialScrollRef.current) {
      return;
    }
    if (selectedIndex < 0) {
      didInitialScrollRef.current = true;
      return;
    }

    const container = listRef.current;
    if (container === null) {
      return;
    }

    const tryScroll = (): boolean => {
      if (didInitialScrollRef.current) {
        return true;
      }
      // Wait until the popover container has measured and actually overflows.
      // Before Floating UI sets --available-height, clientHeight
      // temporarily equals scrollHeight, which clamps scrollTop to 0.
      if (container.clientHeight <= 0 || container.scrollHeight <= container.clientHeight) {
        return false;
      }
      const metrics = getItemMetricsRef.current(container);
      if (metrics === null) {
        return false;
      }
      didInitialScrollRef.current = true;
      const targetTop = computeScrollTopToReveal(
        0,
        container.clientHeight,
        metrics.top,
        metrics.height,
        "center",
      );
      container.scrollTop = targetTop;
      onScrolledRef.current?.(targetTop);
      return true;
    };

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(() => {
        if (tryScroll()) {
          observer?.disconnect();
        }
      });
      observer.observe(container);
    }

    // Defer to rAF so StrictMode cleanup cancels pass #1 cleanly and virtualizer /
    // portal mount measurements settle before flipping didInitialScrollRef.
    const rafId = requestAnimationFrame(() => {
      if (tryScroll()) {
        observer?.disconnect();
      }
    });

    const settleTimer = setTimeout(() => {
      tryScroll();
      didInitialScrollRef.current = true;
      observer?.disconnect();
    }, INITIAL_SCROLL_SETTLE_MS);

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(settleTimer);
      observer?.disconnect();
    };
  }, [didInitialScrollRef, listRef, selectedIndex]);
}

function useScrollResetOnKey(
  listRef: RefObject<HTMLDivElement | null>,
  scrollResetKey: string,
  onReset?: () => void,
) {
  const prevResetKeyRef = useRef(scrollResetKey);
  const onResetRef = useRef(onReset);
  useLayoutEffect(() => {
    onResetRef.current = onReset;
  });

  useLayoutEffect(() => {
    if (prevResetKeyRef.current === scrollResetKey) {
      return;
    }
    prevResetKeyRef.current = scrollResetKey;
    if (listRef.current !== null) {
      listRef.current.scrollTop = 0;
    }
    onResetRef.current?.();
  }, [listRef, scrollResetKey]);
}

function useHasClassicScrollbar(
  listRef: RefObject<HTMLDivElement | null>,
  itemCount: number,
): boolean {
  const [hasClassicScrollbar, setHasClassicScrollbar] = useState(false);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el === null || itemCount === 0) {
      setHasClassicScrollbar(false);
      return;
    }

    const measure = () => {
      const next = el.offsetWidth - el.clientWidth > 0;
      setHasClassicScrollbar((prev) => (prev === next ? prev : next));
    };

    measure();

    if (typeof ResizeObserver !== "function") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [itemCount, listRef]);

  return hasClassicScrollbar;
}

export function delayToneTextClass(tone: DelayTone): string {
  switch (tone) {
    case "good":
      return "text-status-good";
    case "medium":
      return "text-status-medium";
    case "bad":
      return "text-status-bad";
    case "neutral":
      return "text-muted-foreground";
  }
}

export function OutboundTypeBadge({
  children,
  responsive = false,
  className,
}: {
  children: string;
  responsive?: boolean;
  className?: string;
}) {
  return (
    <Badge
      variant="chip"
      className={cn(
        "max-w-24",
        responsive ? "hidden @[260px]:inline-flex" : "inline-flex",
        className,
      )}
    >
      <span dir="ltr" className="truncate">
        {children}
      </span>
    </Badge>
  );
}

export interface GroupPickerContentProps {
  group: Group;
  selected: string;
  isSelectionPending: boolean;
  testingGroup: boolean;
  urlTestDisabled: boolean;
  testingTags: ReadonlySet<string>;
  failedTags: ReadonlySet<string>;
  onTestGroup: () => void;
  onTestTag: (tag: string) => void;
  onSelectItem: (item: GroupItem) => void;
  groupsByTag?: ReadonlyMap<string, Group>;
  escapeHandlerRef?: RefObject<(() => boolean) | null>;
  mobile?: boolean;
}

export function GroupPickerContent({
  group,
  selected,
  isSelectionPending,
  testingGroup,
  urlTestDisabled,
  testingTags,
  failedTags,
  onTestGroup,
  onTestTag,
  onSelectItem,
  groupsByTag,
  escapeHandlerRef,
  mobile = false,
}: GroupPickerContentProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [highlightedTag, setHighlightedTag] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const didInitialFocusRef = useRef(false);
  const didInitialScrollRef = useRef(false);
  const focusedRowTagRef = useRef<string | null>(null);

  const showSearch = group.items.length > 0 || search !== "";

  const displayedItems = useMemo(
    () => filterOutbounds(group.items, search),
    [group.items, search],
  );

  const selectedIndex = useMemo(
    () => displayedItems.findIndex((item) => item.tag === selected),
    [displayedItems, selected],
  );

  const effectiveHighlightedIndex = useMemo(() => {
    if (highlightedTag === null) {
      return null;
    }
    const index = displayedItems.findIndex((item) => item.tag === highlightedTag);
    return index >= 0 ? index : null;
  }, [displayedItems, highlightedTag]);

  const highlightedItem =
    effectiveHighlightedIndex !== null ? displayedItems[effectiveHighlightedIndex] : null;
  const highlightedAnnouncement = useMemo(() => {
    if (highlightedItem === null) {
      return "";
    }
    const delayInfo = itemDelayDisplay(highlightedItem);
    const parts = [highlightedItem.tag, proxyDisplayType(highlightedItem.type)];
    if (delayInfo !== null) {
      parts.push(delayInfo.label);
    }
    return parts.join(", ");
  }, [highlightedItem]);

  // Base virtualization on total group items so filtering never unmounts/remounts the list.
  const useVirtual = group.items.length > VIRTUALIZE_THRESHOLD;
  const scrollResetKey = search.trim().toLowerCase();

  // Move initial desktop focus once on mount to the search input or list container
  // so typing or arrow-key navigation works immediately on open, while skipping
  // touch / coarse-pointer devices (e.g. tablets >= 768px) to avoid popping up the
  // software keyboard unexpectedly.
  useEffect(() => {
    if (
      mobile ||
      didInitialFocusRef.current ||
      (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches)
    ) {
      return;
    }
    didInitialFocusRef.current = true;
    if (searchInputRef.current !== null) {
      searchInputRef.current.focus({ preventScroll: true });
    } else if (listRef.current !== null) {
      listRef.current.focus({ preventScroll: true });
    } else {
      rootRef.current?.focus({ preventScroll: true });
    }
  }, [mobile]);

  const handleClearSearch = useCallback(() => {
    const searchWillStayMounted = group.items.length > 0;
    setSearch("");
    setHighlightedTag(null);
    focusedRowTagRef.current = null;
    if (searchWillStayMounted) {
      searchInputRef.current?.focus({ preventScroll: true });
    } else {
      requestAnimationFrame(() => {
        (listRef.current ?? rootRef.current)?.focus({ preventScroll: true });
      });
    }
  }, [group.items.length]);

  // Register Escape handler for Base UI Popover/Drawer's onOpenChange escape-key guard
  // so pressing Escape while searching clears the query instead of dismissing the picker.
  useLayoutEffect(() => {
    if (escapeHandlerRef === undefined) {
      return;
    }
    escapeHandlerRef.current = () => {
      if (search !== "") {
        handleClearSearch();
        return true;
      }
      return false;
    };
    return () => {
      escapeHandlerRef.current = null;
    };
  }, [escapeHandlerRef, handleClearSearch, search]);

  const handleSearchChange = useCallback(
    (nextValue: string) => {
      setSearch(nextValue);
      focusedRowTagRef.current = null;
      if (nextValue.trim() !== "" && group.selectable) {
        const nextItems = filterOutbounds(group.items, nextValue);
        setHighlightedTag(nextItems[0]?.tag ?? null);
      } else {
        setHighlightedTag(null);
        if (nextValue === "" && group.items.length === 0) {
          requestAnimationFrame(() => {
            (listRef.current ?? rootRef.current)?.focus({ preventScroll: true });
          });
        }
      }
    },
    [group.items, group.selectable],
  );

  const handleHeaderControlFocus = useCallback(() => {
    focusedRowTagRef.current = null;
    setHighlightedTag((prev) => (prev === null ? prev : null));
  }, []);

  const handleRowFocus = useCallback((tag: string) => {
    focusedRowTagRef.current = tag;
    setHighlightedTag((prev) => (prev === null ? prev : null));
  }, []);

  const handleClearHighlightOnPointer = useCallback(() => {
    setHighlightedTag((prev) => (prev === null ? prev : null));
  }, []);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }

      const target = event.target as HTMLElement | null;
      const isInputTarget =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
      const isButtonTarget = target?.closest("button") !== null;

      if (event.key === "Escape") {
        if (search !== "") {
          event.preventDefault();
          event.stopPropagation();
          handleClearSearch();
        }
        return;
      }

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!group.selectable || displayedItems.length === 0) {
          return;
        }
        event.preventDefault();
        if (!isInputTarget && isButtonTarget) {
          listRef.current?.focus({ preventScroll: true });
        }
        const focusedIndex =
          focusedRowTagRef.current !== null
            ? displayedItems.findIndex((item) => item.tag === focusedRowTagRef.current)
            : -1;
        const currentIndex =
          effectiveHighlightedIndex ?? (focusedIndex >= 0 ? focusedIndex : null);
        const delta: 1 | -1 = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex = stepHighlightIndex(
          currentIndex,
          selectedIndex,
          delta,
          displayedItems.length,
        );
        focusedRowTagRef.current = null;
        setHighlightedTag(nextIndex !== null ? (displayedItems[nextIndex]?.tag ?? null) : null);
        return;
      }

      if ((event.key === "Home" || event.key === "End") && !isInputTarget) {
        if (!group.selectable || displayedItems.length === 0) {
          return;
        }
        event.preventDefault();
        if (isButtonTarget) {
          listRef.current?.focus({ preventScroll: true });
        }
        const targetIndex = event.key === "Home" ? 0 : displayedItems.length - 1;
        focusedRowTagRef.current = null;
        setHighlightedTag(displayedItems[targetIndex]?.tag ?? null);
        return;
      }

      if (event.key === "Enter" || (event.key === " " && !isInputTarget)) {
        if (isButtonTarget) {
          return;
        }
        if (group.selectable && effectiveHighlightedIndex !== null) {
          const item = displayedItems[effectiveHighlightedIndex];
          if (item !== undefined) {
            event.preventDefault();
            onSelectItem(item);
          }
        }
      }
    },
    [
      displayedItems,
      effectiveHighlightedIndex,
      group.selectable,
      handleClearSearch,
      onSelectItem,
      search,
      selectedIndex,
    ],
  );

  const inlineSearchBox = (
    <div className="relative flex min-w-0 flex-1 items-center">
      <span
        className="pointer-events-none absolute start-0 flex size-3.5 items-center justify-center text-muted-foreground/70"
        aria-hidden="true"
      >
        <Search className="size-3.5" />
      </span>
      <input
        ref={searchInputRef}
        type="text"
        value={search}
        placeholder={t("Search")}
        aria-label={t("Search")}
        onFocus={() => {
          focusedRowTagRef.current = null;
        }}
        onChange={(event) => handleSearchChange(event.target.value)}
        className={cn(
          "h-7 w-full min-w-0 rounded-lg bg-transparent py-0 ps-5 text-xs leading-7 text-foreground placeholder:text-muted-foreground/70 outline-none coarse:h-8 coarse:text-base coarse:leading-8",
          search !== "" ? "pe-8" : "pe-1.5",
        )}
      />
      {search !== "" && (
        <button
          type="button"
          aria-label={t("Clear")}
          title={t("Clear")}
          onFocus={handleHeaderControlFocus}
          onClick={handleClearSearch}
          className="absolute end-0 inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  const renderRow = useCallback(
    (item: GroupItem, index: number) => (
      <OutboundRow
        item={item}
        subGroup={groupsByTag?.get(item.tag)}
        selectable={group.selectable}
        selected={item.tag === selected}
        highlighted={effectiveHighlightedIndex === index}
        isPendingSelect={isSelectionPending && item.tag === selected}
        testing={testingTags.has(item.tag)}
        groupTesting={testingGroup}
        failed={failedTags.has(item.tag)}
        urlTestDisabled={urlTestDisabled}
        mobile={mobile}
        onFocusRow={() => handleRowFocus(item.tag)}
        onSelect={() => onSelectItem(item)}
        onTest={() => onTestTag(item.tag)}
      />
    ),
    [
      effectiveHighlightedIndex,
      failedTags,
      group.selectable,
      groupsByTag,
      handleRowFocus,
      isSelectionPending,
      mobile,
      onSelectItem,
      onTestTag,
      selected,
      testingGroup,
      testingTags,
      urlTestDisabled,
    ],
  );

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="@container flex min-h-0 flex-1 flex-col overflow-hidden outline-none"
    >
      {/* Screen-reader live announcement for keyboard highlight navigation */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {highlightedAnnouncement}
      </div>

      {/* Slim Search Bar — aligned with 16px icon rail, 36px text rail, and w-14 test button column */}
      {showSearch && (
        <div className="flex shrink-0 items-center gap-2.5 border-b border-border/60 py-1.5 ps-4 pe-2.5">
          {inlineSearchBox}
          <button
            type="button"
            data-slot="group-test-all-btn"
            disabled={testingGroup || urlTestDisabled || group.items.length === 0}
            aria-busy={testingGroup || undefined}
            title={t("Test all")}
            aria-label={`${t("Test all")}: ${group.tag}`}
            onFocus={handleHeaderControlFocus}
            onClick={onTestGroup}
            className="group/delay inline-flex h-7 w-14 shrink-0 cursor-pointer items-center justify-center rounded-full px-1.5 text-xs font-normal text-muted-foreground transition-colors outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50 dark:hover:bg-foreground/12"
          >
            {testingGroup ? (
              <Loader2
                className="size-3.5 animate-spin text-muted-foreground"
                aria-hidden="true"
              />
            ) : (
              <Zap
                className="size-3.5 text-muted-foreground/70 transition-colors group-hover/delay:text-foreground"
                aria-hidden="true"
              />
            )}
          </button>
        </div>
      )}

      {/* Outbound list */}
      {group.items.length === 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <EmptyState icon={Folder} title={t("No outbounds")} className="py-8" />
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <EmptyState icon={Search} title={t("No matching outbounds")} className="py-8" />
        </div>
      ) : useVirtual ? (
        <VirtualizedOutboundList
          listRef={listRef}
          didInitialScrollRef={didInitialScrollRef}
          items={displayedItems}
          groupTag={group.tag}
          selectedIndex={selectedIndex}
          highlightedIndex={effectiveHighlightedIndex}
          scrollResetKey={scrollResetKey}
          onPointerMoveList={handleClearHighlightOnPointer}
          renderRow={renderRow}
        />
      ) : (
        <StandardOutboundList
          listRef={listRef}
          didInitialScrollRef={didInitialScrollRef}
          items={displayedItems}
          groupTag={group.tag}
          selectedIndex={selectedIndex}
          highlightedIndex={effectiveHighlightedIndex}
          scrollResetKey={scrollResetKey}
          onPointerMoveList={handleClearHighlightOnPointer}
          renderRow={renderRow}
        />
      )}

      {/* Compact read-only note for auto-selected groups */}
      {!group.selectable && (
        <div className="flex shrink-0 items-center gap-1.5 border-t border-border/50 px-4 py-1.5 text-[11px] text-muted-foreground">
          <Sparkles className="size-3 shrink-0" aria-hidden="true" />
          <span>{t("Auto-selected")}</span>
        </div>
      )}
    </div>
  );
}

interface OutboundListProps {
  listRef: RefObject<HTMLDivElement | null>;
  didInitialScrollRef: RefObject<boolean>;
  items: readonly GroupItem[];
  groupTag: string;
  selectedIndex: number;
  highlightedIndex: number | null;
  scrollResetKey: string;
  onPointerMoveList: () => void;
  renderRow: (item: GroupItem, index: number) => ReactNode;
}

function StandardOutboundList({
  listRef,
  didInitialScrollRef,
  items,
  groupTag,
  selectedIndex,
  highlightedIndex,
  scrollResetKey,
  onPointerMoveList,
  renderRow,
}: OutboundListProps) {
  const hasClassicScrollbar = useHasClassicScrollbar(listRef, items.length);

  useInitialScrollToSelected({
    listRef,
    didInitialScrollRef,
    selectedIndex,
    getItemMetrics: (container) => {
      const row = container.querySelector<HTMLElement>(`[data-row-index="${selectedIndex}"]`);
      if (row === null) {
        return null;
      }
      // Measure unscaled layout offsets directly so CSS enter transforms (zoom-in-95)
      // never skew initial scroll-to-selected alignment.
      return { top: row.offsetTop, height: row.offsetHeight };
    },
  });

  useScrollResetOnKey(listRef, scrollResetKey);

  // Keep keyboard-highlighted row visible inside the scroll container only.
  useLayoutEffect(() => {
    const container = listRef.current;
    if (container === null || highlightedIndex === null) {
      return;
    }
    const row = container.querySelector<HTMLElement>(`[data-row-index="${highlightedIndex}"]`);
    if (row === null) {
      return;
    }
    const nextTop = computeScrollTopToReveal(
      container.scrollTop,
      container.clientHeight,
      row.offsetTop,
      row.offsetHeight,
      "nearest",
    );
    if (nextTop !== container.scrollTop) {
      container.scrollTop = nextTop;
    }
  }, [highlightedIndex, listRef]);

  return (
    <div
      ref={listRef}
      tabIndex={-1}
      onPointerMove={onPointerMoveList}
      className={cn(
        "relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain outline-none",
        hasClassicScrollbar ? "py-1.5 ps-2 pe-px" : "py-1.5 px-2",
      )}
    >
      <div role="list" aria-label={groupTag} className="flex flex-col">
        {items.map((item, index) => (
          <div key={item.tag} role="listitem" data-row-index={index}>
            {renderRow(item, index)}
          </div>
        ))}
      </div>
    </div>
  );
}

function VirtualizedOutboundList({
  listRef,
  didInitialScrollRef,
  items,
  groupTag,
  selectedIndex,
  highlightedIndex,
  scrollResetKey,
  onPointerMoveList,
  renderRow,
}: OutboundListProps) {
  const hasClassicScrollbar = useHasClassicScrollbar(listRef, items.length);
  const itemsLengthRef = useRef(items.length);
  useLayoutEffect(() => {
    itemsLengthRef.current = items.length;
  }, [items.length]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => ITEM_ROW_HEIGHT,
    paddingStart: VIRTUAL_LIST_PADDING,
    paddingEnd: VIRTUAL_LIST_PADDING,
    overscan: 8,
    initialRect: { width: 320, height: 340 },
    getItemKey: (index) => items[index].tag,
  });

  useInitialScrollToSelected({
    listRef,
    didInitialScrollRef,
    selectedIndex: selectedIndex >= 0 && selectedIndex < items.length ? selectedIndex : -1,
    getItemMetrics: () => ({
      top: VIRTUAL_LIST_PADDING + selectedIndex * ITEM_ROW_HEIGHT,
      height: ITEM_ROW_HEIGHT,
    }),
    onScrolled: (scrollTop) => {
      virtualizer.scrollToOffset(scrollTop);
    },
  });

  useScrollResetOnKey(listRef, scrollResetKey, () => {
    virtualizer.scrollToOffset(0);
  });

  // Intentionally omit items.length from deps so live stream updates do not snap scroll.
  useLayoutEffect(() => {
    if (
      highlightedIndex !== null &&
      highlightedIndex >= 0 &&
      highlightedIndex < itemsLengthRef.current
    ) {
      virtualizer.scrollToIndex(highlightedIndex, { align: "auto" });
    }
  }, [highlightedIndex, virtualizer]);

  return (
    <div
      ref={listRef}
      tabIndex={-1}
      onPointerMove={onPointerMoveList}
      className={cn(
        "min-h-0 flex-1 overflow-y-auto overscroll-y-contain outline-none",
        hasClassicScrollbar ? "ps-2 pe-px" : "px-2",
      )}
    >
      <div
        role="list"
        aria-label={groupTag}
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const item = items[virtualRow.index];
          return (
            <div
              key={item.tag}
              role="listitem"
              aria-setsize={items.length}
              aria-posinset={virtualRow.index + 1}
              className="absolute start-0 top-0 w-full"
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

interface OutboundRowProps {
  item: GroupItem;
  subGroup?: Group;
  selectable: boolean;
  selected: boolean;
  highlighted: boolean;
  isPendingSelect: boolean;
  testing: boolean;
  groupTesting: boolean;
  failed: boolean;
  urlTestDisabled: boolean;
  mobile: boolean;
  onFocusRow: () => void;
  onSelect: () => void;
  onTest: () => void;
}

function OutboundRow({
  item,
  subGroup,
  selectable,
  selected,
  highlighted,
  isPendingSelect,
  testing,
  groupTesting,
  failed,
  urlTestDisabled,
  mobile,
  onFocusRow,
  onSelect,
  onTest,
}: OutboundRowProps) {
  const { t } = useI18n();
  const delayInfo = itemDelayDisplay(item);
  const showFailed = !testing && delayInfo === null && failed;
  const testDisabled = testing || urlTestDisabled;
  const displayType = proxyDisplayType(item.type);

  const rowTitle =
    subGroup !== undefined && subGroup.selected !== ""
      ? `${item.tag} · ${displayType} → ${subGroup.selected}`
      : displayType !== ""
        ? `${item.tag} · ${displayType}`
        : item.tag;

  const testTitle = showFailed ? t("Test failed") : t("Latency test");

  const testAriaLabel =
    delayInfo !== null
      ? `${t("Latency test")}: ${item.tag} (${delayInfo.label})`
      : showFailed
        ? `${t("Latency test")}: ${item.tag} (${t("Test failed")})`
        : `${t("Latency test")}: ${item.tag}`;

  const leftContent = (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          className="flex size-3.5 shrink-0 items-center justify-center"
          aria-hidden="true"
        >
          {isPendingSelect ? (
            <Loader2 className="size-3 animate-spin text-primary" />
          ) : selected ? (
            <Check className="size-[13px] text-primary" strokeWidth={2.3} />
          ) : null}
        </span>
        <span
          className={cn(
            "min-w-0 truncate text-xs leading-tight text-foreground",
            selected ? "font-semibold" : "font-normal",
          )}
          dir="auto"
        >
          {item.tag}
        </span>
      </span>
      {displayType !== "" && (
        <OutboundTypeBadge responsive className="ms-auto">
          {displayType}
        </OutboundTypeBadge>
      )}
    </>
  );

  return (
    <div
      data-selected={selected || undefined}
      data-highlighted={highlighted || undefined}
      className={cn(
        "group/row flex h-9 items-center gap-1 rounded-full px-0.5 transition-colors",
        highlighted && selected
          ? "bg-primary/[0.13] text-foreground ring-1 ring-inset ring-ring/30 dark:bg-primary/[0.18]"
          : highlighted
            ? "bg-foreground/[0.08] text-foreground ring-1 ring-inset ring-ring/30 dark:bg-foreground/[0.13]"
            : selected
              ? "bg-primary/[0.10] dark:bg-primary/[0.14]"
              : selectable
                ? "hover:bg-foreground/[0.06] has-[>[data-slot=delay-btn]:hover]:bg-transparent dark:hover:bg-foreground/[0.09] dark:has-[>[data-slot=delay-btn]:hover]:bg-transparent"
                : undefined,
      )}
    >
      {selectable ? (
        <button
          type="button"
          aria-pressed={selected}
          title={rowTitle}
          onFocus={onFocusRow}
          onClick={onSelect}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-full px-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
        >
          {leftContent}
        </button>
      ) : (
        <div
          aria-current={selected ? "true" : undefined}
          title={rowTitle}
          className="flex h-full min-w-0 flex-1 cursor-default items-center gap-2 rounded-full px-1.5 text-start"
        >
          {leftContent}
        </div>
      )}

      {/* Sibling Per-Outbound Latency Test Button — fixed w-14 aligned with card group test button */}
      <button
        type="button"
        data-slot="delay-btn"
        disabled={testDisabled}
        aria-busy={testing || undefined}
        title={testTitle}
        aria-label={testAriaLabel}
        onFocus={onFocusRow}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onTest();
        }}
        className={cn(
          "group/delay inline-flex h-8 w-14 shrink-0 cursor-pointer items-center justify-center rounded-full px-1.5 text-xs font-normal transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50",
          selected || highlighted
            ? "hover:bg-background hover:shadow-2xs hover:inset-ring hover:inset-ring-border/60 dark:hover:bg-popover dark:hover:inset-ring-foreground/12"
            : "hover:bg-foreground/10 dark:hover:bg-foreground/12",
          delayInfo !== null ? delayToneTextClass(delayInfo.tone) : "text-muted-foreground",
        )}
      >
        {testing ? (
          <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden="true" />
        ) : delayInfo !== null ? (
          <span
            className={cn("tabular-mono", groupTesting && "animate-pulse opacity-60")}
            dir="ltr"
          >
            {delayInfo.label}
          </span>
        ) : showFailed ? (
          <AlertTriangle
            className={cn("size-3.5 text-status-bad", groupTesting && "animate-pulse opacity-60")}
            aria-hidden="true"
          />
        ) : groupTesting ? (
          <span
            className="tabular-mono animate-pulse text-xs text-muted-foreground/70"
            aria-hidden="true"
          >
            ···
          </span>
        ) : mobile ? (
          <Zap className="size-3.5 text-muted-foreground/45" aria-hidden="true" />
        ) : (
          <>
            <span
              className="text-muted-foreground/35 group-focus-within/row:hidden group-hover/row:hidden"
              aria-hidden="true"
            >
              —
            </span>
            <Zap
              className="hidden size-3.5 text-muted-foreground/70 transition-colors group-focus-within/row:block group-hover/row:block group-hover/delay:text-foreground"
              aria-hidden="true"
            />
          </>
        )}
      </button>
    </div>
  );
}
