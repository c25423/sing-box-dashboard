import { loadStoredJson, saveStoredJson } from "../lib/storage";

const GROUP_COLUMNS_KEY = "group-columns";
const GROUP_ITEM_COLUMNS_KEY = "group-item-columns";

export type GroupColumns = 1 | 2 | 3 | 4 | 5;

export const GROUP_COLUMN_OPTIONS: readonly GroupColumns[] = [1, 2, 3, 4, 5];

function parseGroupColumns(value: unknown, fallback: GroupColumns): GroupColumns {
  return GROUP_COLUMN_OPTIONS.find((option) => option === value) ?? fallback;
}

export function loadGroupColumns(): GroupColumns {
  return parseGroupColumns(loadStoredJson(GROUP_COLUMNS_KEY), 1);
}

export function saveGroupColumns(value: GroupColumns): void {
  saveStoredJson(GROUP_COLUMNS_KEY, value);
}

export function loadGroupItemColumns(): GroupColumns {
  return parseGroupColumns(loadStoredJson(GROUP_ITEM_COLUMNS_KEY), 3);
}

export function saveGroupItemColumns(value: GroupColumns): void {
  saveStoredJson(GROUP_ITEM_COLUMNS_KEY, value);
}
