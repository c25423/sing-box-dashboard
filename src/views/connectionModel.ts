import type { ConnectionRow } from "../api/daemon";
import {
  TABLE_SORT_KEYS,
  type ConnectionSort,
  type ConnectionSortKey,
  type ConnectionStateFilter,
  type SortDirection,
} from "../app/connectionPreferences";
import type { Connection, ProcessInfo } from "../gen/daemon/started_service_pb";

export {
  TABLE_SORT_KEYS,
  type ConnectionSort,
  type ConnectionSortKey,
  type ConnectionStateFilter,
  type SortDirection,
};

export type ConnectionViewMode = "card" | "table";
export type ConnectionTableColumnId = "status" | ConnectionSortKey;
export type TableFixedColumnId =
  | "status"
  | "network"
  | "downlinkRate"
  | "uplinkRate"
  | "downlinkTotal"
  | "uplinkTotal"
  | "duration";
export type TableExpandableColumnId = Exclude<ConnectionTableColumnId, TableFixedColumnId>;

export interface TableExpandableColumnSpec {
  key: TableExpandableColumnId;
  minWidth: number;
  weight: number;
}

export interface TableColumnLayout {
  totalWidth: number;
  widths: Record<ConnectionTableColumnId, number>;
}

export const TABLE_FIXED_COLUMN_WIDTHS: Readonly<Record<TableFixedColumnId, number>> = {
  status: 30,
  network: 64,
  downlinkRate: 124,
  uplinkRate: 114,
  downlinkTotal: 118,
  uplinkTotal: 108,
  duration: 110,
};

/**
 * Expandable columns ordered by tier priority (destination 4x, matched rule 2x, process/inbound/outbound 1x).
 */
export const TABLE_EXPANDABLE_COLUMNS: readonly TableExpandableColumnSpec[] = [
  { key: "destination", minWidth: 240, weight: 4 },
  { key: "rule", minWidth: 192, weight: 2 },
  { key: "process", minWidth: 140, weight: 1 },
  { key: "inbound", minWidth: 140, weight: 1 },
  { key: "outbound", minWidth: 140, weight: 1 },
];

const TABLE_EXPANDABLE_TOTAL_WEIGHT = TABLE_EXPANDABLE_COLUMNS.reduce(
  (sum, column) => sum + column.weight,
  0,
);

export const TABLE_MIN_TOTAL_WIDTH =
  Object.values(TABLE_FIXED_COLUMN_WIDTHS).reduce((sum, width) => sum + width, 0) +
  TABLE_EXPANDABLE_COLUMNS.reduce((sum, column) => sum + column.minWidth, 0);

const TABLE_ORDERED_COLUMNS: readonly ConnectionTableColumnId[] = ["status", ...TABLE_SORT_KEYS];
const OUTBOUND_COLUMN_INDEX = TABLE_ORDERED_COLUMNS.indexOf("outbound");

const TABLE_EXPANDABLE_MIN_WIDTHS: Readonly<Record<TableExpandableColumnId, number>> =
  Object.fromEntries(
    TABLE_EXPANDABLE_COLUMNS.map((column) => [column.key, column.minWidth]),
  ) as Record<TableExpandableColumnId, number>;

function getTableColumnMinWidth(id: ConnectionTableColumnId): number {
  return id in TABLE_FIXED_COLUMN_WIDTHS
    ? TABLE_FIXED_COLUMN_WIDTHS[id as TableFixedColumnId]
    : TABLE_EXPANDABLE_MIN_WIDTHS[id as TableExpandableColumnId];
}

export const TABLE_WIDTH_THROUGH_OUTBOUND = TABLE_ORDERED_COLUMNS.slice(
  0,
  OUTBOUND_COLUMN_INDEX + 1,
).reduce((sum, id) => sum + getTableColumnMinWidth(id), 0);

// 2px .table-wrap horizontal border + 8px vertical scrollbar reserve (--scrollbar-size: 7px / Firefox thin ~8px)
const TABLE_WRAP_HORIZONTAL_CHROME = 10;
// 232px --sidebar-width + 72px desktop .page horizontal padding (36px * 2)
const DESKTOP_LAYOUT_HORIZONTAL_CHROME = 304;

export const TABLE_MIN_CONTAINER_WIDTH =
  TABLE_WIDTH_THROUGH_OUTBOUND + TABLE_WRAP_HORIZONTAL_CHROME;
export const TABLE_FALLBACK_VIEWPORT_WIDTH =
  TABLE_MIN_CONTAINER_WIDTH + DESKTOP_LAYOUT_HORIZONTAL_CHROME;

const CARD_ACTIVE_SORT_KEYS: readonly ConnectionSortKey[] = [
  "destination",
  "network",
  "outbound",
  "downlinkRate",
  "uplinkRate",
];

