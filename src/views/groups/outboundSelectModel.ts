export const VIRTUALIZE_THRESHOLD = 40;
export const ROW_HEIGHT_DESKTOP = 36; // h-9
export const ROW_HEIGHT_MOBILE = 40; // h-10
export const POPUP_BORDER_WIDTH = 1;
export const LIST_PADDING_Y = 4; // p-1
export const SCROLL_ARROW_HEIGHT = 28; // h-7
export const READONLY_FOOTER_HEIGHT = 33; // h-[33px]: pt-2 (8) + leading-[15px] (15) + pb-2.5 (10)
export const READONLY_DOWN_ARROW_HEIGHT = 24; // h-6
export const VIEWPORT_MARGIN = 12;
export const SCROLL_EDGE_TOLERANCE_PX = 1;
export const MIN_COMFORTABLE_ROWS = 5;

export interface TriggerRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface SafeAreaInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface PopupLayoutInput {
  readonly triggerRect: TriggerRect;
  readonly viewportLeft?: number;
  readonly viewportTop?: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly safeArea?: Partial<SafeAreaInsets>;
  readonly itemCount: number;
  readonly selectedIndex: number;
  readonly rowHeight: number;
  readonly footerHeight?: number;
  readonly bottomArrowHeight?: number;
}

export interface PopupLayout {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly listClientHeight: number;
  readonly listContentHeight: number;
  readonly maxScrollTop: number;
  readonly scrollTop: number;
  readonly canScrollUp: boolean;
  readonly canScrollDown: boolean;
}

