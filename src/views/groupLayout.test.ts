import { describe, expect, it } from "vitest";

import {
  computeFitColumns,
  computeGroupLayoutFit,
  FALLBACK_CARD_CHROME,
  FALLBACK_GROUP_GAP,
  FALLBACK_ITEM_GAP,
  FALLBACK_ITEM_MIN_WIDTH,
  MAX_GROUP_COLUMNS,
} from "./groupLayout";

describe("computeFitColumns", () => {
  it("returns 1 for non-positive container widths", () => {
    expect(computeFitColumns(0, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(1);
    expect(computeFitColumns(-50, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(1);
  });

  it("matches desktop 230px item minimum width boundaries", () => {
    expect(computeFitColumns(705, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(2);
    expect(computeFitColumns(706, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(3);
    expect(computeFitColumns(943, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(3);
    expect(computeFitColumns(944, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(4);
    expect(computeFitColumns(1181, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(4);
    expect(computeFitColumns(1182, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(5);
    expect(computeFitColumns(2000, FALLBACK_ITEM_MIN_WIDTH, FALLBACK_ITEM_GAP)).toBe(
      MAX_GROUP_COLUMNS,
    );
  });

  it("matches mobile 190px item minimum width boundaries", () => {
    expect(computeFitColumns(313, 190, FALLBACK_ITEM_GAP)).toBe(1);
    expect(computeFitColumns(387, 190, FALLBACK_ITEM_GAP)).toBe(1);
    expect(computeFitColumns(388, 190, FALLBACK_ITEM_GAP)).toBe(2);
    expect(computeFitColumns(585, 190, FALLBACK_ITEM_GAP)).toBe(2);
    expect(computeFitColumns(586, 190, FALLBACK_ITEM_GAP)).toBe(3);
  });
});

describe("computeGroupLayoutFit", () => {
  it("caps candidate columns to 2 per card in a 2-column desktop layout", () => {
    expect(
      computeGroupLayoutFit({
        layoutWidth: 1136,
        maxSteadyGroupColumns: 2,
        groupGap: FALLBACK_GROUP_GAP,
        itemGap: FALLBACK_ITEM_GAP,
        itemMinWidth: FALLBACK_ITEM_MIN_WIDTH,
        cardChrome: FALLBACK_CARD_CHROME,
      }),
    ).toEqual({ groups: 3, items: 2 });
  });

  it("uses full layout width for candidate fit when showing 1 group column", () => {
    expect(
      computeGroupLayoutFit({
        layoutWidth: 1136,
        maxSteadyGroupColumns: 1,
        groupGap: FALLBACK_GROUP_GAP,
        itemGap: FALLBACK_ITEM_GAP,
        itemMinWidth: FALLBACK_ITEM_MIN_WIDTH,
        cardChrome: FALLBACK_CARD_CHROME,
      }),
    ).toEqual({ groups: 3, items: 4 });
  });
});
