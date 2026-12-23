import { Code } from "@connectrpc/connect";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type Row,
  type SortingState,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Pause,
  Play,
  X,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type WheelEvent,
} from "react";

import type { ConnectionRow } from "@/api/daemon";
import { formatBytes, formatDurationMs } from "@/api/format";
import { useStream } from "@/api/stream";
import { useApi } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useTick } from "@/app/hooks";
import { useI18n, type MessageKey, type Translate } from "@/app/i18n";
import { useLatestRef } from "@/app/useLatest";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageToolbar } from "@/components/layout/PageToolbar";
import { DATA_ROW_HEIGHT } from "@/components/layout/rowMetrics";
import { SearchInput } from "@/components/shared/SearchInput";
import { StreamStates } from "@/components/shared/StreamBanner";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useViewport } from "@/hooks/useViewport";
import { watchStoredValues } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { ConnectionDetail } from "./connections/ConnectionDetail";
import {
  computeTableColumnWidths,
  connectionDurationMs,
  cycleTableSorting,
  filterConnectionEntries,
  sortConnectionEntries,
  type PreparedConnectionEntry,
} from "./connections/connectionModel";
import {
  areSortingStatesEqual,
  loadConnectionSort,
  loadConnectionStateFilter,
  saveConnectionSort,
  saveConnectionStateFilter,
  type ConnectionSortKey,
  type ConnectionStateFilter,
  type ConnectionTableColumnId,
} from "./connections/connectionPreferences";

const STATE_OPTIONS: readonly {
  value: ConnectionStateFilter;
  label: MessageKey;
  dotClass: string;
}[] = [
  { value: "active", label: "Active", dotClass: "bg-status-good" },
  { value: "closed", label: "Closed", dotClass: "bg-status-bad" },
  { value: "all", label: "All", dotClass: "bg-muted-foreground" },
];

const EMPTY_MESSAGES: Readonly<Record<ConnectionStateFilter, MessageKey>> = {
  active: "No active connections",
  closed: "No closed connections",
  all: "No connections",
};

const COLUMN_LABELS: Readonly<Record<ConnectionTableColumnId, MessageKey>> = {
  status: "Status",
  process: "Process",
  destination: "Destination",
  network: "Type",
  inbound: "Inbound",
  rule: "Matched rule",
  outbound: "Outbound",
  downlinkRate: "Download speed",
  uplinkRate: "Upload speed",
  downlinkTotal: "Download total",
  uplinkTotal: "Upload total",
  duration: "Duration",
};

interface ConnectionColumnMeta {
  align?: "start" | "center" | "end";
}

interface ConnectionsTableMeta {
  now: number;
}

interface FrozenSnapshot {
  rows: Map<string, ConnectionRow>;
  at: number;
}

