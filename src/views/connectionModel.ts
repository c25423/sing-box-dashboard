import type { ConnectionRow } from "../api/daemon";
import type { ConnectionStateFilter } from "../app/connectionPreferences";
import type { Connection, ProcessInfo } from "../gen/daemon/started_service_pb";

export type { ConnectionStateFilter };

export type ConnectionViewMode = "card" | "table";
export type ConnectionTableColumnKey =
  | "process"
  | "destination"
  | "network"
  | "inbound"
  | "rule"
  | "outbound"
  | "downlinkRate"
  | "uplinkRate"
  | "downlinkTotal"
  | "uplinkTotal"
  | "duration";
export type ConnectionTableColumnId = "status" | ConnectionTableColumnKey;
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

const TABLE_ORDERED_COLUMNS: readonly ConnectionTableColumnId[] = [
  "status",
  "process",
  "destination",
  "network",
  "inbound",
  "rule",
  "outbound",
  "downlinkRate",
  "uplinkRate",
  "downlinkTotal",
  "uplinkTotal",
  "duration",
];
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

function plainMatch(row: ConnectionRow, query: string): boolean {
  const connection = row.connection;
  return (
    connection.destination.toLowerCase().includes(query) ||
    connection.domain.toLowerCase().includes(query) ||
    connection.source.toLowerCase().includes(query) ||
    connection.outbound.toLowerCase().includes(query)
  );
}

function matchesSearch(row: ConnectionRow, search: string): boolean {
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
        case "network":
          matched = connection.network.toLowerCase() === value;
          break;
        case "inbound":
          matched = connection.inbound.toLowerCase().includes(value);
          break;
        case "inbound.type":
          matched = connection.inboundType.toLowerCase().includes(value);
          break;
        case "source":
          matched = connection.source.toLowerCase().includes(value);
          break;
        case "destination":
          matched = connection.destination.toLowerCase().includes(value);
          break;
        case "outbound":
          matched = connection.outbound.toLowerCase().includes(value);
          break;
        default:
          matched = plainMatch(row, token.toLowerCase());
          break;
      }
    } else {
      matched = plainMatch(row, token.toLowerCase());
    }
    if (!matched) {
      return false;
    }
  }
  return true;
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
    if (hasSearch && !matchesSearch(row, search)) {
      continue;
    }
    result.push({ row, fields: extractConnectionFields(row.connection) });
  }
  return result;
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
