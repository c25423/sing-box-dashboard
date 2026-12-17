import type { SortingState } from "@tanstack/react-table";

import { loadStoredJson, removeStoredValue, saveStoredJson } from "@/lib/storage";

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

export type ConnectionTableColumnId = "status" | ConnectionSortKey;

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

export const TABLE_COLUMN_IDS: readonly ConnectionTableColumnId[] = [
  "status",
  ...TABLE_SORT_KEYS,
];

const SORT_KEY_SET: ReadonlySet<string> = new Set(TABLE_SORT_KEYS);

export function isConnectionSortKey(value: unknown): value is ConnectionSortKey {
  return typeof value === "string" && SORT_KEY_SET.has(value);
}

export function loadConnectionStateFilter(): ConnectionStateFilter {
  const value = loadStoredJson(STATE_FILTER_KEY);
  return STATE_FILTERS.find((filter) => filter === value) ?? "active";
}

export function saveConnectionStateFilter(value: ConnectionStateFilter): void {
  saveStoredJson(STATE_FILTER_KEY, value);
}

/**
 * Normalize stored sort preferences from:
 * - Current TanStack SortingState array: `{ id: string; desc: boolean }[]`
 * - Legacy `master` object: `{ key: ConnectionSortKey; direction: "asc" | "desc" }`
 * - Legacy `upstream/main` string: `"date" | "traffic" | "trafficTotal"`
 */
export function normalizeConnectionSort(value: unknown): SortingState {
  if (typeof value === "string") {
    switch (value) {
      case "traffic":
        return [{ id: "downlinkRate", desc: true }];
      case "trafficTotal":
        return [{ id: "downlinkTotal", desc: true }];
      case "date":
      default:
        return [];
    }
  }

  if (Array.isArray(value)) {
    const result: SortingState = [];
    const seen = new Set<string>();
    for (const item of value) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        continue;
      }
      const record = item as Record<string, unknown>;
      if (
        isConnectionSortKey(record.id) &&
        typeof record.desc === "boolean" &&
        !seen.has(record.id)
      ) {
        seen.add(record.id);
        result.push({ id: record.id, desc: record.desc });
      }
    }
    return result;
  }

  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (
      isConnectionSortKey(record.key) &&
      (record.direction === "asc" || record.direction === "desc")
    ) {
      return [{ id: record.key, desc: record.direction === "desc" }];
    }
  }

  return [];
}

export function loadConnectionSort(): SortingState {
  return normalizeConnectionSort(loadStoredJson(SORT_KEY));
}

export function saveConnectionSort(value: SortingState): void {
  const normalized = normalizeConnectionSort(value);
  if (normalized.length === 0) {
    removeStoredValue(SORT_KEY);
    return;
  }
  saveStoredJson(SORT_KEY, normalized);
}

export function areSortingStatesEqual(left: SortingState, right: SortingState): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i].id !== right[i].id || left[i].desc !== right[i].desc) {
      return false;
    }
  }
  return true;
}
