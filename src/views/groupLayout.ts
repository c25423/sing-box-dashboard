import { GROUP_COLUMN_OPTIONS } from "../app/groupPreferences";

export const GROUP_MIN_WIDTH = 300;
export const FALLBACK_GROUP_GAP = 8;
export const FALLBACK_ITEM_MIN_WIDTH = 230;
export const FALLBACK_ITEM_GAP = 8;
export const FALLBACK_CARD_CHROME = 30;
export const MAX_GROUP_COLUMNS = GROUP_COLUMN_OPTIONS[GROUP_COLUMN_OPTIONS.length - 1];

// Safety timeouts slightly exceed the 180ms expand / 150ms collapse CSS transitions
// in case transitionend is suppressed (e.g. detached tab or canceled layout).
export const EXPAND_FALLBACK_MS = 240;
export const COLLAPSE_FALLBACK_MS = 210;

export interface LayoutFit {
  groups: number;
  items: number;
}

export interface GroupLayoutMetrics {
  layoutWidth: number;
  maxSteadyGroupColumns: number;
  groupGap: number;
  itemGap: number;
  itemMinWidth: number;
  cardChrome: number;
}

/**
 * Compute how many columns of at least `minWidth` fit in `containerWidth` with `gap` between tracks.
 */
export function computeFitColumns(containerWidth: number, minWidth: number, gap: number): number {
  if (containerWidth <= 0) {
    return 1;
  }
  const fit = Math.max(1, Math.floor((containerWidth + gap) / (minWidth + gap)));
  return Math.min(MAX_GROUP_COLUMNS, fit);
}

/**
 * Compute maximum fitting group and candidate columns matching the CSS Grid auto-fill layout.
 */
export function computeGroupLayoutFit(metrics: GroupLayoutMetrics): LayoutFit {
  const groups = computeFitColumns(metrics.layoutWidth, GROUP_MIN_WIDTH, metrics.groupGap);
  const activeGroupColumns =
    metrics.maxSteadyGroupColumns <= 1 ? 1 : Math.min(metrics.maxSteadyGroupColumns, groups);
  const cardOuterWidth =
    (metrics.layoutWidth - (activeGroupColumns - 1) * metrics.groupGap) / activeGroupColumns;
  const items = computeFitColumns(
    cardOuterWidth - metrics.cardChrome,
    metrics.itemMinWidth,
    metrics.itemGap,
  );
  return { groups, items };
}

export type ExpandPhase = "collapsed" | "entering" | "expanding" | "expanded" | "collapsing";

/**
 * Resolve the initial expand phase without running an animation on mount.
 */
export function initialExpandPhase(open: boolean, hasContent: boolean): ExpandPhase {
  return open && hasContent ? "expanded" : "collapsed";
}

/**
 * Transition the expand state machine when `open`, `hasContent`, or motion preference changes.
 */
export function nextExpandPhase(
  current: ExpandPhase,
  open: boolean,
  hasContent: boolean,
  reducedMotion: boolean,
): ExpandPhase {
  if (!hasContent) {
    return "collapsed";
  }
  if (reducedMotion) {
    return open ? "expanded" : "collapsed";
  }
  if (open) {
    if (current === "collapsed") {
      return "entering";
    }
    if (current === "collapsing") {
      return "expanding";
    }
    return current;
  }
  if (current === "entering") {
    return "collapsed";
  }
  if (current === "expanding" || current === "expanded") {
    return "collapsing";
  }
  return current;
}

/**
 * Settle an active expand/collapse transition once its CSS transition finishes.
 */
export function settleExpandPhase(current: ExpandPhase): ExpandPhase {
  if (current === "expanding") {
    return "expanded";
  }
  if (current === "collapsing") {
    return "collapsed";
  }
  return current;
}