export function createConnectionColumns(t: Translate): ColumnDef<PreparedConnectionEntry>[] {
  return [
    {
      id: "status",
      enableSorting: false,
      meta: { align: "center" } satisfies ConnectionColumnMeta,
      header: () => <span className="sr-only">{t("Status")}</span>,
      cell: ({ row }) => {
        const active = row.original.row.closedAt === null;
        const label = active ? t("Active") : t("Closed");
        return (
          <span
            className="inline-flex size-full items-center justify-center"
            role="img"
            aria-label={label}
            title={label}
          >
            <span
              className={cn(
                "size-2 rounded-full",
                active ? "bg-status-good" : "bg-status-bad/80",
              )}
            />
          </span>
        );
      },
    },
    {
      id: "process",
      accessorFn: (entry) => entry.fields.process,
      enableSorting: true,
      meta: { align: "start" } satisfies ConnectionColumnMeta,
      header: () => t("Process"),
      cell: ({ row }) => {
        const value = row.original.fields.process;
        return value !== "" ? (
          <span className="truncate text-foreground/90" dir="auto" title={value}>
            {value}
          </span>
        ) : (
          <span className="text-muted-foreground/60" dir="ltr">
            —
          </span>
        );
      },
    },
    {
      id: "destination",
      accessorFn: (entry) => entry.fields.destination,
      enableSorting: true,
      meta: { align: "start" } satisfies ConnectionColumnMeta,
      header: () => t("Destination"),
      cell: ({ row }) => {
        const value = row.original.fields.destination;
        return (
          <span
            className="truncate font-mono text-xs font-semibold text-foreground"
            dir="auto"
            title={value}
          >
            {value}
          </span>
        );
      },
    },
    {
      id: "network",
      accessorFn: (entry) => entry.fields.network,
      enableSorting: true,
      meta: { align: "start" } satisfies ConnectionColumnMeta,
      header: () => t("Type"),
      cell: ({ row }) => {
        const value = row.original.fields.network;
        return value !== "" ? (
          <Badge variant="chip" className="max-w-full" dir="ltr" title={value}>
            <span className="truncate">{value}</span>
          </Badge>
        ) : null;
      },
    },
    {
      id: "inbound",
      accessorFn: (entry) => entry.fields.inbound,
      enableSorting: true,
      meta: { align: "start" } satisfies ConnectionColumnMeta,
      header: () => t("Inbound"),
      cell: ({ row }) => {
        const value = row.original.fields.inbound;
        return value !== "" ? (
          <span className="truncate text-muted-foreground" dir="auto" title={value}>
            {value}
          </span>
        ) : null;
      },
    },
    {
      id: "rule",
      accessorFn: (entry) => entry.fields.rule,
      enableSorting: true,
      meta: { align: "start" } satisfies ConnectionColumnMeta,
      header: () => t("Matched rule"),
      cell: ({ row }) => {
        const value = row.original.fields.rule;
        return value !== "" ? (
          <span className="truncate text-muted-foreground" dir="auto" title={value}>
            {value}
          </span>
        ) : null;
      },
    },
    {
      id: "outbound",
      accessorFn: (entry) => entry.fields.outbound,
      enableSorting: true,
      meta: { align: "start" } satisfies ConnectionColumnMeta,
      header: () => t("Outbound"),
      cell: ({ row }) => {
        const value = row.original.fields.outbound;
        return value !== "" ? (
          <span className="truncate text-foreground/90" dir="auto" title={value}>
            {value}
          </span>
        ) : (
          <span className="text-muted-foreground/60" dir="ltr">
            —
          </span>
        );
      },
    },
    {
      id: "downlinkRate",
      accessorFn: (entry) => entry.row.downlinkRate,
      enableSorting: true,
      meta: { align: "end" } satisfies ConnectionColumnMeta,
      header: () => t("Download speed"),
      cell: ({ row }) => {
        const item = row.original.row;
        if (item.closedAt !== null) {
          return (
            <span className="tabular-mono text-muted-foreground/60" dir="ltr">
              —
            </span>
          );
        }
        return (
          <span
            className={cn(
              "tabular-mono",
              item.downlinkRate > 0 ? "text-foreground" : "text-muted-foreground",
            )}
            dir="ltr"
          >
            {formatBytes(item.downlinkRate)}/s
          </span>
        );
      },
    },
    {
      id: "uplinkRate",
      accessorFn: (entry) => entry.row.uplinkRate,
      enableSorting: true,
      meta: { align: "end" } satisfies ConnectionColumnMeta,
      header: () => t("Upload speed"),
      cell: ({ row }) => {
        const item = row.original.row;
        if (item.closedAt !== null) {
          return (
            <span className="tabular-mono text-muted-foreground/60" dir="ltr">
              —
            </span>
          );
        }
        return (
          <span
            className={cn(
              "tabular-mono",
              item.uplinkRate > 0 ? "text-foreground" : "text-muted-foreground",
            )}
            dir="ltr"
          >
            {formatBytes(item.uplinkRate)}/s
          </span>
        );
      },
    },
    {
      id: "downlinkTotal",
      accessorFn: (entry) => entry.row.downlinkTotal,
      enableSorting: true,
      meta: { align: "end" } satisfies ConnectionColumnMeta,
      header: () => t("Download total"),
      cell: ({ row }) => (
        <span className="tabular-mono text-foreground/90" dir="ltr">
          {formatBytes(row.original.row.downlinkTotal)}
        </span>
      ),
    },
    {
      id: "uplinkTotal",
      accessorFn: (entry) => entry.row.uplinkTotal,
      enableSorting: true,
      meta: { align: "end" } satisfies ConnectionColumnMeta,
      header: () => t("Upload total"),
      cell: ({ row }) => (
        <span className="tabular-mono text-foreground/90" dir="ltr">
          {formatBytes(row.original.row.uplinkTotal)}
        </span>
      ),
    },
    {
      id: "duration",
      accessorFn: (entry) => entry.row.connection.createdAt,
      enableSorting: true,
      meta: { align: "end" } satisfies ConnectionColumnMeta,
      header: () => t("Duration"),
      cell: ({ row, table }) => {
        const meta = table.options.meta as ConnectionsTableMeta;
        const duration = formatDurationMs(connectionDurationMs(row.original.row, meta.now));
        return (
          <span className="tabular-mono text-muted-foreground" dir="ltr">
            {duration}
          </span>
        );
      },
    },
  ];
}