const CARD_CLOSED_SORT_KEYS: readonly ConnectionSortKey[] = [
  "destination",
  "network",
  "outbound",
  "downlinkTotal",
  "uplinkTotal",
];

const CARD_ALL_SORT_KEYS: readonly ConnectionSortKey[] = [
  "destination",
  "network",
  "outbound",
  "downlinkRate",
  "uplinkRate",
  "downlinkTotal",
  "uplinkTotal",
];

const TEXT_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const CONNECTION_FIELDS_CACHE = new WeakMap<Connection, ConnectionFields>();

export interface ConnectionFields {
  process: string;
  destination: string;
  network: string;
  inbound: string;
  rule: string;
  outbound: string;
}

export interface PreparedConnectionEntry {
  row: ConnectionRow;
  fields: ConnectionFields;
}

export interface MeasuredContainerWidth {
  width: number;
  isMobile: boolean;
}

/**
 * Ignore a previously measured container width when the mobile/desktop breakpoint just flipped.
 */
export function resolveMeasuredContainerWidth(
  measured: MeasuredContainerWidth | null,
  isMobile: boolean,
): number | null {
  return measured !== null && measured.isMobile === isMobile ? measured.width : null;
}

/**
 * Determine whether Connections should render as cards or a table from mobile state and width.
 */
export function resolveConnectionViewMode(metrics: {
  isMobile: boolean;
  containerWidth: number | null;
  viewportWidth: number;
}): ConnectionViewMode {
  if (metrics.isMobile) {
    return "card";
  }
  if (metrics.containerWidth !== null && metrics.containerWidth > 0) {
    return metrics.containerWidth >= TABLE_MIN_CONTAINER_WIDTH ? "table" : "card";
  }
  return metrics.viewportWidth >= TABLE_FALLBACK_VIEWPORT_WIDTH ? "table" : "card";
}

/**
 * Extract the platform-appropriate display process name from a connection's ProcessInfo.
 */
export function parseProcessName(processInfo: ProcessInfo | undefined): string {
  if (!processInfo) {
    return "";
  }
  const packages = processInfo.packageNames
    .map((pkg) => pkg.trim())
    .filter((pkg) => pkg !== "");
  if (packages.length > 0) {
    return packages.join(", ");
  }
  const trimmedPath = processInfo.processPath.trim().replace(/[\\/]+$/, "");
  if (trimmedPath === "") {
    return "";
  }
  const separatorIndex = Math.max(trimmedPath.lastIndexOf("/"), trimmedPath.lastIndexOf("\\"));
  return separatorIndex >= 0 ? trimmedPath.slice(separatorIndex + 1) : trimmedPath;
}

export function connectionDestination(connection: Connection): string {
  return connection.domain || connection.destination;
}

export function connectionNetwork(connection: Connection): string {
  return connection.network.toUpperCase();
}

export function connectionInbound(connection: Connection): string {
  return connection.inbound || connection.inboundType;
}

export function connectionRule(connection: Connection): string {
  return connection.rule;
}

export function connectionOutbound(connection: Connection): string {
  return connection.outbound || connection.chainList[0] || "";
}

export function connectionDurationMs(row: ConnectionRow, nowMs: number): number {
  const duration = (row.closedAt ?? nowMs) - Number(row.connection.createdAt);
  return Number.isFinite(duration) && duration > 0 ? duration : 0;
}

export function extractConnectionFields(connection: Connection): ConnectionFields {
  const cached = CONNECTION_FIELDS_CACHE.get(connection);
  if (cached !== undefined) {
    return cached;
  }
  const fields: ConnectionFields = {
    process: parseProcessName(connection.processInfo),
    destination: connectionDestination(connection),
    network: connectionNetwork(connection),
    inbound: connectionInbound(connection),
    rule: connectionRule(connection),
    outbound: connectionOutbound(connection),
  };
  CONNECTION_FIELDS_CACHE.set(connection, fields);
  return fields;
}

/**
 * Return the sort keys available for the active view mode and state filter.
 */
export function getAvailableSortKeys(
  viewMode: ConnectionViewMode,
  stateFilter: ConnectionStateFilter,
): readonly ConnectionSortKey[] {
  if (viewMode === "table") {
    return TABLE_SORT_KEYS;
  }
  switch (stateFilter) {
    case "active":
      return CARD_ACTIVE_SORT_KEYS;
    case "closed":
      return CARD_CLOSED_SORT_KEYS;
    case "all":
      return CARD_ALL_SORT_KEYS;
  }
}

/**
 * Clamp a saved sort preference to the sort keys currently available in the active view.
 */
export function resolveEffectiveSort(
  sort: ConnectionSort | null,
  availableKeys: readonly ConnectionSortKey[],
): ConnectionSort | null {
  if (sort === null) {
    return null;
  }
  return availableKeys.includes(sort.key) ? sort : null;
}

