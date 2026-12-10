export type DetailPhase = "closed" | "entering" | "opening" | "open" | "closing";

// Safety timeouts slightly exceed the 240ms enter / 180ms exit CSS transitions
// in case transitionend is suppressed (e.g. background tab or canceled layout).
export const DETAIL_ENTER_FALLBACK_MS = 320;
export const DETAIL_EXIT_FALLBACK_MS = 260;

/**
 * Resolve the initial detail phase without running an animation on mount.
 */
export function initialDetailPhase(open: boolean): DetailPhase {
  return open ? "open" : "closed";
}

/**
 * Transition the detail presentation state machine when `open` or motion preference changes.
 */
export function nextDetailPhase(
  current: DetailPhase,
  open: boolean,
  reducedMotion: boolean,
): DetailPhase {
  if (reducedMotion) {
    return open ? "open" : "closed";
  }
  if (open) {
    if (current === "closed") {
      return "entering";
    }
    if (current === "closing") {
      return "opening";
    }
    return current;
  }
  if (current === "entering") {
    return "closed";
  }
  if (current === "opening" || current === "open") {
    return "closing";
  }
  return current;
}

/**
 * Advance the initial entering frame into the active opening transition.
 */
export function beginDetailEnter(current: DetailPhase): DetailPhase {
  return current === "entering" ? "opening" : current;
}

/**
 * Settle an active enter or exit transition once its CSS transition finishes.
 */
export function settleDetailPhase(current: DetailPhase): DetailPhase {
  if (current === "opening") {
    return "open";
  }
  if (current === "closing") {
    return "closed";
  }
  return current;
}

/**
 * Map a rendered phase to the CSS `data-state` attribute driving transitions.
 */
export function detailDataState(
  phase: Exclude<DetailPhase, "closed">,
): "entering" | "open" | "closing" {
  if (phase === "entering") {
    return "entering";
  }
  if (phase === "closing") {
    return "closing";
  }
  return "open";
}

/**
 * Determine whether the mobile detail sheet is allowed to dismiss on Escape
 * (no modal dialog or full-screen overlay is currently stacked above it).
 */
export function canDismissSheetOnEscape(state: {
  openDialogCount: number;
  openOverlayCount: number;
}): boolean {
  return state.openDialogCount === 0 && state.openOverlayCount === 0;
}

/**
 * Determine whether focus should be restored to the saved opener element after a mobile sheet closes.
 */
export function shouldRestoreSheetFocus(state: {
  previousConnected: boolean;
  activeIsNullOrBody: boolean;
  activeInsideSheet: boolean;
}): boolean {
  return state.previousConnected && (state.activeIsNullOrBody || state.activeInsideSheet);
}
