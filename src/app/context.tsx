import { createContext, useContext, useEffect, useState } from "react";

import type { DaemonApi } from "../api/daemon";
import { useViewport } from "../hooks/useViewport";
import { loadStoredString, removeStoredValue, saveStoredString } from "../lib/storage";
import { useLatestRef } from "./useLatest";

export const ApiContext = createContext<DaemonApi | null>(null);

export function useApi(): DaemonApi {
  const api = useContext(ApiContext);
  if (!api) {
    throw new Error("missing api context");
  }
  return api;
}

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export type NavigationGuard = (proceed: () => void) => void;

export interface NavigateOptions {
  force?: boolean;
}

const NAV_INDEX_KEY = "__singBoxNavIndex";

interface PendingHistoryAction {
  kind: "revert" | "replay";
  expectedHash: string;
  expectedIndex: number;
}

interface DeferredReplay {
  delta: number;
  expectedHash: string;
  expectedIndex: number;
}

const navigationGuards = new Set<NavigationGuard>();
const locationHashSubscribers = new Set<() => void>();

let pendingHistoryAction: PendingHistoryAction | null = null;
let deferredReplay: DeferredReplay | null = null;
let committedHash = typeof location !== "undefined" ? location.hash : "";
let committedNavIndex = 0;
let approvedTargetHash: string | null = null;
let inProgrammaticNavigate = false;
let syncHashChangeFired = false;

function currentLocationUrl(): string {
  return `${location.pathname}${location.search}${location.hash}`;
}

