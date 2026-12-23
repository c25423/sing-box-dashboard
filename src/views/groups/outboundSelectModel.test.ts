import { create } from "@bufbuild/protobuf";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/app/i18n";
import { GroupItemSchema, GroupSchema } from "@/gen/daemon/started_service_pb";
import { OutboundLatencyButton } from "./OutboundLatencyButton";
import { OutboundSelect } from "./OutboundSelect";
import {
  computePopupLayout,
  computeScrollTopToRevealWithArrows,
  estimateMonospaceWidth,
  findTypeaheadIndex,
  isNavigationKey,
  LIST_PADDING_Y,
  MAX_SIZER_TAGS,
  MIN_COMFORTABLE_ROWS,
  POPUP_BORDER_WIDTH,
  READONLY_DOWN_ARROW_HEIGHT,
  READONLY_FOOTER_HEIGHT,
  ROW_HEIGHT_DESKTOP,
  ROW_HEIGHT_MOBILE,
  SCROLL_ARROW_HEIGHT,
  selectWidestSizerTags,
  stepHighlightIndex,
  VIEWPORT_MARGIN,
} from "./outboundSelectModel";

function selectedRowViewportTop(
  layout: ReturnType<typeof computePopupLayout>,
  selectedIndex: number,
  rowHeight: number,
): number {
  const selectedOffsetInList = LIST_PADDING_Y + selectedIndex * rowHeight;
  return layout.top + POPUP_BORDER_WIDTH + selectedOffsetInList - layout.scrollTop;
}

describe("estimateMonospaceWidth & selectWidestSizerTags", () => {
  it("counts ASCII/Latin/Cyrillic/Arabic as 1 and CJK/Fullwidth/Emoji as 2", () => {
    expect(estimateMonospaceWidth("hk-01")).toBe(5);
    expect(estimateMonospaceWidth("香港节点")).toBe(8);
    expect(estimateMonospaceWidth("🇺🇸 US-01")).toBe(8); // 2 (flag) + 1 (space) + 5
    expect(estimateMonospaceWidth("🚀 Fast")).toBe(7); // 2 + 1 + 4
    expect(estimateMonospaceWidth("Офлайн")).toBe(6);
    expect(estimateMonospaceWidth("آفلاین")).toBe(6);
    expect(estimateMonospaceWidth("ＡＢ")).toBe(4); // Fullwidth
    expect(estimateMonospaceWidth("👨‍👩‍👧‍👦")).toBe(2); // ZWJ emoji sequence
    expect(estimateMonospaceWidth("e\u0301")).toBe(1); // Combining acute accent
    expect(estimateMonospaceWidth("⚡️")).toBe(2); // Emoji + variation selector
    expect(estimateMonospaceWidth("👍🏽")).toBe(2); // Emoji + skin-tone modifier
  });

  it("ranks CJK/emoji tags higher than same-length ASCII, deduplicates, and caps at maxCount", () => {
    const groups = [
      {
        selected: "HK-01",
        items: [
          { tag: "HK-01" },
          { tag: "US-01" },
          { tag: "香港专线节点" }, // 12 columns (6 chars)
          { tag: "abcdef" }, // 6 columns (6 chars)
          { tag: "🇯🇵 Tokyo Premium" }, // 2 + 1 + 13 = 16 columns
        ],
      },
      {
        selected: "orphan-selected-tag", // 19 columns, not in items
        items: [{ tag: "HK-01" }, { tag: "" }],
      },
    ];

    expect(selectWidestSizerTags(groups, 4)).toEqual([
      "orphan-selected-tag",
      "🇯🇵 Tokyo Premium",
      "香港专线节点",
      "abcdef",
    ]);
  });

  it("breaks ties deterministically and handles empty groups", () => {
    expect(selectWidestSizerTags([])).toEqual([]);
    expect(selectWidestSizerTags([{ selected: "", items: [] }])).toEqual([]);
    expect(
      selectWidestSizerTags(
        [{ selected: "", items: [{ tag: "beta" }, { tag: "gamma" }, { tag: "alpha" }] }],
        2,
      ),
    ).toEqual(["alpha", "gamma"]);

    const many = Array.from({ length: 20 }, (_, i) => ({ tag: `node-${String(i).padStart(2, "0")}` }));
    expect(selectWidestSizerTags([{ selected: "", items: many }])).toHaveLength(MAX_SIZER_TAGS);
  });
});