/**
 * Cycle a column/field sort through ascending -> descending -> default (null).
 */
export function cycleConnectionSort(
  current: ConnectionSort | null,
  key: ConnectionSortKey,
): ConnectionSort | null {
  if (current === null || current.key !== key) {
    return { key, direction: "asc" };
  }
  if (current.direction === "asc") {
    return { key, direction: "desc" };
  }
  return null;
}

function matchesPlainQuery(
  row: ConnectionRow,
  fields: ConnectionFields,
  query: string,
): boolean {
  return (
    fields.process.toLowerCase().includes(query) ||
    fields.destination.toLowerCase().includes(query) ||
    row.connection.destination.toLowerCase().includes(query) ||
    fields.network.toLowerCase().includes(query) ||
    fields.inbound.toLowerCase().includes(query) ||
    fields.rule.toLowerCase().includes(query) ||
    fields.outbound.toLowerCase().includes(query)
  );
}

function matchesSearchWithFields(
  row: ConnectionRow,
  fields: ConnectionFields,
  search: string,
): boolean {
  const query = search.trim();
  if (query === "") {
    return true;
  }
  const connection = row.connection;
  for (const token of query.split(/\s+/)) {
    const separator = token.indexOf(":");
    let matched: boolean;
    if (separator > 0) {
      const key = token.slice(0, separator).toLowerCase();
      const value = token.slice(separator + 1).toLowerCase();
      switch (key) {
        case "process":
          matched = fields.process.toLowerCase().includes(value);
          break;
        case "destination":
          matched =
            fields.destination.toLowerCase().includes(value) ||
            connection.destination.toLowerCase().includes(value);
          break;
        case "network":
          matched = fields.network.toLowerCase().includes(value);
          break;
        case "inbound":
          matched = fields.inbound.toLowerCase().includes(value);
          break;
        case "inbound.type":
          matched = connection.inboundType.toLowerCase().includes(value);
          break;
        case "rule":
          matched = fields.rule.toLowerCase().includes(value);
          break;
        case "outbound":
          matched = fields.outbound.toLowerCase().includes(value);
          break;
        case "source":
          matched = connection.source.toLowerCase().includes(value);
          break;
        default:
          matched = matchesPlainQuery(row, fields, token.toLowerCase());
          break;
      }
    } else {
      matched = matchesPlainQuery(row, fields, token.toLowerCase());
    }
    if (!matched) {
      return false;
    }
  }
  return true;
}

/**
 * Filter a connection row against the search query across all searchable attributes.
 */
export function matchesConnectionSearch(row: ConnectionRow, search: string): boolean {
  if (search.trim() === "") {
    return true;
  }
  return matchesSearchWithFields(row, extractConnectionFields(row.connection), search);
}

