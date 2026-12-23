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
export const MAX_SIZER_TAGS = 12;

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

export interface SizerGroupLike {
  readonly selected: string;
  readonly items: ReadonlyArray<{ readonly tag: string }>;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

function isZeroWidthCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) || // Combining Diacritical Marks
    (cp >= 0x200b && cp <= 0x200f) || // Zero-width spaces / ZWJ / ZWNJ / marks
    (cp >= 0xfe00 && cp <= 0xfe0f) || // Variation Selectors
    cp === 0xfeff || // BOM / ZWNBSP
    (cp >= 0x1f3fb && cp <= 0x1f3ff) || // Emoji Fitzpatrick skin-tone modifiers
    (cp >= 0xe0100 && cp <= 0xe01ef) // Variation Selectors Supplement
  );
}

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) || // Hangul Jamo init
    cp === 0x231a ||
    cp === 0x231b ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x23e9 && cp <= 0x23f3) ||
    (cp >= 0x23f8 && cp <= 0x23fa) ||
    cp === 0x25fd ||
    cp === 0x25fe ||
    cp === 0x2614 ||
    cp === 0x2615 ||
    (cp >= 0x2648 && cp <= 0x2653) ||
    cp === 0x267f ||
    cp === 0x2693 ||
    cp === 0x26a1 ||
    cp === 0x26aa ||
    cp === 0x26ab ||
    cp === 0x26bd ||
    cp === 0x26be ||
    cp === 0x26c4 ||
    cp === 0x26c5 ||
    cp === 0x26ce ||
    cp === 0x26d4 ||
    cp === 0x26ea ||
    cp === 0x26f2 ||
    cp === 0x26f3 ||
    cp === 0x26f5 ||
    cp === 0x26fa ||
    cp === 0x26fd ||
    cp === 0x2705 ||
    cp === 0x270a ||
    cp === 0x270b ||
    cp === 0x2728 ||
    cp === 0x274c ||
    cp === 0x274e ||
    (cp >= 0x2753 && cp <= 0x2755) ||
    cp === 0x2757 ||
    (cp >= 0x2795 && cp <= 0x2797) ||
    cp === 0x27b0 ||
    cp === 0x27bf ||
    cp === 0x2b1b ||
    cp === 0x2b1c ||
    cp === 0x2b50 ||
    cp === 0x2b55 ||
    (cp >= 0x2e80 && cp <= 0x303e) || // CJK Radicals..Punctuation
    (cp >= 0x3040 && cp <= 0xa4cf) || // Hiragana, Katakana, Bopomofo, CJK Unified..Yi
    (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul Syllables
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK Compatibility Ideographs
    (cp >= 0xfe10 && cp <= 0xfe19) || // Vertical Forms
    (cp >= 0xfe30 && cp <= 0xfe6f) || // CJK Compatibility Forms
    (cp >= 0xff00 && cp <= 0xff60) || // Fullwidth Forms
    (cp >= 0xffe0 && cp <= 0xffe6) || // Fullwidth Symbols
    cp === 0x1f004 ||
    cp === 0x1f0cf ||
    cp === 0x1f18e ||
    (cp >= 0x1f191 && cp <= 0x1f19a) ||
    (cp >= 0x1f200 && cp <= 0x1f2ff) || // Enclosed Ideographic Supplement
    (cp >= 0x1f300 && cp <= 0x1f64f) || // Misc Symbols & Pictographs, Emoticons
    (cp >= 0x1f680 && cp <= 0x1f6ff) || // Transport & Map Symbols
    (cp >= 0x1f7e0 && cp <= 0x1f7eb) || // Geometric Shapes Extended
    (cp >= 0x1f900 && cp <= 0x1f9ff) || // Supplemental Symbols & Pictographs
    (cp >= 0x1fa70 && cp <= 0x1faff) || // Symbols & Pictographs Extended-A
    (cp >= 0x20000 && cp <= 0x2fffd) || // CJK Extension B..F
    (cp >= 0x30000 && cp <= 0x3fffd) // CJK Extension G+
  );
}

/**
 * Estimates monospace column width for a tag string.
 * CJK, Fullwidth, and Emoji code points count as 2 columns; ASCII, Latin,
 * Cyrillic, Arabic, and Regional Indicator halves (2 per flag = 2) count as 1.
 */
export function estimateMonospaceWidth(text: string): number {
  let width = 0;
  let prevWasZwj = false;

  for (const char of text) {
    const cp = char.codePointAt(0);
    if (cp === undefined) {
      continue;
    }
    if (cp === 0x200d) {
      prevWasZwj = true;
      continue;
    }
    if (isZeroWidthCodePoint(cp)) {
      continue;
    }
    if (prevWasZwj) {
      prevWasZwj = false;
      continue;
    }
    // Regional Indicator Symbols (pairs form one 2-column flag emoji).
    if (cp >= 0x1f1e6 && cp <= 0x1f1ff) {
      width += 1;
      continue;
    }
    width += isWideCodePoint(cp) ? 2 : 1;
  }

  return width;
}

export function selectWidestSizerTags(
  groups: ReadonlyArray<SizerGroupLike>,
  maxCount = MAX_SIZER_TAGS,
): string[] {
  if (maxCount <= 0) {
    return [];
  }

  const unique = new Set<string>();
  for (const group of groups) {
    if (group.selected !== "") {
      unique.add(group.selected);
    }
    for (const item of group.items) {
      if (item.tag !== "") {
        unique.add(item.tag);
      }
    }
  }

  const scored = Array.from(unique, (tag) => ({
    tag,
    width: estimateMonospaceWidth(tag),
  }));

  scored.sort((a, b) => {
    if (b.width !== a.width) {
      return b.width - a.width;
    }
    if (b.tag.length !== a.tag.length) {
      return b.tag.length - a.tag.length;
    }
    return a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0;
  });

  return scored.slice(0, maxCount).map((entry) => entry.tag);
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