describe("computePopupLayout", () => {
  it("aligns unclamped selected item directly over trigger with ΔX = 0 and ΔY = 0 (preserving floats)", () => {
    const triggerRect = { left: 412.25, top: 320.5, width: 318.75, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 8,
      selectedIndex: 3,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    expect(layout.left).toBe(412.25);
    expect(layout.width).toBe(318.75);
    expect(layout.scrollTop).toBe(0);
    expect(layout.canScrollUp).toBe(false);
    expect(layout.canScrollDown).toBe(false);

    const rowTop = selectedRowViewportTop(layout, 3, ROW_HEIGHT_DESKTOP);
    expect(rowTop).toBe(triggerRect.top);
  });

  it("clamps to top viewport edge with safe-area inset while preserving ΔY = 0 via scrollTop", () => {
    const triggerRect = { left: 200, top: 180, width: 300, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      safeArea: { top: 44 },
      itemCount: 25,
      selectedIndex: 15,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    expect(layout.top).toBe(44 + VIEWPORT_MARGIN);
    expect(layout.scrollTop).toBeGreaterThan(0);
    expect(layout.canScrollUp).toBe(true);
    expect(selectedRowViewportTop(layout, 15, ROW_HEIGHT_DESKTOP)).toBeCloseTo(triggerRect.top, 6);
  });

  it("clamps to bottom viewport edge while preserving ΔY = 0", () => {
    const triggerRect = { left: 200, top: 520, width: 300, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      safeArea: { bottom: 34 },
      itemCount: 25,
      selectedIndex: 2,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    expect(layout.top + layout.height).toBe(800 - 34 - VIEWPORT_MARGIN);
    expect(layout.canScrollDown).toBe(true);
    expect(selectedRowViewportTop(layout, 2, ROW_HEIGHT_DESKTOP)).toBeCloseTo(triggerRect.top, 6);
  });

  it("applies edge-slit guard near bottom edge so at least MIN_COMFORTABLE_ROWS are visible", () => {
    const triggerRect = { left: 200, top: 740, width: 300, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 20,
      selectedIndex: 0,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    const expectedMinHeight =
      2 * POPUP_BORDER_WIDTH + 2 * LIST_PADDING_Y + MIN_COMFORTABLE_ROWS * ROW_HEIGHT_DESKTOP;
    expect(layout.height).toBe(expectedMinHeight);
    expect(layout.top + layout.height).toBe(800 - VIEWPORT_MARGIN);
    expect(layout.scrollTop).toBe(0);
    expect(layout.canScrollUp).toBe(false);
    expect(layout.canScrollDown).toBe(true);
  });

  it("applies edge-slit guard near top edge for last item and expands downward", () => {
    const triggerRect = { left: 200, top: 20, width: 300, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 20,
      selectedIndex: 19,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    const expectedMinHeight =
      2 * POPUP_BORDER_WIDTH + 2 * LIST_PADDING_Y + MIN_COMFORTABLE_ROWS * ROW_HEIGHT_DESKTOP;
    expect(layout.top).toBe(VIEWPORT_MARGIN);
    expect(layout.height).toBe(expectedMinHeight);
    expect(layout.scrollTop).toBe(layout.maxScrollTop);
    expect(layout.canScrollUp).toBe(true);
    expect(layout.canScrollDown).toBe(false);
  });

  it("shows full list when edge-slit triggers on a short list (<= MIN_COMFORTABLE_ROWS)", () => {
    const triggerRect = { left: 200, top: 755, width: 300, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 3,
      selectedIndex: 0,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    const naturalHeight = 2 * POPUP_BORDER_WIDTH + 2 * LIST_PADDING_Y + 3 * ROW_HEIGHT_DESKTOP;
    expect(layout.height).toBe(naturalHeight);
    expect(layout.maxScrollTop).toBe(0);
    expect(layout.canScrollUp).toBe(false);
    expect(layout.canScrollDown).toBe(false);
  });

  it("handles 300-item virtualized list with selected item aligned cleanly over trigger", () => {
    const triggerRect = { left: 300, top: 380, width: 340, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 300,
      selectedIndex: 150,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    expect(layout.top).toBe(VIEWPORT_MARGIN);
    expect(layout.height).toBe(800 - 2 * VIEWPORT_MARGIN);
    expect(layout.canScrollUp).toBe(true);
    expect(layout.canScrollDown).toBe(true);
    expect(selectedRowViewportTop(layout, 150, ROW_HEIGHT_DESKTOP)).toBeCloseTo(triggerRect.top, 6);
  });

  it("falls back to index 0 when selectedIndex is -1", () => {
    const triggerRect = { left: 100, top: 300, width: 280, height: ROW_HEIGHT_MOBILE };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 390,
      viewportHeight: 844,
      itemCount: 6,
      selectedIndex: -1,
      rowHeight: ROW_HEIGHT_MOBILE,
    });

    expect(selectedRowViewportTop(layout, 0, ROW_HEIGHT_MOBILE)).toBe(triggerRect.top);
  });

  it("applies top scroll-arrow occlusion guard when selected row would sit behind top chevron", () => {
    // Trigger near top so exactScrollTop would put selected item at rowTopInView = 11px (< 28px).
    const triggerRect = { left: 200, top: 24, width: 300, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 40,
      selectedIndex: 10,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    expect(layout.canScrollUp).toBe(true);
    const rowTopInList = LIST_PADDING_Y + 10 * ROW_HEIGHT_DESKTOP - layout.scrollTop;
    expect(rowTopInList).toBeGreaterThanOrEqual(SCROLL_ARROW_HEIGHT);
  });

  it("applies bottom scroll-arrow occlusion guard when selected row would sit behind bottom chevron", () => {
    // Trigger near bottom so exactScrollTop would put selected item overlapping bottom 28px arrow.
    const triggerRect = { left: 200, top: 750, width: 300, height: ROW_HEIGHT_DESKTOP };
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 40,
      selectedIndex: 25,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    expect(layout.canScrollDown).toBe(true);
    const rowBottomInList =
      LIST_PADDING_Y + 25 * ROW_HEIGHT_DESKTOP + ROW_HEIGHT_DESKTOP - layout.scrollTop;
    expect(rowBottomInList).toBeLessThanOrEqual(layout.listClientHeight - SCROLL_ARROW_HEIGHT);
  });

  it("clamps horizontal position and width within safe-area insets", () => {
    const layout = computePopupLayout({
      triggerRect: { left: 10, top: 200, width: 420, height: ROW_HEIGHT_MOBILE },
      viewportWidth: 390,
      viewportHeight: 844,
      safeArea: { left: 16, right: 16 },
      itemCount: 4,
      selectedIndex: 1,
      rowHeight: ROW_HEIGHT_MOBILE,
    });

    expect(layout.left).toBe(16 + VIEWPORT_MARGIN);
    expect(layout.width).toBe(390 - 32 - 2 * VIEWPORT_MARGIN);
  });

  it("handles non-zero viewportLeft/viewportTop and right-edge horizontal clamp", () => {
    const layout = computePopupLayout({
      triggerRect: { left: 950, top: 240, width: 300, height: ROW_HEIGHT_DESKTOP },
      viewportLeft: 100,
      viewportTop: 50,
      viewportWidth: 1000,
      viewportHeight: 700,
      safeArea: { right: 20 },
      itemCount: 5,
      selectedIndex: 2,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    // maxX = 100 + 1000 - 20 - 12 = 1068 -> left clamped to 1068 - 300 = 768
    expect(layout.width).toBe(300);
    expect(layout.left).toBe(768);
    expect(selectedRowViewportTop(layout, 2, ROW_HEIGHT_DESKTOP)).toBe(240);
  });

  it("skips scroll-arrow occlusion guard on tiny viewports without arrow room", () => {
    const layout = computePopupLayout({
      triggerRect: { left: 100, top: 15, width: 260, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 640,
      viewportHeight: 76, // viewportSpanY = 52 -> listClientHeight = 50 < 36 + 28 (64)
      itemCount: 20,
      selectedIndex: 10,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });

    expect(layout.listClientHeight).toBe(50);
    // Exact alignment preserved without throwing or over-shifting
    expect(selectedRowViewportTop(layout, 10, ROW_HEIGHT_DESKTOP)).toBeCloseTo(15, 6);
  });

  it("handles itemCount === 0, selectedIndex >= itemCount, and triggerRect.height !== rowHeight", () => {
    const emptyLayout = computePopupLayout({
      triggerRect: { left: 100, top: 200, width: 260, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 0,
      selectedIndex: -1,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });
    expect(emptyLayout.scrollTop).toBe(0);
    expect(emptyLayout.maxScrollTop).toBe(0);
    expect(emptyLayout.canScrollUp).toBe(false);
    expect(emptyLayout.canScrollDown).toBe(false);

    const outOfBoundsLayout = computePopupLayout({
      triggerRect: { left: 100, top: 200, width: 260, height: 44 },
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 5,
      selectedIndex: 99,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });
    // Falls back to index 0 and centers row vertically over the 44px trigger (top + 4)
    expect(selectedRowViewportTop(outOfBoundsLayout, 0, ROW_HEIGHT_DESKTOP)).toBe(204);
  });

  it("snaps occlusion guard cleanly to 0 for top edge and maxScrollTop for bottom edge", () => {
    // Trigger slightly above minY with selectedIndex = 0 -> exactScrollTop > 1, guard snaps to 0
    const topSnap = computePopupLayout({
      triggerRect: { left: 200, top: 6, width: 300, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 1280,
      viewportHeight: 400,
      itemCount: 30,
      selectedIndex: 0,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });
    expect(topSnap.scrollTop).toBe(0);
    expect(topSnap.canScrollUp).toBe(false);

    // Trigger slightly below maxY - rowHeight with last item -> guard snaps to maxScrollTop
    const bottomSnap = computePopupLayout({
      triggerRect: { left: 200, top: 360, width: 300, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 1280,
      viewportHeight: 400,
      itemCount: 30,
      selectedIndex: 29,
      rowHeight: ROW_HEIGHT_DESKTOP,
    });
    expect(bottomSnap.scrollTop).toBe(bottomSnap.maxScrollTop);
    expect(bottomSnap.canScrollDown).toBe(false);
  });

  it("accounts for READONLY_FOOTER_HEIGHT on unclamped readonly popups while preserving ΔY = 0", () => {
    const triggerRect = { left: 200, top: 320.5, width: 300, height: ROW_HEIGHT_DESKTOP };
    const itemCount = 6;
    const listContentHeight = 2 * LIST_PADDING_Y + itemCount * ROW_HEIGHT_DESKTOP;
    const layout = computePopupLayout({
      triggerRect,
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount,
      selectedIndex: 2,
      rowHeight: ROW_HEIGHT_DESKTOP,
      footerHeight: READONLY_FOOTER_HEIGHT,
    });

    expect(layout.height).toBe(2 * POPUP_BORDER_WIDTH + listContentHeight + READONLY_FOOTER_HEIGHT);
    expect(layout.listClientHeight).toBe(listContentHeight);
    expect(layout.maxScrollTop).toBe(0);
    expect(layout.scrollTop).toBe(0);
    expect(layout.canScrollUp).toBe(false);
    expect(layout.canScrollDown).toBe(false);
    expect(selectedRowViewportTop(layout, 2, ROW_HEIGHT_DESKTOP)).toBe(triggerRect.top);
  });

  it("clears both the 33px readonly footer and 24px bottom arrow on bottom-clamped popups and snaps last item to maxScrollTop", () => {
    const midLayout = computePopupLayout({
      triggerRect: { left: 200, top: 730, width: 300, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 40,
      selectedIndex: 25,
      rowHeight: ROW_HEIGHT_DESKTOP,
      footerHeight: READONLY_FOOTER_HEIGHT,
      bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
    });

    expect(midLayout.canScrollDown).toBe(true);
    expect(midLayout.listClientHeight).toBe(
      midLayout.height - 2 * POPUP_BORDER_WIDTH - READONLY_FOOTER_HEIGHT,
    );
    const midRowBottomInList =
      LIST_PADDING_Y + 25 * ROW_HEIGHT_DESKTOP + ROW_HEIGHT_DESKTOP - midLayout.scrollTop;
    expect(midRowBottomInList).toBeLessThanOrEqual(
      midLayout.listClientHeight - READONLY_DOWN_ARROW_HEIGHT,
    );

    // Omitting bottomArrowHeight when footerHeight > 0 defaults to READONLY_DOWN_ARROW_HEIGHT.
    const defaultArrowLayout = computePopupLayout({
      triggerRect: { left: 200, top: 730, width: 300, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 40,
      selectedIndex: 25,
      rowHeight: ROW_HEIGHT_DESKTOP,
      footerHeight: READONLY_FOOTER_HEIGHT,
    });
    expect(defaultArrowLayout.scrollTop).toBe(midLayout.scrollTop);

    const lastLayout = computePopupLayout({
      triggerRect: { left: 200, top: 745, width: 300, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 40,
      selectedIndex: 39,
      rowHeight: ROW_HEIGHT_DESKTOP,
      footerHeight: READONLY_FOOTER_HEIGHT,
      bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
    });
    expect(lastLayout.scrollTop).toBe(lastLayout.maxScrollTop);
    expect(lastLayout.canScrollDown).toBe(false);
  });

  it("includes READONLY_FOOTER_HEIGHT in edge-slit guard for both long and short readonly lists", () => {
    const longLayout = computePopupLayout({
      triggerRect: { left: 200, top: 740, width: 300, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 20,
      selectedIndex: 0,
      rowHeight: ROW_HEIGHT_DESKTOP,
      footerHeight: READONLY_FOOTER_HEIGHT,
    });

    const expectedLongHeight =
      2 * POPUP_BORDER_WIDTH +
      2 * LIST_PADDING_Y +
      MIN_COMFORTABLE_ROWS * ROW_HEIGHT_DESKTOP +
      READONLY_FOOTER_HEIGHT;
    expect(longLayout.height).toBe(expectedLongHeight);
    expect(longLayout.listClientHeight).toBe(
      2 * LIST_PADDING_Y + MIN_COMFORTABLE_ROWS * ROW_HEIGHT_DESKTOP,
    );
    expect(longLayout.top + longLayout.height).toBe(800 - VIEWPORT_MARGIN);
    expect(longLayout.scrollTop).toBe(0);
    expect(longLayout.canScrollUp).toBe(false);
    expect(longLayout.canScrollDown).toBe(true);

    const shortLayout = computePopupLayout({
      triggerRect: { left: 200, top: 755, width: 300, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 1280,
      viewportHeight: 800,
      itemCount: 3,
      selectedIndex: 0,
      rowHeight: ROW_HEIGHT_DESKTOP,
      footerHeight: READONLY_FOOTER_HEIGHT,
    });

    const expectedShortHeight =
      2 * POPUP_BORDER_WIDTH + 2 * LIST_PADDING_Y + 3 * ROW_HEIGHT_DESKTOP + READONLY_FOOTER_HEIGHT;
    expect(shortLayout.height).toBe(expectedShortHeight);
    expect(shortLayout.maxScrollTop).toBe(0);
    expect(shortLayout.canScrollUp).toBe(false);
    expect(shortLayout.canScrollDown).toBe(false);
  });

  it("keeps selected row inside [0, listClientHeight] on tiny viewports with READONLY_FOOTER_HEIGHT", () => {
    // viewportHeight = 109 -> viewportSpanY = 85 -> listClientHeight = 85 - 2 - 33 = 50 (in [36, 60))
    const bottomClipLayout = computePopupLayout({
      triggerRect: { left: 100, top: 60, width: 260, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 640,
      viewportHeight: 109,
      itemCount: 20,
      selectedIndex: 10,
      rowHeight: ROW_HEIGHT_DESKTOP,
      footerHeight: READONLY_FOOTER_HEIGHT,
      bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
    });
    expect(bottomClipLayout.listClientHeight).toBe(50);
    const bottomRowTop = LIST_PADDING_Y + 10 * ROW_HEIGHT_DESKTOP - bottomClipLayout.scrollTop;
    expect(bottomRowTop).toBeGreaterThanOrEqual(0);
    expect(bottomRowTop + ROW_HEIGHT_DESKTOP).toBeLessThanOrEqual(
      bottomClipLayout.listClientHeight,
    );

    const topClipLayout = computePopupLayout({
      triggerRect: { left: 100, top: 4, width: 260, height: ROW_HEIGHT_DESKTOP },
      viewportWidth: 640,
      viewportHeight: 109,
      itemCount: 20,
      selectedIndex: 10,
      rowHeight: ROW_HEIGHT_DESKTOP,
      footerHeight: READONLY_FOOTER_HEIGHT,
      bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
    });
    expect(topClipLayout.listClientHeight).toBe(50);
    const topRowTop = LIST_PADDING_Y + 10 * ROW_HEIGHT_DESKTOP - topClipLayout.scrollTop;
    expect(topRowTop).toBeGreaterThanOrEqual(0);
    expect(topRowTop + ROW_HEIGHT_DESKTOP).toBeLessThanOrEqual(topClipLayout.listClientHeight);
  });
});

describe("computeScrollTopToRevealWithArrows", () => {
  const rowHeight = ROW_HEIGHT_DESKTOP;
  const itemCount = 30;
  const listContentHeight = 2 * LIST_PADDING_Y + itemCount * rowHeight; // 1088
  const listClientHeight = 300;
  const maxScrollTop = listContentHeight - listClientHeight; // 788

  it("keeps scrollTop unchanged when item is already clearly visible between arrows", () => {
    const currentScrollTop = 200;
    // Item 8: top = 4 + 288 = 292 (in view: 92 >= 28), bottom = 328 (in view: 128 <= 272)
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop,
        listClientHeight,
        listContentHeight,
        itemIndex: 8,
        rowHeight,
      }),
    ).toBe(currentScrollTop);
  });

  it("scrolls up with 28px top arrow clearance and snaps cleanly to 0 for first item", () => {
    // Item 5: top = 4 + 180 = 184; currentScrollTop = 200 -> needs 184 - 28 = 156
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 200,
        listClientHeight,
        listContentHeight,
        itemIndex: 5,
        rowHeight,
      }),
    ).toBe(156);

    // Item 0: top = 4 -> snaps cleanly to 0
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 156,
        listClientHeight,
        listContentHeight,
        itemIndex: 0,
        rowHeight,
      }),
    ).toBe(0);
  });

  it("scrolls down with 28px bottom arrow clearance and snaps cleanly to maxScrollTop for last item", () => {
    // Item 15: bottom = 4 + 16 * 36 = 580; visible bottom clearance = 300 - 28 = 272 -> scrollTop = 308
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 0,
        listClientHeight,
        listContentHeight,
        itemIndex: 15,
        rowHeight,
      }),
    ).toBe(308);

    // Last item (29): snaps cleanly to maxScrollTop
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 308,
        listClientHeight,
        listContentHeight,
        itemIndex: 29,
        rowHeight,
      }),
    ).toBe(maxScrollTop);
  });

  it("reveals items partially occluded behind active 28px top or bottom scroll arrows", () => {
    // currentScrollTop = 200 -> visibleTop = 228, visibleBottom = 472.
    // Item 6: top = 4 + 216 = 220 (>= 200, but < 228 -> occluded by top arrow!) -> scrolls to 192
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 200,
        listClientHeight,
        listContentHeight,
        itemIndex: 6,
        rowHeight,
      }),
    ).toBe(192);

    // Item 13: bottom = 4 + 14 * 36 = 508; try currentScrollTop = 220 -> visibleBottom = 492.
    // Item 13 top = 472, bottom = 508 (<= 520, but > 492 -> occluded by bottom arrow!) -> scrolls to 508 - 272 = 236
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 220,
        listClientHeight,
        listContentHeight,
        itemIndex: 13,
        rowHeight,
      }),
    ).toBe(236);
  });

  it("handles non-scrollable lists, invalid inputs, and tiny viewports without arrow room", () => {
    // maxScrollTop === 0
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 0,
        listClientHeight: 400,
        listContentHeight: 200,
        itemIndex: 2,
        rowHeight,
      }),
    ).toBe(0);

    // itemIndex < 0 and listClientHeight <= 0
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 100,
        listClientHeight,
        listContentHeight,
        itemIndex: -1,
        rowHeight,
      }),
    ).toBe(0);
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 100,
        listClientHeight: 0,
        listContentHeight,
        itemIndex: 5,
        rowHeight,
      }),
    ).toBe(0);

    // hasArrowRoom === false (listClientHeight = 50 < 36 + 28)
    // Item 5: top = 184, bottom = 220; from scrollTop = 0 -> reveals to 220 - 50 + 4 = 174
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 0,
        listClientHeight: 50,
        listContentHeight,
        itemIndex: 5,
        rowHeight,
      }),
    ).toBe(174);
  });

  it("uses 24px bottom clearance and 28px top clearance when bottomArrowHeight is READONLY_DOWN_ARROW_HEIGHT", () => {
    // Item 15: bottom = 4 + 16 * 36 = 580; bottom clearance = 300 - 24 = 276 -> scrollTop = 304
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 0,
        listClientHeight,
        listContentHeight,
        itemIndex: 15,
        rowHeight,
        bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
      }),
    ).toBe(304);

    // Item 13: bottom = 508; at scrollTop = 232, visibleBottom = 232 + 300 - 24 = 508 -> stays unchanged
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 232,
        listClientHeight,
        listContentHeight,
        itemIndex: 13,
        rowHeight,
        bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
      }),
    ).toBe(232);

    // Top clearance still uses SCROLL_ARROW_HEIGHT (28px): Item 5 top = 184 -> 184 - 28 = 156
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 200,
        listClientHeight,
        listContentHeight,
        itemIndex: 5,
        rowHeight,
        bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
      }),
    ).toBe(156);

    // Asymmetric arrow-room boundary: listClientHeight = 62 (hasBottomArrowRoom = 62 >= 60, hasTopArrowRoom = 62 < 64)
    // Scroll down to item 5 (bottom = 220): 220 - (62 - 24) = 182
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 0,
        listClientHeight: 62,
        listContentHeight,
        itemIndex: 5,
        rowHeight,
        bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
      }),
    ).toBe(182);
    // Scroll up from 300 to item 5 (top = 184): no top arrow room -> 184 - 4 = 180
    expect(
      computeScrollTopToRevealWithArrows({
        currentScrollTop: 300,
        listClientHeight: 62,
        listContentHeight,
        itemIndex: 5,
        rowHeight,
        bottomArrowHeight: READONLY_DOWN_ARROW_HEIGHT,
      }),
    ).toBe(180);
  });
});