function compareAscii(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function compareDefaultOrder(left: ConnectionRow, right: ConnectionRow): number {
  const leftCreated = left.connection.createdAt;
  const rightCreated = right.connection.createdAt;
  if (leftCreated !== rightCreated) {
    return rightCreated > leftCreated ? 1 : -1;
  }
  return compareAscii(left.connection.id, right.connection.id);
}

function compareOptionalText(left: string, right: string, direction: SortDirection): number {
  const leftEmpty = left === "";
  const rightEmpty = right === "";
  if (leftEmpty && rightEmpty) {
    return 0;
  }
  if (leftEmpty) {
    return 1;
  }
  if (rightEmpty) {
    return -1;
  }
  const cmp = TEXT_COLLATOR.compare(left, right);
  return direction === "asc" ? cmp : -cmp;
}

function compareSpeed(
  left: ConnectionRow,
  right: ConnectionRow,
  key: "downlinkRate" | "uplinkRate",
  direction: SortDirection,
): number {
  const leftClosed = left.closedAt !== null;
  const rightClosed = right.closedAt !== null;
  if (leftClosed && rightClosed) {
    return 0;
  }
  if (leftClosed) {
    return 1;
  }
  if (rightClosed) {
    return -1;
  }
  const diff = left[key] - right[key];
  if (diff === 0) {
    return 0;
  }
  return direction === "asc" ? diff : -diff;
}

function compareBigInt(left: bigint, right: bigint, direction: SortDirection): number {
  if (left === right) {
    return 0;
  }
  const cmp = left < right ? -1 : 1;
  return direction === "asc" ? cmp : -cmp;
}

function comparePreparedEntries(
  left: PreparedConnectionEntry,
  right: PreparedConnectionEntry,
  sort: ConnectionSort | null,
  nowMs: number,
): number {
  if (sort !== null) {
    let primary = 0;
    switch (sort.key) {
      case "process":
        primary = compareOptionalText(left.fields.process, right.fields.process, sort.direction);
        break;
      case "destination":
        primary = compareOptionalText(
          left.fields.destination,
          right.fields.destination,
          sort.direction,
        );
        break;
      case "network":
        primary = compareOptionalText(left.fields.network, right.fields.network, sort.direction);
        break;
      case "inbound":
        primary = compareOptionalText(left.fields.inbound, right.fields.inbound, sort.direction);
        break;
      case "rule":
        primary = compareOptionalText(left.fields.rule, right.fields.rule, sort.direction);
        break;
      case "outbound":
        primary = compareOptionalText(left.fields.outbound, right.fields.outbound, sort.direction);
        break;
      case "downlinkRate":
        primary = compareSpeed(left.row, right.row, "downlinkRate", sort.direction);
        break;
      case "uplinkRate":
        primary = compareSpeed(left.row, right.row, "uplinkRate", sort.direction);
        break;
      case "downlinkTotal":
        primary = compareBigInt(left.row.downlinkTotal, right.row.downlinkTotal, sort.direction);
        break;
      case "uplinkTotal":
        primary = compareBigInt(left.row.uplinkTotal, right.row.uplinkTotal, sort.direction);
        break;
      case "duration": {
        const diff =
          connectionDurationMs(left.row, nowMs) - connectionDurationMs(right.row, nowMs);
        primary = diff === 0 ? 0 : sort.direction === "asc" ? diff : -diff;
        break;
      }
    }
    if (primary !== 0) {
      return primary;
    }
  }
  return compareDefaultOrder(left.row, right.row);
}

/**
 * Filter connection rows by state and search query and precompute display fields once per row.
 */
export function filterConnectionEntries(
  rows: Iterable<ConnectionRow>,
  stateFilter: ConnectionStateFilter,
  search: string,
): PreparedConnectionEntry[] {
  const result: PreparedConnectionEntry[] = [];
  const hasSearch = search.trim() !== "";
  for (const row of rows) {
    if (stateFilter === "active" && row.closedAt !== null) {
      continue;
    }
    if (stateFilter === "closed" && row.closedAt === null) {
      continue;
    }
    const fields = extractConnectionFields(row.connection);
    if (hasSearch && !matchesSearchWithFields(row, fields, search)) {
      continue;
    }
    result.push({ row, fields });
  }
  return result;
}

/**
 * Sort pre-filtered connection entries according to the active sort or default createdAt desc order.
 */
export function sortConnectionEntries(
  entries: readonly PreparedConnectionEntry[],
  sort: ConnectionSort | null,
  nowMs: number,
): PreparedConnectionEntry[] {
  const result = [...entries];
  result.sort((left, right) => comparePreparedEntries(left, right, sort, nowMs));
  return result;
}

/**
 * Filter, extract display attributes, and sort connections in one call.
 */
export function prepareConnectionEntries(
  rows: Iterable<ConnectionRow>,
  stateFilter: ConnectionStateFilter,
  search: string,
  sort: ConnectionSort | null,
  nowMs: number,
): PreparedConnectionEntry[] {
  return sortConnectionEntries(filterConnectionEntries(rows, stateFilter, search), sort, nowMs);
}

/**
 * Compute pixel widths for all 12 table columns, keeping fixed columns constant and expanding
 * Destination (4x), Matched rule (2x), and Process/Inbound/Outbound (1x) across any extra width.
 */
export function computeTableColumnWidths(availableWidth: number): TableColumnLayout {
  const targetWidth = Number.isFinite(availableWidth)
    ? Math.max(TABLE_MIN_TOTAL_WIDTH, Math.floor(availableWidth))
    : TABLE_MIN_TOTAL_WIDTH;
  const extra = targetWidth - TABLE_MIN_TOTAL_WIDTH;

  const widths: Record<ConnectionTableColumnId, number> = {
    ...TABLE_FIXED_COLUMN_WIDTHS,
    destination: 0,
    rule: 0,
    process: 0,
    inbound: 0,
    outbound: 0,
  };

  let assignedExtra = 0;
  const remainders = TABLE_EXPANDABLE_COLUMNS.map((column, index) => {
    const numerator = extra * column.weight;
    const base = Math.floor(numerator / TABLE_EXPANDABLE_TOTAL_WEIGHT);
    widths[column.key] = column.minWidth + base;
    assignedExtra += base;
    return {
      key: column.key,
      remainder: numerator % TABLE_EXPANDABLE_TOTAL_WEIGHT,
      index,
    };
  });

  const remaining = extra - assignedExtra;
  if (remaining > 0) {
    remainders.sort((left, right) => {
      if (right.remainder !== left.remainder) {
        return right.remainder - left.remainder;
      }
      return left.index - right.index;
    });
    for (let i = 0; i < remaining; i += 1) {
      widths[remainders[i].key] += 1;
    }
  }

  return { totalWidth: targetWidth, widths };
}
