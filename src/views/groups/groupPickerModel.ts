import { proxyDisplayType } from "@/api/format";
import type { Group, GroupItem } from "@/gen/daemon/started_service_pb";

export const VIRTUALIZE_THRESHOLD = 40;
export const ITEM_ROW_HEIGHT = 34; // h-8 (32px) + 2px gap

export function filterGroupsByTag(
  groups: readonly Group[],
  rawQuery: string,
): readonly Group[] {
  const query = rawQuery.trim().toLowerCase();
  if (query === "") {
    return groups;
  }
  return groups.filter((group) => group.tag.toLowerCase().includes(query));
}

export function filterOutbounds(
  items: readonly GroupItem[],
  rawQuery: string,
): readonly GroupItem[] {
  const query = rawQuery.trim().toLowerCase();
  if (query === "") {
    return items;
  }
  return items.filter(
    (item) =>
      item.tag.toLowerCase().includes(query) ||
      proxyDisplayType(item.type).toLowerCase().includes(query),
  );
}

export function stepHighlightIndex(
  current: number | null,
  selectedIndex: number,
  delta: 1 | -1,
  count: number,
): number | null {
  if (count <= 0) {
    return null;
  }
  if (current !== null && current >= 0 && current < count) {
    return (current + delta + count) % count;
  }
  if (selectedIndex >= 0 && selectedIndex < count) {
    return (selectedIndex + delta + count) % count;
  }
  return delta > 0 ? 0 : count - 1;
}

export function computeScrollTopToReveal(
  currentScrollTop: number,
  containerHeight: number,
  itemTop: number,
  itemHeight: number,
  align: "center" | "nearest",
): number {
  if (containerHeight <= 0) {
    return currentScrollTop;
  }
  if (align === "center") {
    return Math.max(0, itemTop - (containerHeight - itemHeight) / 2);
  }
  const itemBottom = itemTop + itemHeight;
  if (itemTop < currentScrollTop) {
    return Math.max(0, itemTop);
  }
  if (itemBottom > currentScrollTop + containerHeight) {
    return Math.max(0, itemBottom - containerHeight);
  }
  return currentScrollTop;
}