export function ConnectionsView() {
  const api = useApi();
  const { t } = useI18n();
  const { isMobile, isLandscapePhone, isPortraitMobile } = useViewport();
  const connections = useStream(api.connections);

  const [stateFilter, setStateFilter] = useState<ConnectionStateFilter>(loadConnectionStateFilter);
  const [sorting, setSorting] = useState<SortingState>(loadConnectionSort);
  const [search, setSearch] = useState("");
  const [detailState, setDetailState] = useState<{ api: typeof api; row: ConnectionRow } | null>(
    null,
  );
  const [frozenState, setFrozenState] = useState<{
    api: typeof api;
    snapshot: FrozenSnapshot;
  } | null>(null);

  const frozenSnapshot = frozenState?.api === api ? frozenState.snapshot : null;
  const frozen = frozenSnapshot !== null;
  const retainedDetailRow = detailState?.api === api ? detailState.row : null;

  useEffect(
    () =>
      watchStoredValues(() => {
        setStateFilter(loadConnectionStateFilter());
        setSorting((prev) => {
          const next = loadConnectionSort();
          return areSortingStatesEqual(prev, next) ? prev : next;
        });
      }),
    [],
  );

  const displayRowsMap = frozenSnapshot ? frozenSnapshot.rows : connections.data.rows;
  const displayRowsMapRef = useLatestRef(displayRowsMap);
  const liveRowsMapRef = useLatestRef(connections.data.rows);

  const liveCounts = useMemo(() => {
    let active = 0;
    for (const row of connections.data.rows.values()) {
      if (row.closedAt === null) {
        active += 1;
      }
    }
    return { active };
  }, [connections.data.rows]);

  const filteredEntries = useMemo(
    () => filterConnectionEntries(displayRowsMap.values(), stateFilter, search),
    [displayRowsMap, stateFilter, search],
  );

  const hasActiveVisibleRows = useMemo(
    () => filteredEntries.some((entry) => entry.row.closedAt === null),
    [filteredEntries],
  );

  const detailId = retainedDetailRow?.connection.id ?? null;
  const liveDetailRow =
    detailId !== null
      ? (displayRowsMap.get(detailId) ?? connections.data.rows.get(detailId))
      : undefined;
  const detailRow = liveDetailRow ?? retainedDetailRow;

  useEffect(() => {
    if (liveDetailRow === undefined) {
      return;
    }
    setDetailState((prev) => {
      if (
        prev === null ||
        prev.api !== api ||
        prev.row.connection.id !== liveDetailRow.connection.id ||
        prev.row === liveDetailRow
      ) {
        return prev;
      }
      return { api, row: liveDetailRow };
    });
  }, [api, liveDetailRow]);

  const detailRowActive = detailRow !== null && detailRow.closedAt === null;
  const liveNow = useTick(1000, !frozen && (hasActiveVisibleRows || detailRowActive));
  const effectiveNow = frozenSnapshot ? frozenSnapshot.at : liveNow;

  const hasDurationSort = useMemo(
    () => sorting.some((item) => item.id === "duration"),
    [sorting],
  );
  const sortNow = hasDurationSort ? effectiveNow : 0;

  const sortedEntries = useMemo(
    () => sortConnectionEntries(filteredEntries, sorting, sortNow),
    [filteredEntries, sorting, sortNow],
  );

  const handleStateFilterChange = useCallback((value: string) => {
    if (value === "active" || value === "closed" || value === "all") {
      setStateFilter(value);
      saveConnectionStateFilter(value);
    }
  }, []);

  const handleToggleFreeze = useCallback(() => {
    setFrozenState((prev) =>
      prev !== null && prev.api === api
        ? null
        : { api, snapshot: { rows: new Map(connections.data.rows), at: Date.now() } },
    );
  }, [api, connections.data.rows]);

  const handleToggleSort = useCallback((columnId: ConnectionSortKey, multi: boolean) => {
    setSorting((prev) => {
      const next = cycleTableSorting(prev, columnId, multi);
      saveConnectionSort(next);
      return next;
    });
  }, []);

  const handleCloseConnection = useCallback(
    (id: string) => {
      void api.closeConnection(id).then(
        () => {
          const closedAt = Date.now();
          setFrozenState((prev) => {
            if (prev === null || prev.api !== api) {
              return prev;
            }
            const existing = prev.snapshot.rows.get(id);
            if (existing === undefined || existing.closedAt !== null) {
              return prev;
            }
            const nextRows = new Map(prev.snapshot.rows);
            nextRows.set(id, {
              ...existing,
              closedAt,
              uplinkRate: 0,
              downlinkRate: 0,
            });
            return { api, snapshot: { rows: nextRows, at: prev.snapshot.at } };
          });
          setDetailState((prev) =>
            prev !== null &&
            prev.api === api &&
            prev.row.connection.id === id &&
            prev.row.closedAt === null
              ? {
                  api,
                  row: {
                    ...prev.row,
                    closedAt,
                    uplinkRate: 0,
                    downlinkRate: 0,
                  },
                }
              : prev,
          );
        },
        showError,
      );
    },
    [api],
  );

  const handleCloseAll = useCallback(() => {
    void api.closeAllConnections().then(
      () => {
        const closedAt = Date.now();
        setFrozenState((prev) => {
          if (prev === null || prev.api !== api) {
            return prev;
          }
          const nextRows = new Map<string, ConnectionRow>();
          let changed = false;
          for (const [id, row] of prev.snapshot.rows) {
            if (row.closedAt === null) {
              nextRows.set(id, {
                ...row,
                closedAt,
                uplinkRate: 0,
                downlinkRate: 0,
              });
              changed = true;
            } else {
              nextRows.set(id, row);
            }
          }
          return changed
            ? { api, snapshot: { rows: nextRows, at: prev.snapshot.at } }
            : prev;
        });
        setDetailState((prev) =>
          prev !== null && prev.api === api && prev.row.closedAt === null
            ? {
                api,
                row: {
                  ...prev.row,
                  closedAt,
                  uplinkRate: 0,
                  downlinkRate: 0,
                },
              }
            : prev,
        );
      },
      showError,
    );
  }, [api]);

  const handleOpenDetail = useCallback(
    (id: string) => {
      const target = displayRowsMapRef.current.get(id) ?? liveRowsMapRef.current.get(id);
      if (target !== undefined) {
        setDetailState({ api, row: target });
      }
    },
    [api, displayRowsMapRef, liveRowsMapRef],
  );

  const handleCloseDetail = useCallback(() => {
    setDetailState(null);
  }, []);

  const canCloseAll = connections.phase === "active" && liveCounts.active > 0;
  const pauseDisabled = !frozen && (!connections.data.loaded || connections.phase === "error");

  return (
    <div
      className={cn(
        "flex h-full min-h-0 w-full flex-1 flex-col",
        isLandscapePhone ? "gap-2" : "gap-3",
      )}
    >
      <PageHeader
        title={t("Connections")}
        actions={
          <>
            <Button
              type="button"
              variant={frozen ? "default" : "outline"}
              disabled={pauseDisabled}
              aria-pressed={frozen}
              onClick={handleToggleFreeze}
            >
              {frozen ? <Play className="size-4" /> : <Pause className="size-4" />}
              <span>{frozen ? t("Resume") : t("Pause")}</span>
            </Button>

            <AlertDialog>
              <AlertDialogTrigger
                disabled={!canCloseAll}
                render={
                  <Button
                    type="button"
                    variant="destructive"
                    size={isMobile ? "icon" : "default"}
                    disabled={!canCloseAll}
                    aria-label={t("Close All")}
                    title={t("Close All")}
                  />
                }
              >
                <X className="size-4" />
                {!isMobile ? <span>{t("Close All")}</span> : null}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("Close all active connections?")}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("This will terminate all {count} active connections.", {
                      count: liveCounts.active,
                    })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogAction variant="destructive" onClick={handleCloseAll}>
                    {t("Close All")}
                  </AlertDialogAction>
                  <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        }
      />

      <PageToolbar
        start={
          <SearchInput
            value={search}
            onChange={setSearch}
            className="w-full"
          />
        }
        end={
          <Tabs
            value={stateFilter}
            onValueChange={handleStateFilterChange}
            className="min-w-0 flex-auto overflow-x-auto no-scrollbar rounded-full"
          >
            <TabsList aria-label={t("Status")} className="min-w-full">
              {STATE_OPTIONS.map((option) => (
                <TabsTrigger
                  key={option.value}
                  value={option.value}
                  className={isPortraitMobile ? "flex-1 px-2.5" : "flex-auto"}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full opacity-55 transition-opacity group-hover/tabs-trigger:opacity-100 group-data-active/tabs-trigger:opacity-100",
                      option.dotClass,
                    )}
                  />
                  <span>{t(option.label)}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        }
      />

      {/* Stream / empty / Clash API error states */}
      <StreamStates
        snapshot={connections}
        loaded={connections.data.loaded || frozen}
        empty={sortedEntries.length === 0}
        emptyIcon={ArrowUpDown}
        emptyMessage={t(
          search.trim() !== "" ? "No matching connections" : EMPTY_MESSAGES[stateFilter],
        )}
        emptyDescription={
          connections.errorCode === Code.Unimplemented && connections.phase === "error"
            ? t("Connection tracking requires the Clash API to be configured in the running instance.")
            : undefined
        }
      />

      {connections.errorCode === Code.Unimplemented &&
      connections.phase === "error" &&
      !connections.data.loaded &&
      !frozen ? (
        <p className="px-1 text-center text-xs text-muted-foreground">
          {t("Connection tracking requires the Clash API to be configured in the running instance.")}
        </p>
      ) : null}

      {/* Virtualized connections table */}
      {sortedEntries.length > 0 ? (
        <ConnectionsVirtualTable
          entries={sortedEntries}
          sorting={sorting}
          selectedId={detailRow?.connection.id ?? null}
          now={effectiveNow}
          isMobile={isMobile}
          onToggleSort={handleToggleSort}
          onOpen={handleOpenDetail}
        />
      ) : null}

      {/* Connection Detail Dialog */}
      <ConnectionDetail
        row={detailRow}
        now={effectiveNow}
        onClose={handleCloseDetail}
        onCloseConnection={handleCloseConnection}
      />
    </div>
  );
}

