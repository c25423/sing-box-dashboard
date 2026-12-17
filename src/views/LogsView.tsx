import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { elementScroll, useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import {
  Copy,
  Download,
  FileText,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Share2,
  Trash2,
} from "lucide-react";

import type { LogEntry } from "@/api/daemon";
import { pad2 } from "@/api/format";
import { isTerminalCode, useStream } from "@/api/stream";
import { useApi, useNow } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useStreamOutage } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageToolbar } from "@/components/layout/PageToolbar";
import { DATA_ROW_HEIGHT } from "@/components/layout/rowMetrics";
import { EmptyState } from "@/components/shared/EmptyState";
import { SearchInput } from "@/components/shared/SearchInput";
import { StreamErrorBanner } from "@/components/shared/StreamBanner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LogLevel } from "@/gen/daemon/started_service_pb";
import { useViewport } from "@/hooks/useViewport";
import { copyText } from "@/lib/clipboard";
import { canShare, shareError, shareFile } from "@/lib/sharing";
import { cn } from "@/lib/utils";
import {
  getCachedFormattedLogTime,
  getLocalDayBounds,
  getLogTimeCacheKey,
  matchesLogSearch,
  parseLogEntry,
  resolveLogTimestampMs,
  type FormattedLogTimestamp,
  type ParsedLogEntry,
} from "./logs/logParser";

const BOTTOM_THRESHOLD_PX = 24;

interface ScrollAnchor {
  index: number;
  key: string | number | bigint;
  offsetWithinItem: number;
  deferredCommitSeq: number;
}

interface FrozenLogsSnapshot {
  entries: LogEntry[];
  startedAt: number | null;
}

const LEVEL_OPTIONS: { value: LogLevel; label: string; dotClass: string }[] = [
  { value: LogLevel.ERROR, label: "Error", dotClass: "bg-rose-500 dark:bg-rose-400" },
  { value: LogLevel.WARN, label: "Warn", dotClass: "bg-amber-500 dark:bg-amber-400" },
  { value: LogLevel.INFO, label: "Info", dotClass: "bg-sky-500 dark:bg-sky-400" },
  { value: LogLevel.DEBUG, label: "Debug", dotClass: "bg-slate-500 dark:bg-slate-400" },
  { value: LogLevel.TRACE, label: "Trace", dotClass: "bg-muted-foreground" },
];

const EXTRA_SEVERE_LEVEL_OPTIONS: Partial<
  Record<LogLevel, { value: LogLevel; label: string; dotClass: string }>
> = {
  [LogLevel.PANIC]: { value: LogLevel.PANIC, label: "Panic", dotClass: "bg-rose-600 dark:bg-rose-500" },
  [LogLevel.FATAL]: { value: LogLevel.FATAL, label: "Fatal", dotClass: "bg-rose-600 dark:bg-rose-500" },
};

const parsedEntryCache = new WeakMap<LogEntry, ParsedLogEntry>();

function getParsedLogEntry(entry: LogEntry): ParsedLogEntry {
  const cached = parsedEntryCache.get(entry);
  if (cached) {
    return cached;
  }
  const parsed = parseLogEntry(entry);
  parsedEntryCache.set(entry, parsed);
  return parsed;
}

