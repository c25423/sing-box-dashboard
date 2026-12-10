import { describe, expect, it } from "vitest";

import {
  computeFitColumns,
  computeGroupLayoutFit,
  FALLBACK_CARD_CHROME,
  FALLBACK_GROUP_GAP,
  FALLBACK_ITEM_GAP,
  FALLBACK_ITEM_MIN_WIDTH,
  initialExpandPhase,
  MAX_GROUP_COLUMNS,
  nextExpandPhase,
  settleExpandPhase,
  type ExpandPhase,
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

describe("expand phase state machine", () => {
  it("mounts directly into steady expanded or collapsed state without animating", () => {
    expect(initialExpandPhase(true, true)).toBe("expanded");
    expect(initialExpandPhase(false, true)).toBe("collapsed");
    expect(initialExpandPhase(true, false)).toBe("collapsed");
    expect(initialExpandPhase(false, false)).toBe("collapsed");
  });

  it("walks full expand and collapse cycles", () => {
    const entering = nextExpandPhase("collapsed", true, true, false);
    expect(entering).toBe("entering");

    const expanding: ExpandPhase = "expanding";
    expect(settleExpandPhase(expanding)).toBe("expanded");

    const collapsing = nextExpandPhase("expanded", false, true, false);
    expect(collapsing).toBe("collapsing");
    expect(settleExpandPhase(collapsing)).toBe("collapsed");
  });

  it("handles mid-animation reversals smoothly", () => {
    expect(nextExpandPhase("collapsing", true, true, false)).toBe("expanding");
    expect(nextExpandPhase("expanding", false, true, false)).toBe("collapsing");
    expect(nextExpandPhase("entering", false, true, false)).toBe("collapsed");
  });

  it("keeps active steady or matching phases stable", () => {
    expect(nextExpandPhase("entering", true, true, false)).toBe("entering");
    expect(nextExpandPhase("expanding", true, true, false)).toBe("expanding");
    expect(nextExpandPhase("expanded", true, true, false)).toBe("expanded");
    expect(nextExpandPhase("collapsed", false, true, false)).toBe("collapsed");
    expect(nextExpandPhase("collapsing", false, true, false)).toBe("collapsing");
  });

  it("collapses immediately when content becomes empty", () => {
    const phases: ExpandPhase[] = ["collapsed", "entering", "expanding", "expanded", "collapsing"];
    for (const phase of phases) {
      expect(nextExpandPhase(phase, true, false, false)).toBe("collapsed");
      expect(nextExpandPhase(phase, false, false, false)).toBe("collapsed");
    }
  });

  it("skips intermediate phases when reduced motion is preferred", () => {
    expect(nextExpandPhase("collapsed", true, true, true)).toBe("expanded");
    expect(nextExpandPhase("collapsing", true, true, true)).toBe("expanded");
    expect(nextExpandPhase("expanded", false, true, true)).toBe("collapsed");
    expect(nextExpandPhase("expanding", false, true, true)).toBe("collapsed");
    expect(nextExpandPhase("entering", false, true, true)).toBe("collapsed");
  });

  it("only settles expanding and collapsing phases", () => {
    expect(settleExpandPhase("collapsed")).toBe("collapsed");
    expect(settleExpandPhase("entering")).toBe("entering");
    expect(settleExpandPhase("expanded")).toBe("expanded");
  });
});
