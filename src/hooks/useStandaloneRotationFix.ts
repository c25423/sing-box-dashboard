import { useEffect } from "react";

import { isEditableTarget, refreshStatusBarTint } from "@/lib/dom";

export const POST_ANIMATION_SAFETY_DELAY_MS = 350;
export const MAX_TRANSITION_WINDOW_MS = 1500;

type Orientation = "landscape" | "portrait";

interface OrientationSnapshot {
  orientation: Orientation;
  fromScreenOrientation: boolean;
}

interface ViewportDimensions {
  width: number;
  height: number;
}

const STANDALONE_QUERY = "(display-mode: standalone)";
const FULLSCREEN_QUERY = "(display-mode: fullscreen)";
const LANDSCAPE_QUERY = "(orientation: landscape)";

export function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const matchMedia =
    typeof window.matchMedia === "function" ? window.matchMedia.bind(window) : null;
  if (
    matchMedia?.(STANDALONE_QUERY).matches === true ||
    matchMedia?.(FULLSCREEN_QUERY).matches === true
  ) {
    return true;
  }
  return (
    typeof navigator !== "undefined" &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function readOrientation(): OrientationSnapshot {
  const screenType = typeof screen !== "undefined" ? screen.orientation?.type : undefined;
  if (typeof screenType === "string") {
    if (screenType.startsWith("landscape")) {
      return { orientation: "landscape", fromScreenOrientation: true };
    }
    if (screenType.startsWith("portrait")) {
      return { orientation: "portrait", fromScreenOrientation: true };
    }
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return {
      orientation: window.matchMedia(LANDSCAPE_QUERY).matches ? "landscape" : "portrait",
      fromScreenOrientation: false,
    };
  }
  if (typeof window !== "undefined") {
    return {
      orientation: window.innerWidth > window.innerHeight ? "landscape" : "portrait",
      fromScreenOrientation: false,
    };
  }
  return { orientation: "portrait", fromScreenOrientation: false };
}

function readViewportDimensions(): ViewportDimensions {
  if (typeof window === "undefined") {
    return { width: 0, height: 0 };
  }
  return {
    width: typeof window.innerWidth === "number" ? window.innerWidth : 0,
    height: typeof window.innerHeight === "number" ? window.innerHeight : 0,
  };
}

function hasPortraitDimensions({ width, height }: ViewportDimensions): boolean {
  return width > 0 && height > width;
}

function dimensionsEqual(a: ViewportDimensions | null, b: ViewportDimensions): boolean {
  return a !== null && a.width === b.width && a.height === b.height;
}

/**
 * Work around an iOS standalone PWA WKWebView bug where rotating from landscape
 * back to portrait leaves WKScrollView.contentOffset.y stuck at 0 instead of
 * re-clamping to the negative status-bar inset, hiding the top header behind
 * the status bar / top scroll pocket.
 *
 * Uses a two-pass recovery for each landscape -> portrait transition:
 * - Pass 1 (immediate, 0ms): fires as soon as portrait dimensions are live
 *   (`innerHeight > innerWidth`) so the header recovers on the first portrait
 *   paint without a visible disappear -> reappear gap.
 * - Pass 2 (bounded post-animation safety net, 350ms from transition start,
 *   never re-debounced): re-runs once after iOS `_endAnimatedResize` completes
 *   in case UIKit overwrote Pass 1's scroll commit mid-animation.
 */
export function installStandaloneRotationFix(): () => void {
  if (!isStandaloneDisplayMode() || typeof document === "undefined") {
    return () => {};
  }

  let previousOrientation: Orientation = readOrientation().orientation;
  let lastWidth = readViewportDimensions().width;
  let pendingTransition = false;
  let sawPortraitDimensions = false;
  let lastNudgedDimensions: ViewportDimensions | null = null;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  let nudgeRaf1: number | null = null;
  let nudgeRaf2: number | null = null;
  let followUpRaf: number | null = null;
  let pendingFollowUpNudge = false;
  let cleanupTint: (() => void) | null = null;
  let activeMinHeightRestore: { body: HTMLElement; value: string } | null = null;

  const isNudgeInFlight = () =>
    nudgeRaf1 !== null || nudgeRaf2 !== null || activeMinHeightRestore !== null;

  const clearTimers = () => {
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (expiryTimer !== null) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  };

  const clearTransition = () => {
    clearTimers();
    pendingTransition = false;
    sawPortraitDimensions = false;
    lastNudgedDimensions = null;
  };

  const restoreMinHeight = () => {
    if (activeMinHeightRestore !== null) {
      const { body, value } = activeMinHeightRestore;
      activeMinHeightRestore = null;
      body.style.minHeight = value;
    }
  };

  const cancelInFlightNudge = () => {
    pendingFollowUpNudge = false;
    if (nudgeRaf1 !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(nudgeRaf1);
      }
      nudgeRaf1 = null;
    }
    if (nudgeRaf2 !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(nudgeRaf2);
      }
      nudgeRaf2 = null;
    }
    if (followUpRaf !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(followUpRaf);
      }
      followUpRaf = null;
    }
    if (activeMinHeightRestore !== null) {
      window.scrollTo(0, 0);
      restoreMinHeight();
    }
    if (cleanupTint !== null) {
      cleanupTint();
      cleanupTint = null;
    }
  };

  const cancelPendingNudge = () => {
    clearTransition();
    cancelInFlightNudge();
  };

  const performRecoveryNudge = (): void => {
    pendingFollowUpNudge = false;
    const dimensions = readViewportDimensions();
    if (readOrientation().orientation !== "portrait" || !hasPortraitDimensions(dimensions)) {
      return;
    }
    if (isEditableTarget(document.activeElement)) {
      return;
    }

    const isScrolled = typeof window.scrollY === "number" && window.scrollY !== 0;
    const body = document.body;
    if (!isScrolled && !body) {
      return;
    }

    cancelInFlightNudge();
    cleanupTint = refreshStatusBarTint();
    if (pendingTransition) {
      lastNudgedDimensions = dimensions;
    }

    if (isScrolled) {
      window.scrollTo(0, 0);
      return;
    }

    const savedMinHeight = body.style.minHeight;
    activeMinHeightRestore = { body, value: savedMinHeight };
    body.style.minHeight = "calc(100% + 1px)";
    // Flush layout so scrollHeight reflects the temporary 1px expansion before scrolling.
    void document.documentElement?.scrollHeight;
    window.scrollTo(0, 1);

    if (typeof requestAnimationFrame === "function") {
      // Wait for Frame N to paint/commit the 1px expansion and scrollY = 1 to
      // iOS UIProcess (WKScrollView) before resetting on Frame N+1.
      nudgeRaf1 = requestAnimationFrame(() => {
        nudgeRaf1 = null;
        if (activeMinHeightRestore === null) {
          return;
        }
        nudgeRaf2 = requestAnimationFrame(() => {
          nudgeRaf2 = null;
          if (activeMinHeightRestore === null) {
            return;
          }
          window.scrollTo(0, 0);
          restoreMinHeight();
          if (pendingFollowUpNudge) {
            pendingFollowUpNudge = false;
            // Let Frame N+1 commit scrollY = 0 and restored minHeight before
            // starting the follow-up 0 -> 1 -> 0 cycle on the next frame.
            followUpRaf = requestAnimationFrame(() => {
              followUpRaf = null;
              performRecoveryNudge();
            });
          }
        });
      });
    } else {
      window.scrollTo(0, 0);
      restoreMinHeight();
    }
  };

  const runOrChainNudge = () => {
    if (followUpRaf !== null) {
      return;
    }
    if (isNudgeInFlight()) {
      pendingFollowUpNudge = true;
      return;
    }
    performRecoveryNudge();
  };

  const startPortraitTransition = (dimensions: ViewportDimensions) => {
    clearTransition();
    pendingTransition = true;

    // Pass 2: single bounded post-animation safety net (never re-debounced by resizes).
    safetyTimer = setTimeout(() => {
      safetyTimer = null;
      if (!pendingTransition) {
        return;
      }
      if (readOrientation().orientation !== "portrait") {
        clearTransition();
        return;
      }
      if (!hasPortraitDimensions(readViewportDimensions())) {
        if (!sawPortraitDimensions) {
          // Portrait dimensions still haven't arrived (unusually slow rotation):
          // stay armed until they arrive, with a hard upper bound so we never leak.
          expiryTimer = setTimeout(() => {
            clearTransition();
          }, Math.max(0, MAX_TRANSITION_WINDOW_MS - POST_ANIMATION_SAFETY_DELAY_MS));
          return;
        }
        clearTransition();
        return;
      }
      clearTransition();
      runOrChainNudge();
    }, POST_ANIMATION_SAFETY_DELAY_MS);

    // Pass 1: recover immediately as soon as portrait dimensions are live.
    if (hasPortraitDimensions(dimensions)) {
      sawPortraitDimensions = true;
      runOrChainNudge();
    }
  };

  const handleViewportChange = () => {
    const { orientation: nextOrientation, fromScreenOrientation } = readOrientation();
    const dimensions = readViewportDimensions();

    // Without screen.orientation, opening or dismissing the software keyboard in
    // portrait can shrink innerHeight below innerWidth while innerWidth stays
    // unchanged (even after the input has already blurred). Ignore that false
    // landscape flip so closing the keyboard never triggers a nudge.
    if (
      !fromScreenOrientation &&
      previousOrientation === "portrait" &&
      nextOrientation === "landscape" &&
      (!pendingTransition || sawPortraitDimensions) &&
      lastWidth > 0 &&
      dimensions.width === lastWidth
    ) {
      return;
    }

    if (dimensions.width > 0) {
      lastWidth = dimensions.width;
    }

    if (nextOrientation === "landscape") {
      previousOrientation = "landscape";
      cancelPendingNudge();
      return;
    }

    if (previousOrientation === "landscape") {
      previousOrientation = "portrait";
      startPortraitTransition(dimensions);
      return;
    }

    if (!pendingTransition || !hasPortraitDimensions(dimensions)) {
      return;
    }

    sawPortraitDimensions = true;

    // Slow rotation: safety-net timer already elapsed before portrait dimensions
    // arrived. Recover immediately on arrival and close the transition window.
    if (safetyTimer === null) {
      clearTransition();
      runOrChainNudge();
      return;
    }

    // Within the active transition window: run Pass 1 as soon as portrait
    // dimensions first arrive, or re-nudge if portrait dimensions changed after
    // Pass 1 (without resetting the bounded safety-net timer).
    if (!dimensionsEqual(lastNudgedDimensions, dimensions)) {
      runOrChainNudge();
    }
  };

  window.addEventListener("orientationchange", handleViewportChange);
  window.addEventListener("resize", handleViewportChange);

  const screenOrientation = typeof screen !== "undefined" ? screen.orientation : undefined;
  const hasScreenOrientationListener =
    typeof screenOrientation?.addEventListener === "function" &&
    typeof screenOrientation?.removeEventListener === "function";
  if (hasScreenOrientationListener) {
    screenOrientation.addEventListener("change", handleViewportChange);
  }

  const landscapeMedia =
    typeof window.matchMedia === "function" ? window.matchMedia(LANDSCAPE_QUERY) : null;
  const hasMediaListener =
    typeof landscapeMedia?.addEventListener === "function" &&
    typeof landscapeMedia?.removeEventListener === "function";
  if (hasMediaListener) {
    landscapeMedia.addEventListener("change", handleViewportChange);
  }

  const visualViewport = window.visualViewport;
  const hasVisualViewportListener =
    typeof visualViewport?.addEventListener === "function" &&
    typeof visualViewport?.removeEventListener === "function";
  if (hasVisualViewportListener) {
    visualViewport.addEventListener("resize", handleViewportChange);
  }

  return () => {
    cancelPendingNudge();
    window.removeEventListener("orientationchange", handleViewportChange);
    window.removeEventListener("resize", handleViewportChange);
    if (hasScreenOrientationListener) {
      screenOrientation.removeEventListener("change", handleViewportChange);
    }
    if (hasMediaListener) {
      landscapeMedia.removeEventListener("change", handleViewportChange);
    }
    if (hasVisualViewportListener) {
      visualViewport.removeEventListener("resize", handleViewportChange);
    }
  };
}

export function useStandaloneRotationFix(): void {
  useEffect(() => installStandaloneRotationFix(), []);
}