function logFileName(): string {
  const now = new Date();
  const timestamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}-${pad2(now.getHours())}.${pad2(now.getMinutes())}.${pad2(now.getSeconds())}`;
  return `logs-${timestamp}.txt`;
}

function onShareError(error: unknown): void {
  const reportableError = shareError(error);
  if (reportableError !== null) {
    showError(reportableError);
  }
}

function levelBadgeClass(level: LogLevel): string {
  switch (level) {
    case LogLevel.PANIC:
    case LogLevel.FATAL:
      return "border-rose-600/35 bg-rose-600/15 text-rose-700 dark:border-rose-400/35 dark:bg-rose-500/25 dark:text-rose-200";
    case LogLevel.ERROR:
      return "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300";
    case LogLevel.WARN:
      return "border-amber-500/30 bg-amber-500/12 text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-300";
    case LogLevel.INFO:
      return "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300";
    case LogLevel.DEBUG:
      return "border-slate-400/25 bg-slate-500/10 text-slate-700 dark:border-slate-500/30 dark:bg-slate-400/12 dark:text-slate-300";
    case LogLevel.TRACE:
    default:
      return "border-border bg-transparent text-muted-foreground";
  }
}

function rowTintClass(level: LogLevel): string {
  switch (level) {
    case LogLevel.PANIC:
    case LogLevel.FATAL:
    case LogLevel.ERROR:
      return "bg-rose-500/[0.03] dark:bg-rose-500/[0.06]";
    case LogLevel.WARN:
      return "bg-amber-500/[0.025] dark:bg-amber-500/[0.04]";
    default:
      return "";
  }
}

export function LogsView() {
  const api = useApi();
  const { t, language } = useI18n();
  const { isMobile, isPortraitMobile, isLandscapePhone } = useViewport();
  const logs = useStream(api.logs);
  const outage = useStreamOutage(logs, isTerminalCode(logs.errorCode));
  const now = useNow(60_000);
  const { dayKey, dayStartMs, dayEndMs } = getLocalDayBounds(now);

  const [level, setLevel] = useState<LogLevel | null>(null);
  const [frozenState, setFrozenState] = useState<{
    api: typeof api;
    snapshot: FrozenLogsSnapshot;
  } | null>(null);
  const [search, setSearch] = useState("");
  const [anchorSyncTick, setAnchorSyncTick] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const followBottomRef = useRef(true);
  const lastProgrammaticTopRef = useRef<number | null>(null);
  const lastObservedTopRef = useRef(0);
  const lastWidthRef = useRef<number | null>(null);
  const remeasuringRef = useRef(false);
  const pendingAnchorRef = useRef<ScrollAnchor | null>(null);
  const layoutKeyRef = useRef<{ isMobile: boolean; includeDate: boolean } | null>(null);
  const committedTotalSizeRef = useRef(0);
  const commitSeqRef = useRef(0);
  const prevApiRef = useRef(api);

  const frozenSnapshot = frozenState?.api === api ? frozenState.snapshot : null;
  const paused = frozenSnapshot !== null;
  const pausedRef = useRef(paused);

  const targetEstimatedRowHeight = isMobile ? 64 : DATA_ROW_HEIGHT;
  const targetEstimatedRowHeightRef = useRef(targetEstimatedRowHeight);
  const activeEstimatedRowHeightRef = useRef(targetEstimatedRowHeight);

  useLayoutEffect(() => {
    commitSeqRef.current += 1;
    pausedRef.current = paused;
    targetEstimatedRowHeightRef.current = targetEstimatedRowHeight;
  });
  const awaitingDefaultLevel = level === null && !paused && !logs.data.defaultLevelResolved;
  const defaultLevel = logs.data.defaultLevel ?? LogLevel.INFO;
  const effectiveLevel = level ?? defaultLevel;
  const selectedLevelValue = awaitingDefaultLevel ? null : String(effectiveLevel);
  const isLevelFiltered = level !== null && level !== defaultLevel;
  const levelOptions = useMemo(() => {
    const extra = EXTRA_SEVERE_LEVEL_OPTIONS[defaultLevel];
    return extra ? [extra, ...LEVEL_OPTIONS] : LEVEL_OPTIONS;
  }, [defaultLevel]);
  const sourceEntries = frozenSnapshot ? frozenSnapshot.entries : logs.data.entries;
  const effectiveStartedAt = frozenSnapshot ? frozenSnapshot.startedAt : logs.data.startedAt;
  const trimmedSearch = search.trim();

  const parsedEntries = useMemo(
    () => sourceEntries.map(getParsedLogEntry),
    [sourceEntries],
  );

  const levelFiltered = useMemo(
    () =>
      awaitingDefaultLevel
        ? []
        : parsedEntries.filter((entry) => entry.level <= effectiveLevel),
    [awaitingDefaultLevel, parsedEntries, effectiveLevel],
  );

  const includeDate = useMemo(() => {
    for (const entry of levelFiltered) {
      const ts = resolveLogTimestampMs(entry, effectiveStartedAt);
      if (ts !== null && (ts < dayStartMs || ts >= dayEndMs)) {
        return true;
      }
    }
    return false;
  }, [levelFiltered, effectiveStartedAt, dayStartMs, dayEndMs]);

  const formattedItems = useMemo(() => {
    const cacheKey = getLogTimeCacheKey({
      startedAt: effectiveStartedAt,
      locale: language,
      includeDate,
      dayKey,
    });
    const formatOptions = {
      startedAt: effectiveStartedAt,
      locale: language,
      nowMs: dayStartMs,
      includeDate,
      dayKey,
      dayStartMs,
      dayEndMs,
      cacheKey,
    };
    return levelFiltered.map((entry) => ({
      entry,
      formattedTime: getCachedFormattedLogTime(entry, formatOptions),
    }));
  }, [levelFiltered, effectiveStartedAt, language, includeDate, dayKey, dayStartMs, dayEndMs]);

  const filtered = useMemo(() => {
    if (trimmedSearch === "") {
      return formattedItems;
    }
    return formattedItems.filter(({ entry, formattedTime }) =>
      matchesLogSearch(entry, trimmedSearch, formattedTime),
    );
  }, [formattedItems, trimmedSearch]);

  const hasLogSurface = outage === null && !awaitingDefaultLevel && filtered.length > 0;
  const estimateSize = useCallback(() => activeEstimatedRowHeightRef.current, []);
  const getItemKey = useCallback(
    (index: number) => filtered[index].entry.id,
    [filtered],
  );
  const scrollToFn = useCallback<
    (
      offset: number,
      options: { adjustments?: number; behavior?: ScrollBehavior },
      instance: Virtualizer<HTMLDivElement, Element>,
    ) => void
  >((offset, options, instance) => {
    const el = instance.scrollElement;
    const beforeTop = el ? el.scrollTop : null;
    elementScroll(offset, options, instance);
    if (el) {
      const afterTop = el.scrollTop;
      if (beforeTop !== null && afterTop !== beforeTop) {
        lastProgrammaticTopRef.current = afterTop;
      }
      lastObservedTopRef.current = afterTop;
    }
  }, []);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize,
    getItemKey,
    scrollToFn,
    overscan: 12,
  });

  const totalSize = virtualizer.getTotalSize();

  const reconcileVirtualizerOffset = useCallback(
    (el: HTMLDivElement | null, triggerRender: boolean) => {
      if (!el || virtualizer.scrollElement !== el) {
        return;
      }
      const actualTop = el.scrollTop;
      if (virtualizer.scrollOffset !== actualTop) {
        virtualizer.scrollOffset = actualTop;
        if (triggerRender) {
          setAnchorSyncTick((tick) => tick + 1);
        }
      }
    },
    [virtualizer],
  );

  useLayoutEffect(() => {
    committedTotalSizeRef.current = hasLogSurface ? totalSize : 0;
  }, [hasLogSurface, totalSize]);

  const applyProgrammaticScrollTop = useCallback((el: HTMLDivElement, rawTargetTop: number) => {
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const targetTop = Math.min(maxTop, Math.max(0, rawTargetTop));
    const beforeTop = el.scrollTop;
    if (Math.abs(beforeTop - targetTop) <= 1) {
      lastObservedTopRef.current = beforeTop;
      return;
    }
    el.scrollTop = targetTop;
    const afterTop = el.scrollTop;
    if (afterTop !== beforeTop) {
      lastProgrammaticTopRef.current = afterTop;
    }
    lastObservedTopRef.current = afterTop;
  }, []);

  const scrollToBottomProgrammatically = useCallback(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    applyProgrammaticScrollTop(el, Math.max(0, el.scrollHeight - el.clientHeight));
    reconcileVirtualizerOffset(el, true);
  }, [applyProgrammaticScrollTop, reconcileVirtualizerOffset]);

  const remeasureVirtualizer = useCallback(() => {
    const el = scrollRef.current;
    const listEl = el?.firstElementChild;
    const count = virtualizer.options.count;

    // Snapshot the first visible row anchor and all mounted row heights before
    // mutating virtualizer state so we never interleave DOM reads with commits
    // or iterate a live HTMLCollection while virtual-core updates.
    let anchor: Omit<ScrollAnchor, "deferredCommitSeq"> | null = null;
    const isFollowingBottom = !pausedRef.current && followBottomRef.current;
    if (el && !isFollowingBottom) {
      if (pendingAnchorRef.current !== null) {
        const prevAnchor = pendingAnchorRef.current;
        anchor = {
          index: prevAnchor.index,
          key: prevAnchor.key,
          offsetWithinItem: prevAnchor.offsetWithinItem,
        };
      } else {
        const scrollTop = el.scrollTop;
        const firstVisible = virtualizer.getVirtualItems().find((item) => item.end > scrollTop);
        if (firstVisible) {
          anchor = {
            index: firstVisible.index,
            key: firstVisible.key,
            offsetWithinItem: Math.max(0, scrollTop - firstVisible.start),
          };
        }
      }
    }

    const measured: Array<[number, number]> = [];
    if (listEl) {
      for (const child of listEl.children) {
        if (!(child instanceof HTMLElement) || !child.isConnected) {
          continue;
        }
        const rawIndex = child.getAttribute("data-index");
        if (rawIndex === null) {
          continue;
        }
        const index = Number.parseInt(rawIndex, 10);
        if (Number.isNaN(index) || index < 0 || index >= count) {
          continue;
        }
        const height = Math.round(child.getBoundingClientRect().height);
        if (height > 0) {
          measured.push([index, height]);
        }
      }
    }

    activeEstimatedRowHeightRef.current = targetEstimatedRowHeightRef.current;

    remeasuringRef.current = true;
    try {
      virtualizer.measure();
      for (const [index, height] of measured) {
        virtualizer.resizeItem(index, height);
      }
    } finally {
      remeasuringRef.current = false;
    }

    const nextTotalSize = virtualizer.getTotalSize();

    if (el && anchor !== null) {
      const nextItem = virtualizer.measurementsCache[anchor.index];
      if (nextItem && nextItem.key === anchor.key) {
        const nextMaxTop = Math.max(0, nextTotalSize - el.clientHeight);
        const clampedTargetTop = Math.min(
          nextMaxTop,
          Math.max(0, nextItem.start + anchor.offsetWithinItem),
        );
        const currentMaxTop = Math.max(0, el.scrollHeight - el.clientHeight);
        if (clampedTargetTop > currentMaxTop && nextTotalSize > committedTotalSizeRef.current) {
          pendingAnchorRef.current = {
            ...anchor,
            deferredCommitSeq: commitSeqRef.current,
          };
          if (virtualizer.scrollElement === el) {
            virtualizer.scrollOffset = clampedTargetTop;
          }
          setAnchorSyncTick((tick) => tick + 1);
        } else {
          pendingAnchorRef.current = null;
          applyProgrammaticScrollTop(el, clampedTargetTop);
          reconcileVirtualizerOffset(el, false);
        }
      } else {
        pendingAnchorRef.current = null;
        reconcileVirtualizerOffset(el, false);
      }
    } else {
      pendingAnchorRef.current = null;
      reconcileVirtualizerOffset(el, false);
    }
  }, [applyProgrammaticScrollTop, reconcileVirtualizerOffset, virtualizer]);

  // Disable virtual-core scrollTop compensation while bottom-following,
  // during explicit remeasure passes, or while a deferred scroll anchor is
  // pending so dynamic row measurement never fights bottom-pinning or
  // anchor restoration.
  useLayoutEffect(() => {
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) =>
      !remeasuringRef.current &&
      pendingAnchorRef.current === null &&
      (pausedRef.current || !followBottomRef.current) &&
      item.start < (instance.scrollOffset ?? 0);
  }, [virtualizer]);

  useLayoutEffect(() => {
    if (prevApiRef.current === api) {
      return;
    }
    prevApiRef.current = api;
    followBottomRef.current = true;
    lastProgrammaticTopRef.current = null;
    const el = scrollRef.current;
    const currentTop = el ? el.scrollTop : 0;
    lastObservedTopRef.current = currentTop;
    lastWidthRef.current = el && el.clientWidth > 0 ? el.clientWidth : null;
    pendingAnchorRef.current = null;
    layoutKeyRef.current = null;
    pausedRef.current = false;
    virtualizer.scrollOffset = currentTop;
    remeasureVirtualizer();
  }, [api, remeasureVirtualizer, virtualizer]);

  useLayoutEffect(() => {
    if (!hasLogSurface) {
      activeEstimatedRowHeightRef.current = targetEstimatedRowHeight;
      return;
    }
    const prev = layoutKeyRef.current;
    layoutKeyRef.current = { isMobile, includeDate };
    if (
      (prev !== null && (prev.isMobile !== isMobile || prev.includeDate !== includeDate)) ||
      activeEstimatedRowHeightRef.current !== targetEstimatedRowHeight
    ) {
      remeasureVirtualizer();
    }
  }, [api, hasLogSurface, isMobile, includeDate, targetEstimatedRowHeight, remeasureVirtualizer]);

  useEffect(() => {
    if (!hasLogSurface || typeof document === "undefined" || !document.fonts) {
      return;
    }
    const fontSet = document.fonts;
    let cancelled = false;
    const handleFontsLoaded = () => {
      if (!cancelled) {
        remeasureVirtualizer();
      }
    };
    if (typeof fontSet.addEventListener === "function") {
      fontSet.addEventListener("loadingdone", handleFontsLoaded);
    } else if (fontSet.status === "loading" && fontSet.ready) {
      void fontSet.ready.then(handleFontsLoaded);
    }
    return () => {
      cancelled = true;
      if (typeof fontSet.removeEventListener === "function") {
        fontSet.removeEventListener("loadingdone", handleFontsLoaded);
      }
    };
  }, [hasLogSurface, remeasureVirtualizer]);

  useLayoutEffect(() => {
    if (!hasLogSurface) {
      lastObservedTopRef.current = 0;
      lastProgrammaticTopRef.current = null;
      pendingAnchorRef.current = null;
      virtualizer.scrollOffset = 0;
    }
    if (!paused && sourceEntries.length === 0) {
      followBottomRef.current = true;
    }
  }, [hasLogSurface, paused, sourceEntries.length, virtualizer]);

  useLayoutEffect(() => {
    if (!hasLogSurface || paused || !followBottomRef.current) {
      return;
    }
    pendingAnchorRef.current = null;
    scrollToBottomProgrammatically();
  }, [hasLogSurface, paused, filtered, totalSize, scrollToBottomProgrammatically]);

  useLayoutEffect(() => {
    if (!hasLogSurface || (!paused && followBottomRef.current)) {
      if (pendingAnchorRef.current !== null) {
        pendingAnchorRef.current = null;
        if (hasLogSurface) {
          reconcileVirtualizerOffset(scrollRef.current, true);
        }
      }
      return;
    }
    const anchor = pendingAnchorRef.current;
    const el = scrollRef.current;
    if (anchor === null || !el || commitSeqRef.current === anchor.deferredCommitSeq) {
      return;
    }
    const latestTotalSize = virtualizer.getTotalSize();
    const nextItem = virtualizer.measurementsCache[anchor.index];
    if (!nextItem || nextItem.key !== anchor.key) {
      pendingAnchorRef.current = null;
      reconcileVirtualizerOffset(el, true);
      return;
    }
    const nextMaxTop = Math.max(0, latestTotalSize - el.clientHeight);
    const clampedTargetTop = Math.min(
      nextMaxTop,
      Math.max(0, nextItem.start + anchor.offsetWithinItem),
    );
    const currentMaxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    if (clampedTargetTop > currentMaxTop && latestTotalSize > committedTotalSizeRef.current) {
      pendingAnchorRef.current = {
        ...anchor,
        deferredCommitSeq: commitSeqRef.current,
      };
      if (virtualizer.scrollElement === el) {
        virtualizer.scrollOffset = clampedTargetTop;
      }
      setAnchorSyncTick((tick) => tick + 1);
      return;
    }
    pendingAnchorRef.current = null;
    applyProgrammaticScrollTop(el, clampedTargetTop);
    reconcileVirtualizerOffset(el, true);
  }, [
    anchorSyncTick,
    hasLogSurface,
    paused,
    filtered,
    totalSize,
    applyProgrammaticScrollTop,
    reconcileVirtualizerOffset,
    virtualizer,
  ]);

  useEffect(() => {
    if (!hasLogSurface) {
      return;
    }
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const initialWidth = el.clientWidth;
    if (initialWidth > 0) {
      if (lastWidthRef.current !== null && initialWidth !== lastWidthRef.current) {
        lastWidthRef.current = initialWidth;
        remeasureVirtualizer();
      } else {
        lastWidthRef.current = initialWidth;
      }
    }
    const observer = new ResizeObserver(() => {
      const nextWidth = el.clientWidth;
      if (nextWidth > 0) {
        if (lastWidthRef.current !== null && nextWidth !== lastWidthRef.current) {
          lastWidthRef.current = nextWidth;
          remeasureVirtualizer();
        } else {
          lastWidthRef.current = nextWidth;
        }
      }
      if (!pausedRef.current && followBottomRef.current) {
        scrollToBottomProgrammatically();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasLogSurface, remeasureVirtualizer, scrollToBottomProgrammatically]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const currentTop = el.scrollTop;
    const prevTop = lastObservedTopRef.current;
    lastObservedTopRef.current = currentTop;

    if (
      lastProgrammaticTopRef.current !== null &&
      Math.abs(currentTop - lastProgrammaticTopRef.current) <= 2
    ) {
      lastProgrammaticTopRef.current = null;
      return;
    }
    lastProgrammaticTopRef.current = null;
    pendingAnchorRef.current = null;

    const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight;
    if (currentTop < prevTop - 1 && distanceFromBottom > 2) {
      followBottomRef.current = false;
    } else if (distanceFromBottom <= BOTTOM_THRESHOLD_PX && currentTop >= prevTop) {
      followBottomRef.current = true;
    } else if (distanceFromBottom > BOTTOM_THRESHOLD_PX) {
      followBottomRef.current = false;
    }
  };

  const togglePause = () => {
    if (paused) {
      pausedRef.current = false;
      followBottomRef.current = true;
      pendingAnchorRef.current = null;
      setFrozenState(null);
    } else {
      pausedRef.current = true;
      setFrozenState({
        api,
        snapshot: {
          entries: logs.data.entries,
          startedAt: logs.data.startedAt,
        },
      });
    }
  };

  const handleSearchChange = (value: string) => {
    setSearch(value);
    if (!paused) {
      followBottomRef.current = true;
    }
  };

  const handleLevelChange = (value: string) => {
    const nextLevel = Number(value) as LogLevel;
    setLevel(nextLevel === defaultLevel ? null : nextLevel);
    if (!paused) {
      followBottomRef.current = true;
    }
  };

  const logsText = () => filtered.map(({ entry }) => entry.rawText).join("\n");
  const sharingAvailable = canShare();

  const copyLogs = () => {
    void copyText(logsText()).catch(showError);
  };

  const saveLogs = () => {
    const url = URL.createObjectURL(new Blob([logsText()], { type: "text/plain" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = logFileName();
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const shareLogs = () => {
    void shareFile(logFileName(), logsText(), "text/plain").catch(onShareError);
  };

  const clearLogs = () => {
    if (paused) {
      setFrozenState((prev) =>
        prev !== null && prev.api === api
          ? { api, snapshot: { entries: [], startedAt: prev.snapshot.startedAt } }
          : prev,
      );
    } else {
      followBottomRef.current = true;
    }
    void api.clearLogs().catch(showError);
  };

  const levelControl = (
    <Tabs
      value={selectedLevelValue}
      onValueChange={handleLevelChange}
      className={cn(
        "max-w-full overflow-x-auto no-scrollbar rounded-full",
        isPortraitMobile ? "w-full" : "shrink-0",
      )}
    >
      <TabsList aria-label={t("Log Level")} className={cn(isPortraitMobile && "min-w-full")}>
        {levelOptions.map((option) => {
          const included = !awaitingDefaultLevel && option.value <= effectiveLevel;
          return (
            <TabsTrigger
              key={option.value}
              value={String(option.value)}
              className={cn(
                isPortraitMobile ? "flex-1 gap-1 px-2" : "flex-none gap-1.5 px-2.5",
                included
                  ? "text-foreground/90 dark:text-foreground/90"
                  : "text-foreground/45 dark:text-muted-foreground/65",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 shrink-0 rounded-full transition-opacity",
                  option.dotClass,
                  !included && "opacity-35",
                )}
              />
              <span>{option.label}</span>
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );

  const pauseDisabled =
    !paused &&
    (outage !== null ||
      awaitingDefaultLevel ||
      (logs.data.entries.length === 0 && logs.phase === "connecting"));

  const pauseButton = (
    <Button
      type="button"
      variant={paused ? "default" : "outline"}
      disabled={pauseDisabled}
      onClick={togglePause}
      aria-pressed={paused}
      aria-label={paused ? t("Resume scrolling") : t("Pause scrolling")}
      title={paused ? t("Resume scrolling") : t("Pause scrolling")}
      className="shrink-0"
    >
      {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
      <span>{paused ? t("Resume") : t("Pause")}</span>
    </Button>
  );

  const canClearAll = logs.data.entries.length > 0 || sourceEntries.length > 0;

  const clearAllButton = (
    <AlertDialog>
      <AlertDialogTrigger
        disabled={!canClearAll}
        render={
          <Button
            type="button"
            variant="destructive"
            size={isMobile ? "icon" : "default"}
            disabled={!canClearAll}
            aria-label={t("Clear All")}
            title={t("Clear All")}
            className="shrink-0"
          />
        }
      >
        <Trash2 className="size-4" />
        {!isMobile ? <span>{t("Clear All")}</span> : null}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Clear all logs?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("This will clear all current log entries.")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction variant="destructive" onClick={clearLogs}>
            {t("Clear All")}
          </AlertDialogAction>
          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  const overflowMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("More")}
            title={t("More")}
            className="shrink-0"
          />
        }
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem disabled={filtered.length === 0} onClick={copyLogs}>
          <Copy className="size-4" />
          <span>{t("To Clipboard")}</span>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={filtered.length === 0} onClick={saveLogs}>
          <Download className="size-4" />
          <span>{t("To File")}</span>
        </DropdownMenuItem>
        {sharingAvailable ? (
          <DropdownMenuItem disabled={filtered.length === 0} onClick={shareLogs}>
            <Share2 className="size-4" />
            <span>{t("Share")}</span>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  let content: ReactNode;
  if (outage !== null) {
    content = null;
  } else if (awaitingDefaultLevel || (sourceEntries.length === 0 && logs.phase === "connecting")) {
    content = (
      <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-border bg-card">
        <EmptyState icon={<Loader2 className="size-5 animate-spin" />}>
          {t("Loading...")}
        </EmptyState>
      </div>
    );
  } else if (sourceEntries.length === 0) {
    content = (
      <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-border bg-card">
        <EmptyState icon={FileText} title={t("Empty logs")} />
      </div>
    );
  } else if (filtered.length === 0) {
    content = (
      <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-border bg-card">
        <EmptyState
          icon={FileText}
          title={t("No matching logs")}
          action={
            trimmedSearch !== "" || isLevelFiltered ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSearch("");
                  setLevel(null);
                  if (!paused) {
                    followBottomRef.current = true;
                  }
                }}
              >
                {t("Reset")}
              </Button>
            ) : null
          }
        />
      </div>
    );
  } else {
    const virtualItems = virtualizer.getVirtualItems();
    content = (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card">
        <div
          ref={scrollRef}
          tabIndex={0}
          role="log"
          aria-live="off"
          aria-label={t("Logs")}
          onScroll={handleScroll}
          className="min-h-0 flex-1 overflow-y-auto overscroll-none outline-none"
        >
          <div className="relative w-full" style={{ height: `${totalSize}px` }}>
            {virtualItems.map((virtualRow) => {
              const item = filtered[virtualRow.index];
              if (!item) {
                return null;
              }
              const { entry, formattedTime } = item;
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  {isMobile ? (
                    <MobileLogRow
                      entry={entry}
                      formattedTime={formattedTime}
                      highlight={trimmedSearch}
                    />
                  ) : (
                    <DesktopLogRow
                      entry={entry}
                      formattedTime={formattedTime}
                      includeDate={includeDate}
                      highlight={trimmedSearch}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex h-full min-h-0 w-full flex-1 flex-col",
        isLandscapePhone ? "gap-2" : "gap-3",
      )}
    >
      <PageHeader
        title={t("Logs")}
        actions={
          <>
            {pauseButton}
            {clearAllButton}
            {overflowMenu}
          </>
        }
      />

      <PageToolbar
        start={
          <SearchInput
            value={search}
            onChange={handleSearchChange}
            className="w-full"
          />
        }
        end={levelControl}
      />

      <StreamErrorBanner error={outage} className="shrink-0" />

      {content}
    </div>
  );
}

const DesktopLogRow = memo(function DesktopLogRow({
  entry,
  formattedTime,
  includeDate,
  highlight,
}: {
  entry: ParsedLogEntry;
  formattedTime: FormattedLogTimestamp;
  includeDate: boolean;
  highlight: string;
}) {
  return (
    <div
      dir="ltr"
      className={cn(
        "flex min-h-10 items-start gap-2 border-b border-border/40 px-3 pt-2.5 pb-[9px] font-mono transition-colors hover:bg-muted/45",
        rowTintClass(entry.level),
      )}
    >
      <span
        className={cn(
          "inline-flex h-5 shrink-0 items-center text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-mono select-none",
          includeDate ? "min-w-[15ch]" : "min-w-[8ch]",
        )}
        title={formattedTime.full ?? undefined}
      >
        <HighlightText text={formattedTime.short} query={highlight} />
      </span>

      <Badge
        variant="outline"
        className={cn(
          "min-w-[42px] justify-center rounded-md px-1 uppercase tracking-normal",
          levelBadgeClass(entry.level),
        )}
      >
        {entry.levelLabel}
      </Badge>

      <div className="min-w-0 flex-1 text-xs leading-5 break-words whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
        {entry.connectionId ? (
          <Badge
            variant="chip"
            className={cn(
              "max-w-full align-top tabular-mono",
              entry.connectionElapsed ? "me-1" : "me-1.5",
            )}
          >
            <span className="truncate">
              <HighlightText text={entry.connectionId} query={highlight} />
            </span>
          </Badge>
        ) : null}
        {entry.connectionElapsed ? (
          <Badge variant="chip" className="me-1.5 max-w-full align-top tabular-mono">
            <span className="truncate">
              <HighlightText text={entry.connectionElapsed} query={highlight} />
            </span>
          </Badge>
        ) : null}
        {entry.subsystem ? (
          <span className="me-1.5 font-semibold text-foreground/80">
            <HighlightText text={entry.subsystem} query={highlight} />:
          </span>
        ) : null}
        <span>
          <HighlightText text={entry.body} query={highlight} />
        </span>
      </div>
    </div>
  );
});

const MobileLogRow = memo(function MobileLogRow({
  entry,
  formattedTime,
  highlight,
}: {
  entry: ParsedLogEntry;
  formattedTime: FormattedLogTimestamp;
  highlight: string;
}) {
  return (
    <div
      dir="ltr"
      className={cn(
        "flex w-full flex-col gap-1 border-b border-border/40 px-3 pt-2.5 pb-[9px] text-left font-mono select-text",
        rowTintClass(entry.level),
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className="inline-flex h-5 items-center text-[11px] leading-4 whitespace-nowrap text-muted-foreground tabular-mono"
          title={formattedTime.full ?? undefined}
        >
          <HighlightText text={formattedTime.short} query={highlight} />
        </span>
        <Badge
          variant="outline"
          className={cn(
            "min-w-[42px] justify-center rounded-md px-1 uppercase tracking-normal",
            levelBadgeClass(entry.level),
          )}
        >
          {entry.levelLabel}
        </Badge>
        {entry.connectionId ? (
          <Badge variant="chip" className="max-w-full min-w-0 shrink tabular-mono">
            <span className="truncate">
              <HighlightText text={entry.connectionId} query={highlight} />
            </span>
          </Badge>
        ) : null}
        {entry.connectionElapsed ? (
          <Badge variant="chip" className="max-w-full min-w-0 shrink tabular-mono">
            <span className="truncate">
              <HighlightText text={entry.connectionElapsed} query={highlight} />
            </span>
          </Badge>
        ) : null}
      </div>

      <div className="w-full text-xs leading-5 break-words whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
        {entry.subsystem ? (
          <span className="me-1.5 font-semibold text-foreground/80">
            <HighlightText text={entry.subsystem} query={highlight} />:
          </span>
        ) : null}
        <HighlightText text={entry.body} query={highlight} />
      </div>
    </div>
  );
});

function HighlightText({ text, query }: { text: string; query: string }) {
  if (query === "") {
    return text;
  }
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let index = lower.indexOf(q);
  let key = 0;
  while (index !== -1) {
    if (index > cursor) {
      parts.push(text.slice(cursor, index));
    }
    parts.push(<mark key={key++}>{text.slice(index, index + q.length)}</mark>);
    cursor = index + q.length;
    index = lower.indexOf(q, cursor);
  }
  if (parts.length === 0) {
    return text;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return <>{parts}</>;
}