describe("interaction & keyboard helpers", () => {
  it("identifies navigation keys", () => {
    expect(isNavigationKey("ArrowDown")).toBe(true);
    expect(isNavigationKey("ArrowUp")).toBe(true);
    expect(isNavigationKey("ArrowLeft")).toBe(false);
    expect(isNavigationKey("ArrowRight")).toBe(false);
    expect(isNavigationKey("Home")).toBe(true);
    expect(isNavigationKey("End")).toBe(true);
    expect(isNavigationKey("PageDown")).toBe(true);
    expect(isNavigationKey("PageUp")).toBe(true);
    expect(isNavigationKey("Enter")).toBe(false);
    expect(isNavigationKey("a")).toBe(false);
  });

  it("steps highlight index with wrap-around", () => {
    expect(stepHighlightIndex(0, 1, 5)).toBe(1);
    expect(stepHighlightIndex(4, 1, 5)).toBe(0);
    expect(stepHighlightIndex(0, -1, 5)).toBe(4);
    expect(stepHighlightIndex(-1, 1, 5)).toBe(0);
    expect(stepHighlightIndex(-1, -1, 5)).toBe(4);
    expect(stepHighlightIndex(0, 1, 0)).toBe(-1);
  });

  it("finds case-insensitive prefix typeahead matches wrapping from startIndex + 1", () => {
    const items = [
      { tag: "HK-01" },
      { tag: "JP-01" },
      { tag: "HK-02" },
      { tag: "US-01" },
    ];

    expect(findTypeaheadIndex(items, "hk", 0)).toBe(2);
    expect(findTypeaheadIndex(items, "HK", 2)).toBe(0);
    expect(findTypeaheadIndex(items, "us", -1)).toBe(3);
    expect(findTypeaheadIndex(items, "sg", 0)).toBe(-1);
    expect(findTypeaheadIndex(items, "   ", 0)).toBe(-1);
    expect(findTypeaheadIndex([], "hk", 0)).toBe(-1);
  });
});

