import { useEffect } from "react";

import { isEditableTarget } from "@/lib/dom";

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

/**
 * Work around an iOS standalone PWA WKWebView bug where rotating from landscape
 * back to portrait leaves WKScrollView.contentOffset.y stuck at 0 instead of
 * re-clamping to the negative status-bar inset, hiding the top header behind
 * the status bar / top scroll pocket.
 *
 * Uses a single-pass recovery for each landscape -> portrait transition: as
 * soon as portrait dimensions are live (`innerHeight > innerWidth`), nudges
 * window scroll `0 -> 1 -> 0` across two animation frames (appending a
 * temporary 1px out-of-flow spacer only when the document does not already
 * overflow) so WebKit re-clamps the top inset without resizing `body`/`#root`
 * or flashing the viewport.
 */
export function installStandaloneRotationFix(): () => void {
  if (!isStandaloneDisplayMode() || typeof document === "undefined") {
    return () => {};
  }

  let previousOrientation: Orientation = readOrientation().orientation;
  let lastWidth = readViewportDimensions().width;
  let pendingTransition = false;
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  let nudgeRaf1: number | null = null;
  let nudgeRaf2: number | null = null;
  let nudgeScrolled = false;
  let activeSpacer: HTMLDivElement | null = null;

  const clearExpiryTimer = () => {
    if (expiryTimer !== null) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  };

  const clearTransition = () => {
    clearExpiryTimer();
    pendingTransition = false;
  };

  const removeActiveSpacer = () => {
    if (activeSpacer !== null) {
      activeSpacer.remove();
      activeSpacer = null;
    }
  };

  const finishNudge = () => {
    nudgeScrolled = false;
    try {
      window.scrollTo(0, 0);
    } finally {
      removeActiveSpacer();
    }
  };

  const cancelInFlightNudge = () => {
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
    if (nudgeScrolled) {
      finishNudge();
    } else {
      removeActiveSpacer();
    }
  };

  const cancelPendingNudge = () => {
    clearTransition();
    cancelInFlightNudge();
  };

  const performRecoveryNudge = (): void => {
    const dimensions = readViewportDimensions();
    if (readOrientation().orientation !== "portrait" || !hasPortraitDimensions(dimensions)) {
      return;
    }
    if (isEditableTarget(document.activeElement)) {
      return;
    }

    cancelInFlightNudge();

    const isScrolled = typeof window.scrollY === "number" && window.scrollY !== 0;
    if (isScrolled) {
      window.scrollTo(0, 0);
      return;
    }

    const docEl = document.documentElement;
    const needsSpacer = !docEl || docEl.scrollHeight <= docEl.clientHeight;
    const body = document.body;
    if (needsSpacer && !body) {
      return;
    }

    if (needsSpacer && body) {
      const spacer = document.createElement("div");
      spacer.setAttribute("aria-hidden", "true");
      spacer.style.position = "absolute";
      spacer.style.top = "100%";
      spacer.style.left = "0";
      spacer.style.width = "1px";
      spacer.style.height = "1px";
      spacer.style.pointerEvents = "none";
      spacer.style.visibility = "hidden";
      body.appendChild(spacer);
      activeSpacer = spacer;
      // Flush layout so WebKit registers the 1px scroll range before scrolling.
      void (docEl ?? body).scrollHeight;
    }

    try {
      window.scrollTo(0, 1);
    } catch {
      removeActiveSpacer();
      return;
    }
    nudgeScrolled = true;

    if (typeof requestAnimationFrame === "function") {
      // Wait for Frame N to paint/commit scrollY = 1 to iOS UIProcess
      // (WKScrollView) before resetting to (0, 0) and removing any spacer on
      // Frame N+1.
      try {
        nudgeRaf1 = requestAnimationFrame(() => {
          nudgeRaf1 = null;
          if (!nudgeScrolled) {
            return;
          }
          try {
            nudgeRaf2 = requestAnimationFrame(() => {
              nudgeRaf2 = null;
              if (!nudgeScrolled) {
                return;
              }
              finishNudge();
            });
          } catch {
            finishNudge();
          }
        });
      } catch {
        finishNudge();
      }
    } else {
      finishNudge();
    }
  };

  const startPortraitTransition = (dimensions: ViewportDimensions) => {
    cancelPendingNudge();

    if (hasPortraitDimensions(dimensions)) {
      performRecoveryNudge();
      return;
    }

    pendingTransition = true;
    expiryTimer = setTimeout(() => {
      clearTransition();
    }, MAX_TRANSITION_WINDOW_MS);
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
      !pendingTransition &&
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

    clearTransition();
    performRecoveryNudge();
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
