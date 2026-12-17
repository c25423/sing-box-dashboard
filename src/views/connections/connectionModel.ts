import type { SortingState } from "@tanstack/react-table";

import type { ConnectionRow } from "@/api/daemon";
import type { Connection, ProcessInfo } from "@/gen/daemon/started_service_pb";
import {
  TABLE_COLUMN_IDS,
  TABLE_SORT_KEYS,
  isConnectionSortKey,
  type ConnectionSortKey,
  type ConnectionStateFilter,
  type ConnectionTableColumnId,
} from "./connectionPreferences";

export {
  TABLE_COLUMN_IDS,
  TABLE_SORT_KEYS,
  type ConnectionSortKey,
  type ConnectionStateFilter,
  type ConnectionTableColumnId,
};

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
  mobileMinWidth: number;
  weight: number;
}

export interface TableColumnLayout {
  totalWidth: number;
  widths: Record<ConnectionTableColumnId, number>;
}

export const TABLE_FIXED_COLUMN_WIDTHS: Readonly<Record<TableFixedColumnId, number>> = {
  status: 36,
  network: 76,
  downlinkRate: 132,
  uplinkRate: 120,
  downlinkTotal: 132,
  uplinkTotal: 120,
  duration: 96,
};

/**
 * Expandable columns ordered by tier priority:
 * destination (4x), matched rule (2x), process/inbound/outbound (1x).
 */
export const TABLE_EXPANDABLE_COLUMNS: readonly TableExpandableColumnSpec[] = [
  { key: "destination", minWidth: 220, mobileMinWidth: 180, weight: 4 },
  { key: "rule", minWidth: 180, mobileMinWidth: 140, weight: 2 },
  { key: "process", minWidth: 140, mobileMinWidth: 112, weight: 1 },
  { key: "inbound", minWidth: 130, mobileMinWidth: 108, weight: 1 },
  { key: "outbound", minWidth: 130, mobileMinWidth: 108, weight: 1 },
];

const TOTAL_EXPANDABLE_WEIGHT = TABLE_EXPANDABLE_COLUMNS.reduce(
  (sum, column) => sum + column.weight,
  0,
);

export const TABLE_MIN_TOTAL_WIDTH =
  Object.values(TABLE_FIXED_COLUMN_WIDTHS).reduce((sum, width) => sum + width, 0) +
  TABLE_EXPANDABLE_COLUMNS.reduce((sum, column) => sum + column.minWidth, 0);

export const TABLE_MOBILE_MIN_TOTAL_WIDTH =
  Object.values(TABLE_FIXED_COLUMN_WIDTHS).reduce((sum, width) => sum + width, 0) +
  TABLE_EXPANDABLE_COLUMNS.reduce((sum, column) => sum + column.mobileMinWidth, 0);

interface CachedConnectionFields {
  fields: ConnectionFields;
  searchText: string;
}

const TEXT_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const CONNECTION_FIELDS_CACHE = new WeakMap<Connection, CachedConnectionFields>();
const PREPARED_ENTRY_CACHE = new WeakMap<ConnectionRow, PreparedConnectionEntry>();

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