interface ConnectionsVirtualTableProps {
  entries: readonly PreparedConnectionEntry[];
  sorting: SortingState;
  selectedId: string | null;
  now: number;
  isMobile: boolean;
  onToggleSort: (columnId: ConnectionSortKey, multi: boolean) => void;
  onOpen: (id: string) => void;
}

const TABLE_ROW_HEIGHT = DATA_ROW_HEIGHT;

const SUPPORTS_SCROLL_TIMELINE =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("timeline-scope", "--connections-scroll-x") &&
  CSS.supports("scroll-timeline-name", "--connections-scroll-x") &&
  CSS.supports("animation-timeline", "--connections-scroll-x");

function ConnectionsVirtualTable({
  entries,
  sorting,
  selectedId,
  now,
  isMobile,
  onToggleSort,
  onOpen,
}: ConnectionsVirtualTableProps) {
  const { t } = useI18n();
  const headerTrackRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const [scrollbarWidth, setScrollbarWidth] = useState<number>(0);
  const [maxScrollX, setMaxScrollX] = useState<number>(0);

  const columns = useMemo(() => createConnectionColumns(t), [t]);
  const tableData = useMemo(() => entries as PreparedConnectionEntry[], [entries]);
  const tableMeta = useMemo<ConnectionsTableMeta>(() => ({ now }), [now]);

  const table = useReactTable({
    data: tableData,
    columns,
    state: {
      sorting,
    },
    manualSorting: true,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (entry) => entry.row.connection.id,
    meta: tableMeta,
  });

  const layout = useMemo(
    () => computeTableColumnWidths(containerWidth, isMobile),
    [containerWidth, isMobile],
  );

  const applyFallbackHeaderTransform = useCallback(() => {
    const body = scrollRef.current;
    const track = headerTrackRef.current;
    if (!body || !track) {
      return;
    }
    track.style.transform = `translate3d(${-body.scrollLeft}px, 0, 0)`;
  }, []);

  const syncContainerMetrics = useCallback(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    const nextWidth = Math.floor(element.clientWidth);
    const nextScrollbarWidth = Math.max(0, element.offsetWidth - element.clientWidth);
    const nextMaxScrollX = Math.max(0, element.scrollWidth - element.clientWidth);
    setContainerWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    setScrollbarWidth((prev) => (prev === nextScrollbarWidth ? prev : nextScrollbarWidth));
    setMaxScrollX((prev) => (prev === nextMaxScrollX ? prev : nextMaxScrollX));
    if (!SUPPORTS_SCROLL_TIMELINE) {
      applyFallbackHeaderTransform();
    }
  }, [applyFallbackHeaderTransform]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    syncContainerMetrics();
    const observer = new ResizeObserver(syncContainerMetrics);
    observer.observe(element);
    return () => observer.disconnect();
  }, [syncContainerMetrics]);

  const tableRows = table.getRowModel().rows;

  useLayoutEffect(() => {
    syncContainerMetrics();
  }, [layout.totalWidth, tableRows.length, syncContainerMetrics]);

  useEffect(() => {
    if (SUPPORTS_SCROLL_TIMELINE) {
      return;
    }
    const body = scrollRef.current;
    if (!body) {
      return;
    }
    let rafId: number | null = null;
    const onScroll = () => {
      if (rafId !== null) {
        return;
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        applyFallbackHeaderTransform();
      });
    };
    applyFallbackHeaderTransform();
    body.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      body.removeEventListener("scroll", onScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [applyFallbackHeaderTransform]);

  const handleHeaderWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const body = scrollRef.current;
    if (!body || event.deltaX === 0) {
      return;
    }
    body.scrollLeft += event.deltaX;
  }, []);

  const handleColumnHeaderFocus = useCallback((event: FocusEvent<HTMLButtonElement>) => {
    const body = scrollRef.current;
    if (!body) {
      return;
    }
    const bodyRect = body.getBoundingClientRect();
    const cellRect = event.currentTarget.getBoundingClientRect();
    if (cellRect.left < bodyRect.left) {
      body.scrollLeft += cellRect.left - bodyRect.left;
    } else if (cellRect.right > bodyRect.right) {
      body.scrollLeft += cellRect.right - bodyRect.right;
    }
  }, []);

  const virtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TABLE_ROW_HEIGHT,
    overscan: 10,
    getItemKey: (index) => tableRows[index].id,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const headerGroup = table.getHeaderGroups()[0];
  const isMultiSort = sorting.length > 1;

  const headerTrackStyle: CSSProperties & { "--connections-scroll-x-max": string } = {
    width: layout.totalWidth,
    minWidth: "100%",
    "--connections-scroll-x-max": `${maxScrollX}px`,
  };

  return (
    <div
      role="table"
      aria-label={t("Connections")}
      aria-rowcount={tableRows.length + 1}
      className="connections-table relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card"
    >
      {/* Docked Header */}
      <div
        role="presentation"
        onWheel={handleHeaderWheel}
        className="shrink-0 border-b border-border/70 bg-muted/80"
        style={scrollbarWidth > 0 ? { paddingInlineEnd: scrollbarWidth } : undefined}
      >
        <div role="presentation" className="overflow-hidden">
          <div
            ref={headerTrackRef}
            role="rowgroup"
            className="connections-table-header-track flex"
            style={headerTrackStyle}
          >
            <div role="row" aria-rowindex={1} className="flex w-full items-stretch">
              {headerGroup.headers.map((header) => {
                const columnId = header.column.id as ConnectionTableColumnId;
                const width = layout.widths[columnId];
                const meta = header.column.columnDef.meta as ConnectionColumnMeta | undefined;
                const align = meta?.align ?? "start";
                const canSort = header.column.getCanSort();
                const sorted = header.column.getIsSorted();
                const sortIndex = header.column.getSortIndex();
                const label = t(COLUMN_LABELS[columnId]);

                if (!canSort) {
                  return (
                    <div
                      key={header.id}
                      role="columnheader"
                      style={{ width, minWidth: width, maxWidth: width }}
                      className={cn(
                        "flex h-9 shrink-0 items-center text-xs font-normal text-muted-foreground",
                        align === "end"
                          ? "justify-end px-2.5 text-end"
                          : align === "center"
                            ? "justify-center px-1"
                            : "justify-start px-2.5 text-start",
                      )}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </div>
                  );
                }

                const sortIcon =
                  sorted === "asc" ? (
                    <ArrowUp className="size-3 shrink-0 text-primary" aria-hidden="true" />
                  ) : sorted === "desc" ? (
                    <ArrowDown className="size-3 shrink-0 text-primary" aria-hidden="true" />
                  ) : (
                    <ArrowUpDown
                      className="hidden size-3 shrink-0 opacity-50 [@media(hover:hover)]:group-hover/col:inline-block group-focus-visible/col:inline-block"
                      aria-hidden="true"
                    />
                  );

                const sortBadge =
                  isMultiSort && sorted !== false && sortIndex >= 0 ? (
                    <span
                      className="tabular-mono inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary"
                      aria-hidden="true"
                    >
                      {sortIndex + 1}
                    </span>
                  ) : null;

                return (
                  <div
                    key={header.id}
                    role="columnheader"
                    aria-sort={
                      sorted === "asc"
                        ? "ascending"
                        : sorted === "desc"
                          ? "descending"
                          : "none"
                    }
                    style={{ width, minWidth: width, maxWidth: width }}
                    className="flex h-9 shrink-0 items-stretch"
                  >
                    <button
                      type="button"
                      title={label}
                      onFocus={handleColumnHeaderFocus}
                      onClick={(event) =>
                        onToggleSort(columnId as ConnectionSortKey, event.shiftKey)
                      }
                      className={cn(
                        "group/col flex w-full cursor-pointer items-center gap-1 px-2.5 text-xs transition-colors select-none hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
                        align === "end" ? "justify-end text-end" : "justify-start text-start",
                        sorted !== false
                          ? "font-semibold text-foreground"
                          : "font-normal text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {align === "end" ? (
                        <>
                          {sortBadge}
                          {sortIcon}
                          <span className="truncate">
                            {flexRender(header.column.columnDef.header, header.getContext())}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="truncate">
                            {flexRender(header.column.columnDef.header, header.getContext())}
                          </span>
                          {sortIcon}
                          {sortBadge}
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Scrollable Virtualized Rows */}
      <div
        ref={scrollRef}
        role="presentation"
        className="connections-table-body relative min-h-0 flex-1 overflow-auto overscroll-none"
      >
        <div
          role="rowgroup"
          className="relative bg-card"
          style={{
            width: layout.totalWidth,
            minWidth: "100%",
            height: virtualizer.getTotalSize(),
          }}
        >
          {virtualItems.map((virtualRow) => {
            const tableRow = tableRows[virtualRow.index];
            const isSelected = tableRow.id === selectedId;
            const rowNow = tableRow.original.row.closedAt === null ? now : 0;
            return (
              <ConnectionVirtualRow
                key={tableRow.id}
                tableRow={tableRow}
                columns={columns}
                widths={layout.widths}
                selected={isSelected}
                rowNow={rowNow}
                start={virtualRow.start}
                size={virtualRow.size}
                rowIndex={virtualRow.index + 2}
                onOpen={onOpen}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface ConnectionVirtualRowProps {
  tableRow: Row<PreparedConnectionEntry>;
  columns: readonly ColumnDef<PreparedConnectionEntry>[];
  widths: Readonly<Record<ConnectionTableColumnId, number>>;
  selected: boolean;
  rowNow: number;
  start: number;
  size: number;
  rowIndex: number;
  onOpen: (id: string) => void;
}

function areConnectionVirtualRowPropsEqual(
  prev: ConnectionVirtualRowProps,
  next: ConnectionVirtualRowProps,
): boolean {
  return (
    prev.tableRow.original === next.tableRow.original &&
    prev.columns === next.columns &&
    prev.widths === next.widths &&
    prev.selected === next.selected &&
    prev.rowNow === next.rowNow &&
    prev.start === next.start &&
    prev.size === next.size &&
    prev.rowIndex === next.rowIndex &&
    prev.onOpen === next.onOpen
  );
}

const ConnectionVirtualRow = memo(function ConnectionVirtualRow(
  props: ConnectionVirtualRowProps,
) {
  const { tableRow, widths, selected, start, size, rowIndex, onOpen } = props;
  const handleClick = () => {
    const selection = window.getSelection();
    if (selection !== null && !selection.isCollapsed && selection.toString() !== "") {
      return;
    }
    onOpen(tableRow.id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(tableRow.id);
    }
  };

  return (
    <div
      role="row"
      aria-rowindex={rowIndex}
      aria-selected={selected}
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      style={{
        position: "absolute",
        top: 0,
        insetInlineStart: 0,
        width: "100%",
        height: size,
        transform: `translateY(${start}px)`,
      }}
      className={cn(
        "flex cursor-pointer items-center border-b border-border/40 text-xs transition-colors select-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
        selected
          ? "bg-primary/10 hover:bg-primary/14 dark:bg-primary/15 dark:hover:bg-primary/20"
          : "hover:bg-muted/50 focus-visible:bg-muted/60",
      )}
    >
      {tableRow.getVisibleCells().map((cell) => {
        const columnId = cell.column.id as ConnectionTableColumnId;
        const width = widths[columnId];
        const meta = cell.column.columnDef.meta as ConnectionColumnMeta | undefined;
        const align = meta?.align ?? "start";

        return (
          <div
            key={cell.id}
            role="cell"
            style={{ width, minWidth: width, maxWidth: width }}
            className={cn(
              "flex h-full shrink-0 items-center overflow-hidden",
              columnId === "status" ? "justify-center px-1" : "px-2.5",
              align === "end" && "justify-end",
              align === "center" && "justify-center",
            )}
          >
            {flexRender(cell.column.columnDef.cell, cell.getContext())}
          </div>
        );
      })}
    </div>
  );
}, areConnectionVirtualRowPropsEqual);
