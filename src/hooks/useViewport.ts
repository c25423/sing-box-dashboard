import { useSyncExternalStore } from "react";

export interface ViewportState {
  isLandscapePhone: boolean;
  isPortraitMobile: boolean;
  isMobile: boolean;
}

type ViewportKind = "landscape-phone" | "portrait-mobile" | "desktop";

const LANDSCAPE_PHONE_QUERY = "(orientation: landscape) and (max-height: 500px) and (max-width: 1023px)";
const PORTRAIT_MOBILE_QUERY = "(max-width: 767px)";

const VIEWPORT_SNAPSHOTS: Record<ViewportKind, ViewportState> = {
  "landscape-phone": {
    isLandscapePhone: true,
    isPortraitMobile: false,
    isMobile: true,
  },
  "portrait-mobile": {
    isLandscapePhone: false,
    isPortraitMobile: true,
    isMobile: true,
  },
  desktop: {
    isLandscapePhone: false,
    isPortraitMobile: false,
    isMobile: false,
  },
};

function readViewportKind(): ViewportKind {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "desktop";
  }
  if (window.matchMedia(LANDSCAPE_PHONE_QUERY).matches) {
    return "landscape-phone";
  }
  if (window.matchMedia(PORTRAIT_MOBILE_QUERY).matches) {
    return "portrait-mobile";
  }
  return "desktop";
}

function getSnapshot(): ViewportState {
  return VIEWPORT_SNAPSHOTS[readViewportKind()];
}

function getServerSnapshot(): ViewportState {
  return VIEWPORT_SNAPSHOTS.desktop;
}

function subscribe(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const landscape = window.matchMedia(LANDSCAPE_PHONE_QUERY);
  const portrait = window.matchMedia(PORTRAIT_MOBILE_QUERY);
  landscape.addEventListener("change", listener);
  portrait.addEventListener("change", listener);
  return () => {
    landscape.removeEventListener("change", listener);
    portrait.removeEventListener("change", listener);
  };
}

export function useViewport(): ViewportState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
