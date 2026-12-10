import { Code } from "@connectrpc/connect";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { ConnectionRow } from "../api/daemon";
import { formatBytes, formatDateTime, formatDurationMs } from "../api/format";
import { useStream } from "../api/stream";
import {
  loadConnectionSort,
  loadConnectionStateFilter,
  saveConnectionSort,
  saveConnectionStateFilter,
  type ConnectionSort,
  type ConnectionSortKey,
  type ConnectionStateFilter,
} from "../app/connectionPreferences";
import { useApi, useIsMobile } from "../app/context";
import { showError } from "../app/errorStore";
import { useI18n, type MessageKey } from "../app/i18n";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/PageHeader";
import { StreamStates } from "../components/StreamBanner";
import {
  Badge,
  Button,
  DataLine,
  DetailSection,
  DetailShell,
  IconButton,
  MenuItem,
  OthersMenu,
  SearchInput,
  StateDot,
  SubMenu,
} from "../components/ui";
import type { ProcessInfo } from "../gen/daemon/started_service_pb";
import { cx } from "../lib/cx";
import { watchStoredValues } from "../lib/storage";
import {
  computeTableColumnWidths,
  connectionDurationMs,
  cycleConnectionSort,
  filterConnectionEntries,
  getAvailableSortKeys,
  resolveConnectionViewMode,
  resolveEffectiveSort,
  resolveMeasuredContainerWidth,
  sortConnectionEntries,
  TABLE_FALLBACK_VIEWPORT_WIDTH,
  type ConnectionFields,
  type ConnectionTableColumnId,
  type MeasuredContainerWidth,
  type PreparedConnectionEntry,
} from "./connectionModel";
import styles from "./ConnectionsView.module.css";

const MAX_VISIBLE_CONNECTIONS = 500;