export interface ConnectionStateCounts {
  active: number;
  closed: number;
  all: number;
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

/**
 * Format process path and PID for the connection detail panel.
 */
export function formatDetailProcess(processInfo: ProcessInfo): string {
  const path = processInfo.processPath.trim();
  if (path !== "" && processInfo.processId > 0) {
    return `${path} (${processInfo.processId})`;
  }
  if (path !== "") {
    return path;
  }
  return processInfo.processId > 0 ? String(processInfo.processId) : "";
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

function getCachedConnectionFields(connection: Connection): CachedConnectionFields {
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
  // Join fields with newlines so whitespace-tokenized queries cannot match across field boundaries.
  const searchText =
    `${fields.process}\n${fields.destination}\n${fields.network}\n${fields.inbound}\n${fields.rule}\n${fields.outbound}`.toLowerCase();
  const entry: CachedConnectionFields = { fields, searchText };
  CONNECTION_FIELDS_CACHE.set(connection, entry);
  return entry;
}

export function extractConnectionFields(connection: Connection): ConnectionFields {
  return getCachedConnectionFields(connection).fields;
}

export function getPreparedConnectionEntry(row: ConnectionRow): PreparedConnectionEntry {
  const cached = PREPARED_ENTRY_CACHE.get(row);
  if (cached !== undefined) {
    return cached;
  }
  const entry: PreparedConnectionEntry = {
    row,
    fields: extractConnectionFields(row.connection),
  };
  PREPARED_ENTRY_CACHE.set(row, entry);
  return entry;
}

/**
 * Cycle a column's sort state through asc -> desc -> cleared.
 * When `multi` is true (Shift+click on desktop), preserves other sorted columns.
 */
export function cycleTableSorting(
  current: SortingState,
  columnId: ConnectionSortKey,
  multi = false,
): SortingState {
  if (!multi) {
    if (current.length === 1 && current[0].id === columnId) {
      return current[0].desc ? [] : [{ id: columnId, desc: true }];
    }
    return [{ id: columnId, desc: false }];
  }

  const index = current.findIndex((item) => item.id === columnId);
  if (index === -1) {
    return [...current, { id: columnId, desc: false }];
  }
  if (!current[index].desc) {
    return current.map((item, i) => (i === index ? { id: columnId, desc: true } : item));
  }
  return current.filter((_, i) => i !== index);
}

function tokenizeConnectionSearch(search: string): readonly string[] {
  const query = search.trim().toLowerCase();
  return query === "" ? [] : query.split(/\s+/);
}

function matchesSearchTokens(
  cached: CachedConnectionFields,
  tokens: readonly string[],
): boolean {
  const haystack = cached.searchText;
  for (const token of tokens) {
    if (!haystack.includes(token)) {
      return false;
    }
  }
  return true;
}

/**
 * Filter a connection row using plain keywords across displayed table fields.
 */
export function matchesConnectionSearch(row: ConnectionRow, search: string): boolean {
  const tokens = tokenizeConnectionSearch(search);
  if (tokens.length === 0) {
    return true;
  }
  return matchesSearchTokens(getCachedConnectionFields(row.connection), tokens);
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

function compareOptionalText(left: string, right: string, desc: boolean): number {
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
  return desc ? -cmp : cmp;
}

function compareSpeed(
  left: ConnectionRow,
  right: ConnectionRow,
  key: "downlinkRate" | "uplinkRate",
  desc: boolean,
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
  return desc ? -diff : diff;
}

function compareBigInt(left: bigint, right: bigint, desc: boolean): number {
  if (left === right) {
    return 0;
  }
  const cmp = left < right ? -1 : 1;
  return desc ? -cmp : cmp;
}

function compareByKey(
  left: PreparedConnectionEntry,
  right: PreparedConnectionEntry,
  key: ConnectionSortKey,
  desc: boolean,
  nowMs: number,
): number {
  switch (key) {
    case "process":
      return compareOptionalText(left.fields.process, right.fields.process, desc);
    case "destination":
      return compareOptionalText(left.fields.destination, right.fields.destination, desc);
    case "network":
      return compareOptionalText(left.fields.network, right.fields.network, desc);
    case "inbound":
      return compareOptionalText(left.fields.inbound, right.fields.inbound, desc);
    case "rule":
      return compareOptionalText(left.fields.rule, right.fields.rule, desc);
    case "outbound":
      return compareOptionalText(left.fields.outbound, right.fields.outbound, desc);
    case "downlinkRate":
      return compareSpeed(left.row, right.row, "downlinkRate", desc);
    case "uplinkRate":
      return compareSpeed(left.row, right.row, "uplinkRate", desc);
    case "downlinkTotal":
      return compareBigInt(left.row.downlinkTotal, right.row.downlinkTotal, desc);
    case "uplinkTotal":
      return compareBigInt(left.row.uplinkTotal, right.row.uplinkTotal, desc);
    case "duration": {
      const diff =
        connectionDurationMs(left.row, nowMs) - connectionDurationMs(right.row, nowMs);
      return diff === 0 ? 0 : desc ? -diff : diff;
    }
  }
}

export function comparePreparedEntries(
  left: PreparedConnectionEntry,
  right: PreparedConnectionEntry,
  sorting: SortingState,
  nowMs: number,
): number {
  for (const spec of sorting) {
    if (!isConnectionSortKey(spec.id)) {
      continue;
    }
    const cmp = compareByKey(left, right, spec.id, spec.desc, nowMs);
    if (cmp !== 0) {
      return cmp;
    }
  }
  return compareDefaultOrder(left.row, right.row);
}

/**
 * Count active, closed, and total connections in a single pass.
 */
export function countConnectionStates(rows: Iterable<ConnectionRow>): ConnectionStateCounts {
  let active = 0;
  let closed = 0;
  for (const row of rows) {
    if (row.closedAt === null) {
      active += 1;
    } else {
      closed += 1;
    }
  }
  return { active, closed, all: active + closed };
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
  const tokens = tokenizeConnectionSearch(search);
  const hasSearch = tokens.length > 0;
  for (const row of rows) {
    if (stateFilter === "active" && row.closedAt !== null) {
      continue;
    }
    if (stateFilter === "closed" && row.closedAt === null) {
      continue;
    }
    if (hasSearch && !matchesSearchTokens(getCachedConnectionFields(row.connection), tokens)) {
      continue;
    }
    result.push(getPreparedConnectionEntry(row));
  }
  return result;
}

/**
 * Sort pre-filtered connection entries according to TanStack SortingState or default createdAt desc order.
 */
export function sortConnectionEntries(
  entries: readonly PreparedConnectionEntry[],
  sorting: SortingState,
  nowMs: number,
): PreparedConnectionEntry[] {
  const result = [...entries];
  result.sort((left, right) => comparePreparedEntries(left, right, sorting, nowMs));
  return result;
}

/**
 * Filter, extract display attributes, and sort connections in one call.
 */
export function prepareConnectionEntries(
  rows: Iterable<ConnectionRow>,
  stateFilter: ConnectionStateFilter,
  search: string,
  sorting: SortingState,
  nowMs: number,
): PreparedConnectionEntry[] {
  return sortConnectionEntries(filterConnectionEntries(rows, stateFilter, search), sorting, nowMs);
}

/**
 * Compute pixel widths for all 12 canonical table columns, keeping fixed columns constant and
 * stretching expandable columns proportionally (4:2:1:1:1) across any extra container width.
 */
export function computeTableColumnWidths(
  availableWidth: number,
  isMobile = false,
): TableColumnLayout {
  const minTotalWidth = isMobile ? TABLE_MOBILE_MIN_TOTAL_WIDTH : TABLE_MIN_TOTAL_WIDTH;

  const widths: Record<ConnectionTableColumnId, number> = {
    status: TABLE_FIXED_COLUMN_WIDTHS.status,
    process: 0,
    destination: 0,
    network: TABLE_FIXED_COLUMN_WIDTHS.network,
    inbound: 0,
    rule: 0,
    outbound: 0,
    downlinkRate: TABLE_FIXED_COLUMN_WIDTHS.downlinkRate,
    uplinkRate: TABLE_FIXED_COLUMN_WIDTHS.uplinkRate,
    downlinkTotal: TABLE_FIXED_COLUMN_WIDTHS.downlinkTotal,
    uplinkTotal: TABLE_FIXED_COLUMN_WIDTHS.uplinkTotal,
    duration: TABLE_FIXED_COLUMN_WIDTHS.duration,
  };

  const targetWidth = Number.isFinite(availableWidth)
    ? Math.max(minTotalWidth, Math.floor(availableWidth))
    : minTotalWidth;
  const extra = targetWidth - minTotalWidth;

  let assignedExtra = 0;
  const remainders = TABLE_EXPANDABLE_COLUMNS.map((column, index) => {
    const minWidth = isMobile ? column.mobileMinWidth : column.minWidth;
    const numerator = extra * column.weight;
    const base = Math.floor(numerator / TOTAL_EXPANDABLE_WEIGHT);
    widths[column.key] = minWidth + base;
    assignedExtra += base;
    return {
      key: column.key,
      remainder: numerator % TOTAL_EXPANDABLE_WEIGHT,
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