function readHistoryNavIndex(): number | null {
  if (typeof history === "undefined") {
    return null;
  }
  const state = history.state;
  if (typeof state === "object" && state !== null && NAV_INDEX_KEY in state) {
    const value = (state as Record<string, unknown>)[NAV_INDEX_KEY];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return null;
}

function withHistoryNavIndex(index: number): Record<string, unknown> {
  const current = typeof history !== "undefined" ? history.state : null;
  if (typeof current === "object" && current !== null && !Array.isArray(current)) {
    return { ...(current as Record<string, unknown>), [NAV_INDEX_KEY]: index };
  }
  return { [NAV_INDEX_KEY]: index };
}

function ensureCurrentEntryIndexed() {
  if (typeof history === "undefined" || typeof location === "undefined") {
    return;
  }
  const existing = readHistoryNavIndex();
  if (existing !== null) {
    committedNavIndex = existing;
    return;
  }
  history.replaceState(withHistoryNavIndex(committedNavIndex), "", currentLocationUrl());
}

function notifyLocationHashSubscribers() {
  for (const subscriber of locationHashSubscribers) {
    subscriber();
  }
}

function handlePopState() {
  if (pendingHistoryAction !== null || location.hash !== committedHash) {
    return;
  }
  const index = readHistoryNavIndex();
  if (index !== null) {
    committedNavIndex = index;
  }
}

function handleHashChange() {
  if (inProgrammaticNavigate) {
    syncHashChangeFired = true;
    return;
  }

  const currentHash = location.hash;
  const nextIndex = readHistoryNavIndex();

  if (pendingHistoryAction !== null) {
    const action = pendingHistoryAction;
    pendingHistoryAction = null;
    if (currentHash === action.expectedHash && nextIndex === action.expectedIndex) {
      if (action.kind === "revert") {
        if (deferredReplay !== null) {
          const replay = deferredReplay;
          deferredReplay = null;
          pendingHistoryAction = {
            kind: "replay",
            expectedHash: replay.expectedHash,
            expectedIndex: replay.expectedIndex,
          };
          history.go(replay.delta);
        }
        return;
      }
      committedHash = currentHash;
      committedNavIndex = action.expectedIndex;
      notifyLocationHashSubscribers();
      return;
    }
    deferredReplay = null;
  }

  if (approvedTargetHash === currentHash) {
    approvedTargetHash = null;
    committedHash = currentHash;
    if (nextIndex !== null) {
      committedNavIndex = nextIndex;
    }
    notifyLocationHashSubscribers();
    return;
  }

  if (currentHash === committedHash) {
    if (nextIndex !== null) {
      committedNavIndex = nextIndex;
    }
    return;
  }

  if (navigationGuards.size > 0) {
    const delta = nextIndex !== null ? committedNavIndex - nextIndex : 0;
    if (delta !== 0 && nextIndex !== null) {
      const expectedRevertHash = committedHash;
      const expectedRevertIndex = committedNavIndex;
      const expectedReplayHash = currentHash;
      const expectedReplayIndex = nextIndex;
      pendingHistoryAction = {
        kind: "revert",
        expectedHash: expectedRevertHash,
        expectedIndex: expectedRevertIndex,
      };
      deferredReplay = null;
      history.go(delta);
      runWithNavigationGuard(() => {
        if (pendingHistoryAction?.kind === "revert") {
          deferredReplay = {
            delta: -delta,
            expectedHash: expectedReplayHash,
            expectedIndex: expectedReplayIndex,
          };
          return;
        }
        pendingHistoryAction = {
          kind: "replay",
          expectedHash: expectedReplayHash,
          expectedIndex: expectedReplayIndex,
        };
        deferredReplay = null;
        history.go(-delta);
      });
      return;
    }

    const targetHash = currentHash;
    const directIndex = nextIndex === null ? committedNavIndex + 1 : committedNavIndex;
    committedNavIndex = directIndex;
    history.replaceState(
      withHistoryNavIndex(directIndex),
      "",
      committedHash || `${location.pathname}${location.search}`,
    );
    runWithNavigationGuard(() => {
      history.replaceState(
        withHistoryNavIndex(directIndex),
        "",
        targetHash || `${location.pathname}${location.search}`,
      );
      committedHash = location.hash;
      committedNavIndex = directIndex;
      notifyLocationHashSubscribers();
    });
    return;
  }

  committedHash = currentHash;
  if (nextIndex !== null) {
    committedNavIndex = nextIndex;
  } else {
    const stampedIndex = committedNavIndex + 1;
    committedNavIndex = stampedIndex;
    history.replaceState(withHistoryNavIndex(stampedIndex), "", currentLocationUrl());
  }
  notifyLocationHashSubscribers();
}

export function registerNavigationGuard(guard: NavigationGuard): () => void {
  navigationGuards.add(guard);
  return () => {
    navigationGuards.delete(guard);
  };
}

export function runWithNavigationGuard(proceed: () => void) {
  const guards = [...navigationGuards];
  const run = (index: number) => {
    let next = index;
    while (next < guards.length && !navigationGuards.has(guards[next])) {
      next += 1;
    }
    if (next >= guards.length) {
      proceed();
      return;
    }
    guards[next](() => run(next + 1));
  };
  run(0);
}

export function navigate(path: string, options?: NavigateOptions) {
  if (typeof location === "undefined") {
    return;
  }
  const nextHash = `#/${path}`;
  if (location.hash === nextHash) {
    return;
  }
  const perform = () => {
    pendingHistoryAction = null;
    deferredReplay = null;
    approvedTargetHash = null;
    ensureCurrentEntryIndexed();
    const prevHash = location.hash;
    const nextIndex = committedNavIndex + 1;
    inProgrammaticNavigate = true;
    syncHashChangeFired = false;
    try {
      location.hash = nextHash;
    } finally {
      inProgrammaticNavigate = false;
    }
    const actualHash = location.hash;
    if (actualHash === prevHash) {
      return;
    }
    committedHash = actualHash;
    committedNavIndex = nextIndex;
    if (typeof history !== "undefined") {
      history.replaceState(withHistoryNavIndex(nextIndex), "", currentLocationUrl());
    }
    if (syncHashChangeFired) {
      notifyLocationHashSubscribers();
    } else {
      approvedTargetHash = actualHash;
    }
  };
  if (options?.force) {
    perform();
  } else {
    runWithNavigationGuard(perform);
  }
}

export function subscribeLocationHash(onChange: () => void): () => void {
  if (locationHashSubscribers.size === 0) {
    if (typeof location !== "undefined") {
      committedHash = location.hash;
    }
    const existing = readHistoryNavIndex();
    if (existing !== null) {
      committedNavIndex = existing;
    } else {
      committedNavIndex = 0;
      ensureCurrentEntryIndexed();
    }
    if (typeof window !== "undefined") {
      window.addEventListener("hashchange", handleHashChange);
      window.addEventListener("popstate", handlePopState);
    }
  }
  locationHashSubscribers.add(onChange);
  return () => {
    locationHashSubscribers.delete(onChange);
    if (locationHashSubscribers.size === 0) {
      pendingHistoryAction = null;
      deferredReplay = null;
      approvedTargetHash = null;
      if (typeof window !== "undefined") {
        window.removeEventListener("hashchange", handleHashChange);
        window.removeEventListener("popstate", handlePopState);
      }
    }
  };
}

export function locationHashSnapshot(): string {
  if (navigationGuards.size === 0 && typeof location !== "undefined") {
    committedHash = location.hash;
  }
  return committedHash;
}

export function useNavigationGuard(active: boolean, onBlock: NavigationGuard) {
  const handler = useLatestRef(onBlock);
  useEffect(() => {
    if (!active) {
      return;
    }
    const unregister = registerNavigationGuard((proceed) => handler.current(proceed));
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      unregister();
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [active, handler]);
}

export function useIsMobile(): boolean {
  return useViewport().isMobile;
}

export type ThemePreference = "auto" | "light" | "dark";

const THEME_KEY = "theme";
const LIGHT_SURFACE_HEX = "#ffffff";
const DARK_SURFACE_HEX = "#0a0a0a";

export function loadThemePreference(): ThemePreference {
  const value = loadStoredString(THEME_KEY);
  if (value === "light" || value === "dark") {
    return value;
  }
  return "auto";
}

export function saveThemePreference(preference: ThemePreference) {
  saveStoredString(THEME_KEY, preference);
}

export function applyTheme(preference: ThemePreference) {
  const dark =
    preference === "dark" ||
    (preference === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.dataset.theme = dark ? "dark" : "light";

  const surfaceHex =
    getComputedStyle(root).getPropertyValue("--surface-hex").trim() ||
    (dark ? DARK_SURFACE_HEX : LIGHT_SURFACE_HEX);
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute("content", surfaceHex);
  });

  // iOS/iPadOS 26 WebKit ignores theme-color and samples .statusbar-tint
  // (see globals.css) for both status-bar tinting and top scroll-pocket blur
  // suppression. It only re-samples when a new node enters the render tree:
  // color changes on a registered element go unnoticed, and removals are
  // dropped too (WebKit bug 300965).
  const tint = document.getElementById("statusbar-tint");
  if (tint) {
    const fresh = tint.cloneNode(true) as HTMLElement;
    tint.replaceWith(fresh);
    const flash = fresh.cloneNode(true) as HTMLElement;
    flash.removeAttribute("id");
    document.body.appendChild(flash);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        flash.remove();
      });
    });
  }
}

