import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { GroupItemSchema, GroupSchema, type Group, type GroupItem } from "@/gen/daemon/started_service_pb";
import {
  computeScrollTopToReveal,
  filterGroupsByTag,
  filterOutbounds,
  stepHighlightIndex,
} from "./groupPickerModel";

function makeGroup(tag: string, selected: string, itemTags: string[]): Group {
  return create(GroupSchema, {
    tag,
    type: "selector",
    selected,
    selectable: true,
    items: itemTags.map((itemTag) => makeItem(itemTag)),
  });
}

function makeItem(
  tag: string,
  options: { type?: string; time?: bigint; delay?: number } = {},
): GroupItem {
  return create(GroupItemSchema, {
    tag,
    type: options.type ?? "vless",
    urlTestTime: options.time ?? 0n,
    urlTestDelay: options.delay ?? 0,
  });
}

describe("filterGroupsByTag", () => {
  it("matches only group tags and ignores selected or candidate outbound tags", () => {
    const groups = [
      makeGroup("Proxy", "HK-01", ["HK-01", "JP-01"]),
      makeGroup("Streaming", "SG-01", ["SG-01"]),
    ];
    expect(filterGroupsByTag(groups, "  ")).toBe(groups);
    expect(filterGroupsByTag(groups, "prox").map((g) => g.tag)).toEqual(["Proxy"]);
    expect(filterGroupsByTag(groups, "hk-01")).toEqual([]);
    expect(filterGroupsByTag(groups, "jp-01")).toEqual([]);
  });
});

describe("filterOutbounds", () => {
  it("returns the original array reference when query is blank", () => {
    const items = [makeItem("hk-01"), makeItem("jp-01")];
    expect(filterOutbounds(items, "   ")).toBe(items);
  });

  it("filters by tag or display protocol case-insensitively while preserving config order", () => {
    const items = [
      makeItem("HK-02", { type: "shadowsocks" }),
      makeItem("JP-01", { type: "vless" }),
      makeItem("HK-01", { type: "vless" }),
      makeItem("Auto", { type: "urltest" }),
    ];

    expect(filterOutbounds(items, "hk").map((i) => i.tag)).toEqual(["HK-02", "HK-01"]);
    expect(filterOutbounds(items, "urltest").map((i) => i.tag)).toEqual(["Auto"]);
    expect(filterOutbounds(items, "shadow").map((i) => i.tag)).toEqual(["HK-02"]);
    expect(filterOutbounds(items, "nonexistent")).toEqual([]);
  });
});

describe("stepHighlightIndex", () => {
  it("returns null for empty lists and stays at 0 for single-item lists", () => {
    expect(stepHighlightIndex(null, -1, 1, 0)).toBeNull();
    expect(stepHighlightIndex(0, 0, -1, 0)).toBeNull();
    expect(stepHighlightIndex(null, 0, 1, 1)).toBe(0);
    expect(stepHighlightIndex(0, 0, -1, 1)).toBe(0);
  });

  it("steps from selected item when no highlight exists yet, wrapping cleanly", () => {
    expect(stepHighlightIndex(null, 2, 1, 5)).toBe(3);
    expect(stepHighlightIndex(null, 2, -1, 5)).toBe(1);
    expect(stepHighlightIndex(null, 4, 1, 5)).toBe(0);
    expect(stepHighlightIndex(null, 0, -1, 5)).toBe(4);
  });

  it("falls back to first/last item when current and selected indices are missing or out of range", () => {
    expect(stepHighlightIndex(null, -1, 1, 4)).toBe(0);
    expect(stepHighlightIndex(null, -1, -1, 4)).toBe(3);
    expect(stepHighlightIndex(-5, -1, -1, 4)).toBe(3);
    expect(stepHighlightIndex(99, 10, 1, 4)).toBe(0);
    expect(stepHighlightIndex(-2, 1, 1, 4)).toBe(2);
  });

  it("advances and wraps from an existing highlight", () => {
    expect(stepHighlightIndex(0, 2, -1, 4)).toBe(3);
    expect(stepHighlightIndex(3, 2, 1, 4)).toBe(0);
  });
});

describe("computeScrollTopToReveal", () => {
  it("returns currentScrollTop unchanged when containerHeight is non-positive", () => {
    expect(computeScrollTopToReveal(42, 0, 200, 32, "center")).toBe(42);
    expect(computeScrollTopToReveal(42, -10, 200, 32, "nearest")).toBe(42);
  });

  it("centers an item inside the container and clamps at zero", () => {
    expect(computeScrollTopToReveal(0, 300, 500, 32, "center")).toBe(366);
    expect(computeScrollTopToReveal(0, 300, 40, 32, "center")).toBe(0);
  });

  it("reveals items using nearest alignment without moving already visible items", () => {
    expect(computeScrollTopToReveal(100, 200, 150, 32, "nearest")).toBe(100);
    expect(computeScrollTopToReveal(100, 200, 60, 32, "nearest")).toBe(60);
    expect(computeScrollTopToReveal(100, 200, 280, 32, "nearest")).toBe(112);
  });
});
