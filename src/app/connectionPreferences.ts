import { loadStoredJson, removeStoredValue, saveStoredJson } from "../lib/storage";

const STATE_FILTER_KEY = "connection-state-filter";
const SORT_KEY = "connection-sort";

export type ConnectionStateFilter = "all" | "active" | "closed";
export type ConnectionSortKey =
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
export type SortDirection = "asc" | "desc";

export interface ConnectionSort {
  key: ConnectionSortKey;
  direction: SortDirection;
}

const STATE_FILTERS: readonly ConnectionStateFilter[] = ["all", "active", "closed"];

export const TABLE_SORT_KEYS: readonly ConnectionSortKey[] = [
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

export function loadConnectionStateFilter(): ConnectionStateFilter {
  const value = loadStoredJson(STATE_FILTER_KEY);
  return STATE_FILTERS.find((filter) => filter === value) ?? "active";
}

export function saveConnectionStateFilter(value: ConnectionStateFilter): void {
  saveStoredJson(STATE_FILTER_KEY, value);
}

export function loadConnectionSort(): ConnectionSort | null {
  const value = loadStoredJson(SORT_KEY);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const key = TABLE_SORT_KEYS.find((candidate) => candidate === record.key);
  const direction =
    record.direction === "asc" || record.direction === "desc" ? record.direction : null;
  if (key === undefined || direction === null) {
    return null;
  }
  return { key, direction };
}

export function saveConnectionSort(value: ConnectionSort | null): void {
  if (value === null) {
    removeStoredValue(SORT_KEY);
    return;
  }
  saveStoredJson(SORT_KEY, value);
}