export interface RevealWithArrowsInput {
  readonly currentScrollTop: number;
  readonly listClientHeight: number;
  readonly listContentHeight: number;
  readonly itemIndex: number;
  readonly rowHeight: number;
  readonly bottomArrowHeight?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

export function computePopupLayout(input: PopupLayoutInput): PopupLayout {
  const viewportLeft = input.viewportLeft ?? 0;
  const viewportTop = input.viewportTop ?? 0;
  const safeTop = Math.max(0, input.safeArea?.top ?? 0);
  const safeRight = Math.max(0, input.safeArea?.right ?? 0);
  const safeBottom = Math.max(0, input.safeArea?.bottom ?? 0);
  const safeLeft = Math.max(0, input.safeArea?.left ?? 0);

  const minX = viewportLeft + safeLeft + VIEWPORT_MARGIN;
  const maxX = viewportLeft + input.viewportWidth - safeRight - VIEWPORT_MARGIN;
  const minY = viewportTop + safeTop + VIEWPORT_MARGIN;
  const maxY = viewportTop + input.viewportHeight - safeBottom - VIEWPORT_MARGIN;

  const viewportSpanX = Math.max(0, maxX - minX);
  const viewportSpanY = Math.max(0, maxY - minY);

  const width = Math.min(input.triggerRect.width, viewportSpanX);
  const left = clamp(input.triggerRect.left, minX, Math.max(minX, maxX - width));

  const itemCount = Math.max(0, input.itemCount);
  const rowHeight = input.rowHeight;
  const footerHeight = Math.max(0, input.footerHeight ?? 0);
  const bottomArrowHeight = Math.max(
    0,
    input.bottomArrowHeight ??
      (footerHeight > 0 ? READONLY_DOWN_ARROW_HEIGHT : SCROLL_ARROW_HEIGHT),
  );
  const safeSelectedIndex =
    input.selectedIndex >= 0 && input.selectedIndex < itemCount ? input.selectedIndex : 0;

  const targetRowTop = input.triggerRect.top + (input.triggerRect.height - rowHeight) / 2;
  const selectedOffsetInList = LIST_PADDING_Y + safeSelectedIndex * rowHeight;
  const selectedRowBottom = selectedOffsetInList + rowHeight;
  const listContentHeight = 2 * LIST_PADDING_Y + itemCount * rowHeight;
  const naturalPopupHeight = 2 * POPUP_BORDER_WIDTH + listContentHeight + footerHeight;
  const idealTop = targetRowTop - POPUP_BORDER_WIDTH - selectedOffsetInList;
  const idealBottom = idealTop + naturalPopupHeight;

  let popupTop = clamp(idealTop, minY, maxY);
  let popupBottom = clamp(idealBottom, minY, maxY);

  const comfortableRowsHeight =
    2 * POPUP_BORDER_WIDTH +
    2 * LIST_PADDING_Y +
    Math.min(itemCount, MIN_COMFORTABLE_ROWS) * rowHeight +
    footerHeight;
  const minComfortableHeight = Math.min(
    naturalPopupHeight,
    viewportSpanY,
    comfortableRowsHeight,
  );

  const clampedHeight = popupBottom - popupTop;
  if (clampedHeight < minComfortableHeight) {
    const deficit = minComfortableHeight - clampedHeight;
    const roomAbove = Math.max(0, popupTop - minY);
    const roomBelow = Math.max(0, maxY - popupBottom);
    if (popupBottom >= maxY - 0.5 && roomAbove > 0) {
      const expandUp = Math.min(deficit, roomAbove);
      popupTop -= expandUp;
      const remaining = deficit - expandUp;
      if (remaining > 0) {
        popupBottom = Math.min(maxY, popupBottom + remaining);
      }
    } else {
      const expandDown = Math.min(deficit, roomBelow);
      popupBottom += expandDown;
      const remaining = deficit - expandDown;
      if (remaining > 0) {
        popupTop = Math.max(minY, popupTop - remaining);
      }
    }
  }

  const height = Math.max(0, popupBottom - popupTop);
  const listClientHeight = Math.max(0, height - 2 * POPUP_BORDER_WIDTH - footerHeight);
  const maxScrollTop = Math.max(0, listContentHeight - listClientHeight);

  const exactScrollTop = popupTop + POPUP_BORDER_WIDTH + selectedOffsetInList - targetRowTop;
  let scrollTop = clamp(exactScrollTop, 0, maxScrollTop);

  // Scroll-arrow occlusion guard: if the active top or bottom scroll chevron
  // would overlap the selected row, nudge scrollTop just enough to clear it.
  const canScrollUpInitial = scrollTop > SCROLL_EDGE_TOLERANCE_PX;
  const canScrollDownInitial = scrollTop < maxScrollTop - SCROLL_EDGE_TOLERANCE_PX;
  const rowTopInView = selectedOffsetInList - scrollTop;
  const rowBottomInView = rowTopInView + rowHeight;

  if (
    canScrollUpInitial &&
    rowTopInView < SCROLL_ARROW_HEIGHT &&
    listClientHeight >= rowHeight + SCROLL_ARROW_HEIGHT
  ) {
    const candidate = selectedOffsetInList - SCROLL_ARROW_HEIGHT;
    scrollTop = candidate <= SCROLL_EDGE_TOLERANCE_PX ? 0 : clamp(candidate, 0, maxScrollTop);
  } else if (
    canScrollDownInitial &&
    rowBottomInView > listClientHeight - bottomArrowHeight &&
    listClientHeight >= rowHeight + bottomArrowHeight
  ) {
    const candidate = selectedRowBottom - (listClientHeight - bottomArrowHeight);
    scrollTop =
      candidate >= maxScrollTop - SCROLL_EDGE_TOLERANCE_PX
        ? maxScrollTop
        : clamp(candidate, 0, maxScrollTop);
  } else if (rowBottomInView > listClientHeight && listClientHeight >= rowHeight) {
    scrollTop = Math.min(maxScrollTop, selectedRowBottom - listClientHeight);
  } else if (rowTopInView < 0 && listClientHeight >= rowHeight) {
    scrollTop = Math.max(0, selectedOffsetInList);
  }

  const canScrollUp = scrollTop > SCROLL_EDGE_TOLERANCE_PX;
  const canScrollDown = scrollTop < maxScrollTop - SCROLL_EDGE_TOLERANCE_PX;

  return {
    left,
    top: popupTop,
    width,
    height,
    listClientHeight,
    listContentHeight,
    maxScrollTop,
    scrollTop,
    canScrollUp,
    canScrollDown,
  };
}

export function computeScrollTopToRevealWithArrows(input: RevealWithArrowsInput): number {
  const { currentScrollTop, listClientHeight, listContentHeight, itemIndex, rowHeight } = input;
  const maxScrollTop = Math.max(0, listContentHeight - listClientHeight);
  if (maxScrollTop <= 0 || listClientHeight <= 0 || itemIndex < 0) {
    return 0;
  }

  const bottomArrowHeight = Math.max(0, input.bottomArrowHeight ?? SCROLL_ARROW_HEIGHT);
  const clampedCurrent = clamp(currentScrollTop, 0, maxScrollTop);
  const itemTop = LIST_PADDING_Y + itemIndex * rowHeight;
  const itemBottom = itemTop + rowHeight;

  const hasTopArrowRoom = listClientHeight >= rowHeight + SCROLL_ARROW_HEIGHT;
  const hasBottomArrowRoom = listClientHeight >= rowHeight + bottomArrowHeight;
  const topArrowActive = clampedCurrent > SCROLL_EDGE_TOLERANCE_PX;
  const bottomArrowActive = clampedCurrent < maxScrollTop - SCROLL_EDGE_TOLERANCE_PX;

  const visibleTop =
    clampedCurrent + (topArrowActive && hasTopArrowRoom ? SCROLL_ARROW_HEIGHT : 0);
  const visibleBottom =
    clampedCurrent +
    listClientHeight -
    (bottomArrowActive && hasBottomArrowRoom ? bottomArrowHeight : 0);

  if (itemTop < visibleTop) {
    if (itemTop <= LIST_PADDING_Y) {
      return 0;
    }
    const desired = hasTopArrowRoom ? itemTop - SCROLL_ARROW_HEIGHT : itemTop - LIST_PADDING_Y;
    if (desired <= LIST_PADDING_Y) {
      return 0;
    }
    return clamp(desired, 0, maxScrollTop);
  }

  if (itemBottom > visibleBottom) {
    if (itemBottom >= listContentHeight - LIST_PADDING_Y) {
      return maxScrollTop;
    }
    const desired = hasBottomArrowRoom
      ? itemBottom - (listClientHeight - bottomArrowHeight)
      : itemBottom - listClientHeight + LIST_PADDING_Y;
    if (desired >= maxScrollTop - LIST_PADDING_Y) {
      return maxScrollTop;
    }
    return clamp(desired, 0, maxScrollTop);
  }

  return clampedCurrent;
}

export function stepHighlightIndex(current: number, delta: number, total: number): number {
  if (total <= 0) {
    return -1;
  }
  if (current < 0 || current >= total) {
    return delta >= 0 ? 0 : total - 1;
  }
  return (((current + delta) % total) + total) % total;
}

const NAVIGATION_KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
  "PageDown",
  "PageUp",
]);

export function isNavigationKey(key: string): boolean {
  return NAVIGATION_KEYS.has(key);
}

export function findTypeaheadIndex(
  items: ReadonlyArray<{ readonly tag: string }>,
  query: string,
  startIndex: number,
): number {
  const normalized = query.trim().toLowerCase();
  if (normalized === "" || items.length === 0) {
    return -1;
  }
  const total = items.length;
  const base = startIndex >= 0 && startIndex < total ? (startIndex + 1) % total : 0;
  for (let offset = 0; offset < total; offset += 1) {
    const index = (base + offset) % total;
    if (items[index].tag.toLowerCase().startsWith(normalized)) {
      return index;
    }
  }
  return -1;
}
