import { useEffect } from "react";

import { isEditableTarget, refreshStatusBarTint } from "@/lib/dom";

export const ROTATION_SETTLE_DELAY_MS = 300;

type Orientation = "landscape" | "portrait";

interface OrientationSnapshot {
  orientation: Orientation;
  fromScreenOrientation: boolean;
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

function readWindowWidth(): number {
  if (typeof window === "undefined" || typeof window.innerWidth !== "number") {
    return 0;
  }
  return window.innerWidth;
}

/**
 * Work around an iOS standalone PWA WKWebView bug where rotating from landscape
 * back to portrait leaves WKScrollView.contentOffset.y stuck at 0 instead of
 * re-clamping to the negative status-bar inset, hiding the top header behind
 * the status bar / top scroll pocket.
 *
 * After a landscape -> portrait transition settles, this refreshes
 * `#statusbar-tint` and forces a 1px outer scroll cycle (or resets directly
 * when already scrolled) so WKScrollView re-clamps cleanly.
 */
export function installStandaloneRotationFix(): () => void {
  if (!isStandaloneDisplayMode() || typeof document === "undefined") {
    return () => {};
  }

  let previousOrientation: Orientation = readOrientation().orientation;
  let lastWidth = readWindowWidth();
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let nudgeRaf1: number | null = null;
  let nudgeRaf2: number | null = null;
  let cleanupTint: (() => void) | null = null;
  let activeMinHeightRestore: { body: HTMLElement; value: string } | null = null;

  const clearSettleTimer = () => {
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
  };

  const restoreMinHeight = () => {
    if (activeMinHeightRestore !== null) {
      const { body, value } = activeMinHeightRestore;
      activeMinHeightRestore = null;
      body.style.minHeight = value;
    }
  };

  const cancelPendingNudge = () => {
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
    if (activeMinHeightRestore !== null) {
      window.scrollTo(0, 0);
      restoreMinHeight();
    }
    if (cleanupTint !== null) {
      cleanupTint();
      cleanupTint = null;
    }
  };

  const performRecoveryNudge = () => {
    if (readOrientation().orientation !== "portrait") {
      return;
    }
    if (isEditableTarget(document.activeElement)) {
      return;
    }

    cancelPendingNudge();
    cleanupTint = refreshStatusBarTint();

    if (typeof window.scrollY === "number" && window.scrollY !== 0) {
      window.scrollTo(0, 0);
      return;
    }

    const body = document.body;
    if (!body) {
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
        });
      });
    } else {
      window.scrollTo(0, 0);
      restoreMinHeight();
    }
  };

  const scheduleRecovery = () => {
    clearSettleTimer();
    settleTimer = setTimeout(() => {
      settleTimer = null;
      performRecoveryNudge();
    }, ROTATION_SETTLE_DELAY_MS);
  };

  const handleViewportChange = () => {
    const { orientation: nextOrientation, fromScreenOrientation } = readOrientation();
    const currentWidth = readWindowWidth();

    // Without screen.orientation, opening or dismissing the software keyboard in
    // portrait can shrink innerHeight below innerWidth while innerWidth stays
    // unchanged (even after the input has already blurred). Ignore that false
    // landscape flip so closing the keyboard never triggers a nudge.
    if (
      !fromScreenOrientation &&
      previousOrientation === "portrait" &&
      nextOrientation === "landscape" &&
      lastWidth > 0 &&
      currentWidth === lastWidth
    ) {
      return;
    }

    if (currentWidth > 0) {
      lastWidth = currentWidth;
    }

    if (nextOrientation === "landscape") {
      previousOrientation = "landscape";
      clearSettleTimer();
      cancelPendingNudge();
      return;
    }

    if (previousOrientation === "landscape") {
      previousOrientation = "portrait";
      scheduleRecovery();
      return;
    }

    // Re-debounce while an in-flight landscape -> portrait rotation is still resizing.
    if (settleTimer !== null) {
      scheduleRecovery();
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

  return () => {
    clearSettleTimer();
    cancelPendingNudge();
    window.removeEventListener("orientationchange", handleViewportChange);
    window.removeEventListener("resize", handleViewportChange);
    if (hasScreenOrientationListener) {
      screenOrientation.removeEventListener("change", handleViewportChange);
    }
    if (hasMediaListener) {
      landscapeMedia.removeEventListener("change", handleViewportChange);
    }
  };
}

export function useStandaloneRotationFix(): void {
  useEffect(() => installStandaloneRotationFix(), []);
}