export const ACCENT_PRESETS = [
  "default",
  "blue",
  "purple",
  "pink",
  "red",
  "orange",
  "yellow",
  "green",
  "graphite",
] as const;

export type AccentPreset = (typeof ACCENT_PRESETS)[number];

export type AccentPreference = AccentPreset | (string & {});

export function isAccentPreset(value: string): value is AccentPreset {
  return (ACCENT_PRESETS as readonly string[]).includes(value);
}

export function normalizeAccentColor(value: string): string | null {
  const hex = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  if (/^[0-9a-f]{6}$/.test(hex)) {
    return `#${hex}`;
  }
  return null;
}

const ACCENT_KEY = "accent";

export function loadAccentPreference(): AccentPreference {
  const value = loadStoredString(ACCENT_KEY);
  if (!value) {
    return "default";
  }
  if (isAccentPreset(value)) {
    return value;
  }
  return normalizeAccentColor(value) ?? "default";
}

export function saveAccentPreference(preference: AccentPreference) {
  if (preference === "default") {
    removeStoredValue(ACCENT_KEY);
  } else {
    saveStoredString(ACCENT_KEY, preference);
  }
}

export function applyAccent(preference: AccentPreference) {
  const root = document.documentElement;
  if (isAccentPreset(preference)) {
    root.dataset.accent = preference;
    root.style.removeProperty("--accent-custom");
    root.style.removeProperty("--accent-custom-foreground");
  } else {
    root.dataset.accent = "custom";
    root.style.setProperty("--accent-custom", preference);
    const channel = (index: number) => {
      const value = parseInt(preference.slice(1 + index * 2, 3 + index * 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
    root.style.setProperty(
      "--accent-custom-foreground",
      luminance > 0.45 ? "#111111" : "#ffffff",
    );
  }
}

export function watchSystemTheme(getPreference: () => ThemePreference): () => void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => applyTheme(getPreference());
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