describe("OutboundLatencyButton & OutboundSelect SSR markup", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { languages: ["en-US"], language: "en-US" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderWithI18n(node: ReturnType<typeof createElement>) {
    return renderToStaticMarkup(createElement(I18nProvider, null, node));
  }

  it("renders all 5 latency states cleanly without leading dots", () => {
    const baseProps = {
      tag: "US-West",
      delayInfo: null,
      testing: false,
      groupTesting: false,
      failed: false,
      urlTestDisabled: false,
      isMobile: false,
      onTest: () => {},
    };

    const testingHtml = renderWithI18n(
      createElement(OutboundLatencyButton, { ...baseProps, testing: true }),
    );
    expect(testingHtml).toContain("animate-spin");
    expect(testingHtml).toContain('aria-busy="true"');

    const delayHtml = renderWithI18n(
      createElement(OutboundLatencyButton, {
        ...baseProps,
        delayInfo: { label: "42ms", tone: "good" },
      }),
    );
    expect(delayHtml).toContain('<span class="tabular-mono" dir="ltr">42ms</span>');
    expect(delayHtml).toContain("text-status-good");
    expect(delayHtml).not.toContain("rounded-full bg-status-good");

    const failedHtml = renderWithI18n(
      createElement(OutboundLatencyButton, { ...baseProps, failed: true }),
    );
    expect(failedHtml).toContain("Offline");
    expect(failedHtml).toContain("text-status-bad");
    expect(failedHtml).not.toContain("rounded-full bg-status-bad");

    const groupTestingHtml = renderWithI18n(
      createElement(OutboundLatencyButton, { ...baseProps, groupTesting: true }),
    );
    expect(groupTestingHtml).toContain("···");
    expect(groupTestingHtml).toContain("animate-pulse");

    const untestedHtml = renderWithI18n(createElement(OutboundLatencyButton, baseProps));
    expect(untestedHtml).toContain("<svg");
    expect(untestedHtml).not.toContain("Offline");
    expect(untestedHtml).not.toContain("···");
  });

  it("renders empty fallback and uniform pill triggers for selectable and read-only groups", () => {
    const emptyGroup = create(GroupSchema, {
      tag: "Empty",
      type: "selector",
      selectable: true,
      selected: "",
      items: [],
    });
    const emptyHtml = renderWithI18n(
      createElement(OutboundSelect, {
        group: emptyGroup,
        selectedTag: "",
        isSelectionPending: false,
        isOpen: false,
        testingGroup: false,
        urlTestDisabled: false,
        testingTags: new Set<string>(),
        failedTags: new Set<string>(),
        onOpenChange: () => {},
        onTestTag: () => {},
        onSelectItem: () => {},
      }),
    );
    expect(emptyHtml).toContain('data-slot="outbound-select"');
    expect(emptyHtml).toContain("—");
    expect(emptyHtml).not.toContain('role="combobox"');

    const item = create(GroupItemSchema, { tag: "US-01", type: "vless" });
    const selectableGroup = create(GroupSchema, {
      tag: "Proxy",
      type: "selector",
      selectable: true,
      selected: "US-01",
      items: [item],
    });
    const selectableHtml = renderWithI18n(
      createElement(OutboundSelect, {
        group: selectableGroup,
        selectedTag: "US-01",
        isSelectionPending: false,
        isOpen: false,
        testingGroup: false,
        urlTestDisabled: false,
        testingTags: new Set<string>(),
        failedTags: new Set<string>(),
        onOpenChange: () => {},
        onTestTag: () => {},
        onSelectItem: () => {},
      }),
    );
    expect(selectableHtml).toContain("rounded-full");
    expect(selectableHtml).toContain('role="combobox"');
    expect(selectableHtml).not.toContain("aria-readonly");

    const readonlyGroup = create(GroupSchema, {
      tag: "Auto",
      type: "urltest",
      selectable: false,
      selected: "US-01",
      items: [item],
    });
    const readonlyHtml = renderWithI18n(
      createElement(OutboundSelect, {
        group: readonlyGroup,
        selectedTag: "US-01",
        isSelectionPending: false,
        isOpen: false,
        testingGroup: false,
        urlTestDisabled: false,
        testingTags: new Set<string>(),
        failedTags: new Set<string>(),
        onOpenChange: () => {},
        onTestTag: () => {},
        onSelectItem: () => {},
      }),
    );
    expect(readonlyHtml).toContain("rounded-full");
    expect(readonlyHtml).toContain('role="combobox"');
    expect(readonlyHtml).toContain('aria-readonly="true"');

    const pendingItem = create(GroupItemSchema, {
      tag: "US-01",
      type: "vless",
      urlTestDelay: 42,
    });
    const pendingGroup = create(GroupSchema, {
      tag: "Proxy",
      type: "selector",
      selectable: true,
      selected: "US-01",
      items: [pendingItem],
    });
    const pendingHtml = renderWithI18n(
      createElement(OutboundSelect, {
        group: pendingGroup,
        selectedTag: "US-01",
        isSelectionPending: true,
        isOpen: false,
        testingGroup: false,
        urlTestDisabled: false,
        testingTags: new Set<string>(),
        failedTags: new Set<string>(),
        onOpenChange: () => {},
        onTestTag: () => {},
        onSelectItem: () => {},
      }),
    );
    expect(pendingHtml).toContain("animate-spin");
    expect(pendingHtml).not.toContain("lucide-chevron-down");
    expect(pendingHtml).toContain('<span class="tabular-mono" dir="ltr">42ms</span>');
  });
});