const STATE_OPTIONS: { value: ConnectionStateFilter; label: MessageKey }[] = [
  { value: "active", label: "Active" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

const EMPTY_MESSAGES: Record<ConnectionStateFilter, MessageKey> = {
  active: "No active connections",
  closed: "No closed connections",
  all: "No connections",
};

const SORT_LABELS: Record<ConnectionSortKey, MessageKey> = {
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

interface TableColumn {
  key: ConnectionSortKey;
  label: MessageKey;
  alignEnd?: boolean;
}

const TABLE_COLUMNS: readonly TableColumn[] = [
  { key: "process", label: "Process" },
  { key: "destination", label: "Destination" },
  { key: "network", label: "Type" },
  { key: "inbound", label: "Inbound" },
  { key: "rule", label: "Matched rule" },
  { key: "outbound", label: "Outbound" },
  { key: "downlinkRate", label: "Download speed", alignEnd: true },
  { key: "uplinkRate", label: "Upload speed", alignEnd: true },
  { key: "downlinkTotal", label: "Download total", alignEnd: true },
  { key: "uplinkTotal", label: "Upload total", alignEnd: true },
  { key: "duration", label: "Duration", alignEnd: true },
];

const TABLE_COLUMN_IDS: readonly ConnectionTableColumnId[] = [
  "status",
  ...TABLE_COLUMNS.map((column) => column.key),
];

function measureSubpixelInnerWidth(element: HTMLElement): number {
  const computed = getComputedStyle(element);
  const borderWidth =
    (Number.parseFloat(computed.borderLeftWidth) || 0) +
    (Number.parseFloat(computed.borderRightWidth) || 0);
  const scrollbarWidth = Math.max(0, element.offsetWidth - borderWidth - element.clientWidth);
  return Math.floor(
    Math.max(0, element.getBoundingClientRect().width - borderWidth - scrollbarWidth),
  );
}

function useTick(enabled: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useLayoutEffect(() => {
    if (!enabled) {
      return;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [enabled, intervalMs]);
  return now;
}

export function ConnectionsView() {
  const api = useApi();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const connections = useStream(api.connections);
  const [stateFilter, setStateFilter] = useState<ConnectionStateFilter>(loadConnectionStateFilter);
  const [sort, setSort] = useState<ConnectionSort | null>(loadConnectionSort);
  const [search, setSearch] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<MeasuredContainerWidth | null>(null);

  useLayoutEffect(() => {
    const element = layoutRef.current;
    if (!element) {
      return;
    }
    const updateWidth = (nextWidth: number) => {
      setMeasured((prev) =>
        prev !== null && prev.width === nextWidth && prev.isMobile === isMobile
          ? prev
          : { width: nextWidth, isMobile },
      );
    };
    updateWidth(Math.floor(element.getBoundingClientRect().width));
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      const inlineSize =
        entry.contentBoxSize?.[0]?.inlineSize ?? element.getBoundingClientRect().width;
      updateWidth(Math.floor(inlineSize));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [isMobile]);

  useEffect(
    () =>
      watchStoredValues(() => {
        setStateFilter(loadConnectionStateFilter());
        setSort((prev) => {
          const next = loadConnectionSort();
          if (prev?.key === next?.key && prev?.direction === next?.direction) {
            return prev;
          }
          return next;
        });
      }),
    [],
  );

  const viewportWidth =
    typeof window !== "undefined" ? window.innerWidth : TABLE_FALLBACK_VIEWPORT_WIDTH;
  const containerWidth = resolveMeasuredContainerWidth(measured, isMobile);
  const viewMode = resolveConnectionViewMode({ isMobile, containerWidth, viewportWidth });

  const availableSortKeys = useMemo(
    () => getAvailableSortKeys(viewMode, stateFilter),
    [viewMode, stateFilter],
  );
  const effectiveSort = useMemo(
    () => resolveEffectiveSort(sort, availableSortKeys),
    [sort, availableSortKeys],
  );

  const hasAnyActive = useMemo(() => {
    for (const row of connections.data.rows.values()) {
      if (row.closedAt === null) {
        return true;
      }
    }
    return false;
  }, [connections.data.rows]);

  const filteredEntries = useMemo(
    () => filterConnectionEntries(connections.data.rows.values(), stateFilter, search),
    [connections.data.rows, stateFilter, search],
  );

  const hasVisibleActive = useMemo(
    () => filteredEntries.some((entry) => entry.row.closedAt === null),
    [filteredEntries],
  );

  const now = useTick(viewMode === "table" && hasVisibleActive);
  const sortNow = effectiveSort?.key === "duration" ? now : 0;

  const entries = useMemo(
    () => sortConnectionEntries(filteredEntries, effectiveSort, sortNow),
    [filteredEntries, effectiveSort, sortNow],
  );

  const visibleEntries = useMemo(
    () => (entries.length > MAX_VISIBLE_CONNECTIONS ? entries.slice(0, MAX_VISIBLE_CONNECTIONS) : entries),
    [entries],
  );

  const handleToggleSort = (key: ConnectionSortKey) => {
    const nextSort = cycleConnectionSort(effectiveSort, key);
    setSort(nextSort);
    saveConnectionSort(nextSort);
  };

  const detailRow = detailId !== null ? (connections.data.rows.get(detailId) ?? null) : null;
  const detailActive = detailRow?.closedAt === null;

  return (
    <div className={viewMode === "table" ? cx("page", styles.tablePage) : "page"}>
      <PageHeader
        title={t("Connections")}
        actions={
          <>
            <IconButton
              danger
              disabled={connections.phase !== "active" || !hasAnyActive}
              title={t("Close All Connections")}
              aria-label={t("Close All Connections")}
              onClick={() => {
                void api.closeAllConnections().catch(showError);
              }}
            >
              <Icon name="close" />
            </IconButton>
            <OthersMenu>
              <SubMenu label={t("State")} icon="filter_list">
                {STATE_OPTIONS.map((option) => (
                  <MenuItem
                    key={option.value}
                    checked={stateFilter === option.value}
                    onSelect={() => {
                      setStateFilter(option.value);
                      saveConnectionStateFilter(option.value);
                    }}
                  >
                    {t(option.label)}
                  </MenuItem>
                ))}
              </SubMenu>
              <SubMenu label={t("Sort By")} icon="sort">
                {availableSortKeys.map((key) => {
                  const direction = effectiveSort?.key === key ? effectiveSort.direction : null;
                  const label = t(SORT_LABELS[key]);
                  const ariaLabel =
                    direction === "asc"
                      ? `${label}, ${t("Ascending")}`
                      : direction === "desc"
                        ? `${label}, ${t("Descending")}`
                        : undefined;
                  return (
                    <MenuItem
                      key={key}
                      keepOpen
                      aria-label={ariaLabel}
                      icon={
                        direction === "asc"
                          ? "arrow_upward"
                          : direction === "desc"
                            ? "arrow_downward"
                            : undefined
                      }
                      onSelect={() => handleToggleSort(key)}
                    >
                      {label}
                    </MenuItem>
                  );
                })}
              </SubMenu>
            </OthersMenu>
          </>
        }
      />
      <div className="field">
        <SearchInput value={search} onChange={setSearch} />
      </div>
      <div className={styles.viewContainer} ref={layoutRef}>
        <StreamStates
          snapshot={connections}
          loaded={connections.data.loaded}
          empty={entries.length === 0}
          emptyIcon="swap_vert"
          emptyMessage={t(search.trim() !== "" ? "No matching connections" : EMPTY_MESSAGES[stateFilter])}
        />
        {connections.errorCode === Code.Unimplemented && connections.phase === "error" && (
          <div className={cx("hint", styles.clashHint)}>
            {t("Connection tracking requires the Clash API to be configured in the running instance.")}
          </div>
        )}
        {visibleEntries.length > 0 &&
          (viewMode === "card" ? (
            <div className={styles.cardList}>
              {visibleEntries.map((entry) => (
                <ConnectionCard
                  key={entry.row.connection.id}
                  row={entry.row}
                  fields={entry.fields}
                  selected={entry.row.connection.id === detailId}
                  onOpen={setDetailId}
                />
              ))}
            </div>
          ) : (
            <ConnectionsTable
              entries={visibleEntries}
              sort={effectiveSort}
              selectedId={detailId}
              fallbackWidth={containerWidth !== null ? Math.max(0, containerWidth - 2) : null}
              now={now}
              onToggleSort={handleToggleSort}
              onOpen={setDetailId}
            />
          ))}
        {entries.length > MAX_VISIBLE_CONNECTIONS && (
          <div className={cx("hint", styles.limitHint)}>
            {t("Showing first {limit} of {count} connections", {
              limit: MAX_VISIBLE_CONNECTIONS,
              count: entries.length,
            })}
          </div>
        )}
      </div>
      <DetailShell
        open={detailRow !== null}
        backLabel={t("Connections")}
        title={t("Connection")}
        accessory={
          detailRow && (
            <Badge tone={detailActive ? "good" : "danger"}>
              {detailActive ? t("Active") : t("Closed")}
            </Badge>
          )
        }
        onClose={() => setDetailId(null)}
      >
        {detailRow && (
          <ConnectionDetailBody
            key={detailRow.connection.id}
            row={detailRow}
            onClose={() => setDetailId(null)}
          />
        )}
      </DetailShell>
    </div>
  );
}

const ConnectionCard = memo(function ConnectionCard(props: {
  row: ConnectionRow;
  fields: ConnectionFields;
  selected: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const { row, fields } = props;
  const active = row.closedAt === null;
  const downloadText = active ? `${formatBytes(row.downlinkRate)}/s` : formatBytes(row.downlinkTotal);
  const uploadText = active ? `${formatBytes(row.uplinkRate)}/s` : formatBytes(row.uplinkTotal);

  return (
    <button
      type="button"
      className={cx(styles.connectionCard, props.selected && styles.selected)}
      aria-expanded={props.selected}
      onClick={() => props.onOpen(row.connection.id)}
    >
      <div className={styles.cardMain}>
        <span className={styles.destination} dir="auto" title={fields.destination}>
          {fields.destination}
        </span>
        <div className={styles.cardMeta}>
          <span
            className={cx(styles.metaNetwork, fields.network === "" && styles.mutedCell)}
            title={fields.network || undefined}
          >
            {fields.network || "—"}
          </span>
          <span className={styles.metaSlash} aria-hidden="true">
            /
          </span>
          <span
            className={cx(styles.metaOutbound, fields.outbound === "" && styles.mutedCell)}
            dir="auto"
            title={fields.outbound || undefined}
          >
            {fields.outbound || "—"}
          </span>
          <span className={styles.metaGap} aria-hidden="true" />
          <span className={styles.metaDownload} title={`↓ ${downloadText}`}>
            ↓ {downloadText}
          </span>
          <span className={styles.metaUploadSlot}>
            <span className={styles.metaUploadInner}>
              <span className={styles.metaGap} aria-hidden="true" />
              <span className={styles.metaUpload} title={`↑ ${uploadText}`}>
                ↑ {uploadText}
              </span>
            </span>
          </span>
        </div>
      </div>
      <Badge tone={active ? "good" : "danger"}>{active ? t("Active") : t("Closed")}</Badge>
    </button>
  );
});

function ConnectionsTable(props: {
  entries: readonly PreparedConnectionEntry[];
  sort: ConnectionSort | null;
  selectedId: string | null;
  fallbackWidth: number | null;
  now: number;
  onToggleSort: (key: ConnectionSortKey) => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const [wrapWidth, setWrapWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = tableWrapRef.current;
    if (!element) {
      return;
    }
    const updateWidth = (nextWidth: number) => {
      setWrapWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    };
    updateWidth(measureSubpixelInnerWidth(element));
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      const inlineSize = entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
      updateWidth(Math.floor(inlineSize));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const effectiveWidth =
    wrapWidth !== null && wrapWidth > 0 ? wrapWidth : (props.fallbackWidth ?? 0);
  const layout = useMemo(() => computeTableColumnWidths(effectiveWidth), [effectiveWidth]);

  return (
    <div className={styles.tableWrap} ref={tableWrapRef}>
      <table
        className={styles.connectionsTable}
        style={{ width: layout.totalWidth }}
        aria-label={t("Connections")}
      >
        <colgroup>
          {TABLE_COLUMN_IDS.map((id) => (
            <col key={id} style={{ width: layout.widths[id] }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={styles.statusCol}>
              <span className={styles.srOnly}>{t("Status")}</span>
            </th>
            {TABLE_COLUMNS.map((column) => {
              const direction = props.sort?.key === column.key ? props.sort.direction : null;
              const sortIcon =
                direction === "asc"
                  ? "arrow_upward"
                  : direction === "desc"
                    ? "arrow_downward"
                    : null;
              const label = t(column.label);
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={
                    direction === "asc"
                      ? "ascending"
                      : direction === "desc"
                        ? "descending"
                        : "none"
                  }
                >
                  <button
                    type="button"
                    className={cx(
                      styles.sortButton,
                      column.alignEnd && styles.sortButtonEnd,
                      direction !== null && styles.sorted,
                    )}
                    title={label}
                    onClick={() => props.onToggleSort(column.key)}
                  >
                    {column.alignEnd && (
                      <span className={styles.sortIcon} aria-hidden="true">
                        {sortIcon !== null && <Icon name={sortIcon} size={12} />}
                      </span>
                    )}
                    <span className={styles.sortLabel}>{label}</span>
                    {!column.alignEnd && (
                      <span className={styles.sortIcon} aria-hidden="true">
                        {sortIcon !== null && <Icon name={sortIcon} size={12} />}
                      </span>
                    )}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {props.entries.map((entry) => (
            <ConnectionTableRow
              key={entry.row.connection.id}
              row={entry.row}
              fields={entry.fields}
              selected={entry.row.connection.id === props.selectedId}
              now={entry.row.closedAt === null ? props.now : 0}
              onOpen={props.onOpen}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ConnectionTableRow = memo(function ConnectionTableRow(props: {
  row: ConnectionRow;
  fields: ConnectionFields;
  selected: boolean;
  now: number;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const { row, fields } = props;
  const active = row.closedAt === null;
  const statusLabel = active ? t("Active") : t("Closed");
  const duration = formatDurationMs(connectionDurationMs(row, props.now));

  return (
    <tr
      className={cx(styles.connectionRow, props.selected && styles.selected)}
      tabIndex={0}
      aria-current={props.selected ? "true" : undefined}
      onClick={() => {
        const selection = window.getSelection();
        if (selection !== null && !selection.isCollapsed && selection.toString() !== "") {
          return;
        }
        props.onOpen(row.connection.id);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          props.onOpen(row.connection.id);
        }
      }}
    >
      <td className={styles.statusCol}>
        <span
          className={styles.statusCell}
          role="img"
          aria-label={statusLabel}
          title={statusLabel}
        >
          <StateDot tone={active ? "good" : "bad"} />
        </span>
      </td>
      <td>
        {fields.process !== "" && (
          <span className={styles.cellText} dir="auto" title={fields.process}>
            {fields.process}
          </span>
        )}
      </td>
      <td>
        <span
          className={cx(styles.cellText, styles.destinationText)}
          dir="auto"
          title={fields.destination}
        >
          {fields.destination}
        </span>
      </td>
      <td>
        {fields.network !== "" && (
          <span className={styles.cellText} dir="auto" title={fields.network}>
            {fields.network}
          </span>
        )}
      </td>
      <td>
        {fields.inbound !== "" && (
          <span className={styles.cellText} dir="auto" title={fields.inbound}>
            {fields.inbound}
          </span>
        )}
      </td>
      <td>
        {fields.rule !== "" && (
          <span className={styles.cellText} dir="auto" title={fields.rule}>
            {fields.rule}
          </span>
        )}
      </td>
      <td>
        {fields.outbound !== "" && (
          <span className={styles.cellText} dir="auto" title={fields.outbound}>
            {fields.outbound}
          </span>
        )}
      </td>
      <td className={cx(styles.numCell, !active && styles.mutedCell)}>
        {active ? (
          <span className={styles.ltrValue}>{formatBytes(row.downlinkRate)}/s</span>
        ) : (
          "—"
        )}
      </td>
      <td className={cx(styles.numCell, !active && styles.mutedCell)}>
        {active ? (
          <span className={styles.ltrValue}>{formatBytes(row.uplinkRate)}/s</span>
        ) : (
          "—"
        )}
      </td>
      <td className={styles.numCell}>
        <span className={styles.ltrValue}>{formatBytes(row.downlinkTotal)}</span>
      </td>
      <td className={styles.numCell}>
        <span className={styles.ltrValue}>{formatBytes(row.uplinkTotal)}</span>
      </td>
      <td className={styles.numCell}>
        <span className={styles.ltrValue}>{duration}</span>
      </td>
    </tr>
  );
});

function formatDetailProcess(processInfo: ProcessInfo): string {
  const path = processInfo.processPath.trim();
  if (path !== "" && processInfo.processId > 0) {
    return `${path} (${processInfo.processId})`;
  }
  if (path !== "") {
    return path;
  }
  return processInfo.processId > 0 ? String(processInfo.processId) : "";
}

function ConnectionDetailBody(props: { row: ConnectionRow; onClose: () => void }) {
  const api = useApi();
  const { t, language } = useI18n();
  const row = props.row;
  const connection = row.connection;
  const active = row.closedAt === null;
  const chain = [...connection.chainList].reverse();
  const processLabel = connection.processInfo ? formatDetailProcess(connection.processInfo) : "";
  const processPackages = connection.processInfo
    ? connection.processInfo.packageNames
        .map((pkg) => pkg.trim())
        .filter((pkg) => pkg !== "")
        .join(", ")
    : "";
  const processUser = connection.processInfo?.userName.trim() ?? "";
  const hasProcessDetails =
    processLabel !== "" || processPackages !== "" || processUser !== "";

  return (
    <>
      <div className="hint" style={{ fontFamily: "var(--font-mono)" }}>
        {connection.id}
      </div>
      <DetailSection title={t("Traffic")}>
        <Line label={t("Created at")} value={formatDateTime(Number(connection.createdAt), language)} />
        {row.closedAt !== null && (
          <Line label={t("Closed at")} value={formatDateTime(row.closedAt, language)} />
        )}
        <Line label={t("Uplink")} value={formatBytes(row.uplinkTotal)} />
        <Line label={t("Downlink")} value={formatBytes(row.downlinkTotal)} />
      </DetailSection>
      <DetailSection title={t("Metadata")}>
        <Line label={t("Inbound")} value={connection.inbound} />
        <Line label={t("Inbound type")} value={connection.inboundType} />
        <Line label={t("IP version")} value={connection.ipVersion > 0 ? `IPv${connection.ipVersion}` : ""} />
        <Line label={t("Network")} value={connection.network.toUpperCase()} />
        <Line label={t("Source")} value={connection.source} />
        <Line label={t("Destination")} value={connection.destination} />
        <Line label={t("Domain")} value={connection.domain} />
        <Line label={t("Protocol")} value={connection.protocol} />
        <Line label={t("User")} value={connection.user} />
        <Line label={t("From outbound")} value={connection.fromOutbound} />
        <Line label={t("Matched rule")} value={connection.rule} />
        <Line label={t("Outbound")} value={connection.outbound} />
        <Line label={t("Outbound type")} value={connection.outboundType} />
        {chain.length > 1 && <Line label={t("Chain")} value={chain.join(" / ")} />}
      </DetailSection>
      {hasProcessDetails && (
        <DetailSection title={t("Process")}>
          <Line label={t("Process")} value={processLabel} />
          <Line label={t("Package")} value={processPackages} />
          <Line label={t("User")} value={processUser} />
        </DetailSection>
      )}
      {active && (
        <>
          <hr className={styles.divider} />
          <div className="row-actions">
            <Button
              variant="danger"
              onClick={() => {
                void api.closeConnection(connection.id).catch(showError);
                props.onClose();
              }}
            >
              <Icon name="close" size={13} />
              {t("Close connection")}
            </Button>
          </div>
        </>
      )}
    </>
  );
}

function Line(props: { label: string; value: string }) {
  if (props.value === "") {
    return null;
  }
  return <DataLine label={props.label} value={props.value} mono />;
}
