import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  installStandaloneRotationFix,
  isStandaloneDisplayMode,
  MAX_TRANSITION_WINDOW_MS,
} from "./useStandaloneRotationFix";

interface FakeStyle {
  minHeight: string;
  position: string;
  top: string;
  left: string;
  width: string;
  height: string;
  pointerEvents: string;
  visibility: string;
}

class FakeHTMLElement {
  tagName: string;
  isContentEditable: boolean;
  contentEditable: string;
  id: string;
  attributes = new Map<string, string>();
  style: FakeStyle;
  children: FakeHTMLElement[] = [];
  removed = false;

  constructor(options?: {
    tagName?: string;
    isContentEditable?: boolean;
    contentEditable?: string;
    id?: string;
    minHeight?: string;
  }) {
    this.tagName = (options?.tagName ?? "DIV").toUpperCase();
    this.isContentEditable = options?.isContentEditable ?? false;
    this.contentEditable = options?.contentEditable ?? "inherit";
    this.id = options?.id ?? "";
    this.style = {
      minHeight: options?.minHeight ?? "",
      position: "",
      top: "",
      left: "",
      width: "",
      height: "",
      pointerEvents: "",
      visibility: "",
    };
  }

  setAttribute = vi.fn((name: string, value: string) => {
    this.attributes.set(name, value);
    if (name === "id") {
      this.id = value;
    }
  });

  getAttribute = vi.fn((name: string) => this.attributes.get(name) ?? null);

  cloneNode = vi.fn(() => {
    return new FakeHTMLElement({
      tagName: this.tagName,
      id: this.id,
      minHeight: this.style.minHeight,
    });
  });

  replaceWith = vi.fn((replacement: FakeHTMLElement) => {
    this.removed = true;
    onReplaceTint?.(this, replacement);
  });

  appendChild = vi.fn((child: FakeHTMLElement) => {
    child.removed = false;
    this.children.push(child);
    return child;
  });

  remove = vi.fn(() => {
    this.removed = true;
    onRemoveNode?.(this);
  });
}

let onReplaceTint: ((oldNode: FakeHTMLElement, nextNode: FakeHTMLElement) => void) | null = null;
let onRemoveNode: ((node: FakeHTMLElement) => void) | null = null;

interface FakeEnvironmentOptions {
  standaloneMedia?: boolean;
  fullscreenMedia?: boolean;
  navigatorStandalone?: boolean;
  initialOrientation?: "portrait" | "landscape";
  withScreenOrientation?: boolean;
  withVisualViewport?: boolean;
  initialScrollY?: number;
  initialMinHeight?: string;
  extraScrollHeight?: number;
  withStatusBarTint?: boolean;
  withBody?: boolean;
}

function setupFakeEnvironment(options: FakeEnvironmentOptions = {}) {
  const {
    standaloneMedia = true,
    fullscreenMedia = false,
    navigatorStandalone = false,
    initialOrientation = "portrait",
    withScreenOrientation = true,
    withVisualViewport = true,
    initialScrollY = 0,
    initialMinHeight = "",
    extraScrollHeight = 0,
    withStatusBarTint = true,
    withBody = true,
  } = options;

  let isLandscape = initialOrientation === "landscape";
  let screenOrientationType = isLandscape ? "landscape-primary" : "portrait-primary";
  let innerWidth = isLandscape ? 852 : 393;
  let innerHeight = isLandscape ? 393 : 852;
  let scrollY = initialScrollY;
  let scrollHeightReads = 0;

  const windowListeners = new Map<string, Set<() => void>>();
  const screenListeners = new Map<string, Set<() => void>>();
  const visualViewportListeners = new Map<string, Set<() => void>>();
  const landscapeMediaListeners = new Set<() => void>();

  const body = new FakeHTMLElement({ tagName: "BODY", minHeight: initialMinHeight });
  const initialStatusBarTint = withStatusBarTint
    ? new FakeHTMLElement({ tagName: "DIV", id: "statusbar-tint" })
    : null;
  let statusBarTint: FakeHTMLElement | null = initialStatusBarTint;
  let tintReplaceCount = 0;

  onReplaceTint = (oldNode, nextNode) => {
    if (statusBarTint === oldNode) {
      statusBarTint = nextNode;
      tintReplaceCount += 1;
    }
  };
  onRemoveNode = (node) => {
    const idx = body.children.indexOf(node);
    if (idx >= 0) {
      body.children.splice(idx, 1);
    }
  };

  let activeElement: FakeHTMLElement | null = withBody ? body : null;

  const hasSpacerAttached = () =>
    body.children.some(
      (child) =>
        child.tagName === "DIV" &&
        child.attributes.get("aria-hidden") === "true" &&
        child.style.position === "absolute" &&
        child.style.top === "100%" &&
        child.style.height === "1px",
    );

  const scrollToHistory: Array<{
    x: number;
    y: number;
    minHeightAtCall: string;
    spacerAttachedAtCall: boolean;
    scrollHeightReadsAtCall: number;
  }> = [];

  const scrollTo = vi.fn((x: number, y: number) => {
    scrollToHistory.push({
      x,
      y,
      minHeightAtCall: body.style.minHeight,
      spacerAttachedAtCall: hasSpacerAttached(),
      scrollHeightReadsAtCall: scrollHeightReads,
    });
    scrollY = y;
  });

  const landscapeMedia = {
    get matches() {
      return isLandscape;
    },
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "change") {
        landscapeMediaListeners.add(listener);
      }
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "change") {
        landscapeMediaListeners.delete(listener);
      }
    }),
  };

  const matchMedia = vi.fn((query: string) => {
    if (query === "(display-mode: standalone)") {
      return {
        matches: standaloneMedia,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
    }
    if (query === "(display-mode: fullscreen)") {
      return {
        matches: fullscreenMedia,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
    }
    if (query === "(orientation: landscape)") {
      return landscapeMedia;
    }
    return {
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  });

  const addWindowListener = vi.fn((type: string, listener: () => void) => {
    let set = windowListeners.get(type);
    if (!set) {
      set = new Set();
      windowListeners.set(type, set);
    }
    set.add(listener);
  });

  const removeWindowListener = vi.fn((type: string, listener: () => void) => {
    windowListeners.get(type)?.delete(listener);
  });

  const fakeVisualViewport = {
    addEventListener: vi.fn((type: string, listener: () => void) => {
      let set = visualViewportListeners.get(type);
      if (!set) {
        set = new Set();
        visualViewportListeners.set(type, set);
      }
      set.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      visualViewportListeners.get(type)?.delete(listener);
    }),
  };

  const fakeWindow = {
    matchMedia,
    scrollTo,
    addEventListener: addWindowListener,
    removeEventListener: removeWindowListener,
    visualViewport: withVisualViewport ? fakeVisualViewport : undefined,
    get innerWidth() {
      return innerWidth;
    },
    get innerHeight() {
      return innerHeight;
    },
    get scrollY() {
      return scrollY;
    },
  };

  const fakeScreenOrientation = {
    get type() {
      return screenOrientationType;
    },
    addEventListener: vi.fn((type: string, listener: () => void) => {
      let set = screenListeners.get(type);
      if (!set) {
        set = new Set();
        screenListeners.set(type, set);
      }
      set.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      screenListeners.get(type)?.delete(listener);
    }),
  };

  const createdElements: FakeHTMLElement[] = [];
  const createElement = vi.fn((tagName: string) => {
    const el = new FakeHTMLElement({ tagName });
    createdElements.push(el);
    return el;
  });

  const getElementById = vi.fn((id: string) => {
    if (id === "statusbar-tint") {
      return statusBarTint;
    }
    return null;
  });

  const fakeDocument = {
    body: withBody ? body : null,
    documentElement: {
      get clientHeight() {
        return innerHeight;
      },
      get scrollHeight() {
        scrollHeightReads += 1;
        return innerHeight + extraScrollHeight + (hasSpacerAttached() ? 1 : 0);
      },
    },
    createElement,
    get activeElement() {
      return activeElement;
    },
    getElementById,
  };

  let nextRafId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  const requestFrame = vi.fn((callback: FrameRequestCallback) => {
    const id = nextRafId;
    nextRafId += 1;
    rafQueue.set(id, callback);
    return id;
  });
  const cancelFrame = vi.fn((id: number) => {
    rafQueue.delete(id);
  });

  vi.stubGlobal("HTMLElement", FakeHTMLElement);
  vi.stubGlobal("window", fakeWindow);
  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("navigator", { standalone: navigatorStandalone });
  vi.stubGlobal("screen", withScreenOrientation ? { orientation: fakeScreenOrientation } : {});
  vi.stubGlobal("requestAnimationFrame", requestFrame);
  vi.stubGlobal("cancelAnimationFrame", cancelFrame);

  const emitWindow = (type: string) => {
    for (const listener of [...(windowListeners.get(type) ?? [])]) {
      listener();
    }
  };

  const emitScreenOrientationChange = () => {
    for (const listener of [...(screenListeners.get("change") ?? [])]) {
      listener();
    }
  };

  const emitLandscapeMediaChange = () => {
    for (const listener of [...landscapeMediaListeners]) {
      listener();
    }
  };

  const emitVisualViewportResize = () => {
    for (const listener of [...(visualViewportListeners.get("resize") ?? [])]) {
      listener();
    }
  };

  return {
    body,
    createElement,
    createdElements,
    getElementById,
    scrollTo,
    scrollToHistory,
    requestFrame,
    cancelFrame,
    addWindowListener,
    removeWindowListener,
    fakeScreenOrientation,
    fakeVisualViewport,
    landscapeMedia,
    initialStatusBarTint,
    get tintReplaceCount() {
      return tintReplaceCount;
    },
    get statusBarTint() {
      return statusBarTint;
    },
    get pendingFrameCount() {
      return rafQueue.size;
    },
    get scrollHeightReads() {
      return scrollHeightReads;
    },
    setActiveElement(element: FakeHTMLElement | null) {
      activeElement = element;
    },
    setScrollY(value: number) {
      scrollY = value;
    },
    setDimensions(width: number, height: number, landscapeMatch = width > height) {
      innerWidth = width;
      innerHeight = height;
      isLandscape = landscapeMatch;
    },
    setScreenOrientation(next: "portrait" | "landscape") {
      screenOrientationType = next === "landscape" ? "landscape-primary" : "portrait-primary";
    },
    rotateTo(
      next: "portrait" | "landscape",
      emitEvents: Array<"orientationchange" | "screen" | "media" | "resize" | "visualViewport"> = [
        "orientationchange",
        "screen",
        "media",
        "resize",
        "visualViewport",
      ],
    ) {
      isLandscape = next === "landscape";
      screenOrientationType = isLandscape ? "landscape-primary" : "portrait-primary";
      innerWidth = isLandscape ? 852 : 393;
      innerHeight = isLandscape ? 393 : 852;
      for (const event of emitEvents) {
        if (event === "orientationchange") {
          emitWindow("orientationchange");
        } else if (event === "screen") {
          emitScreenOrientationChange();
        } else if (event === "media") {
          emitLandscapeMediaChange();
        } else if (event === "resize") {
          emitWindow("resize");
        } else if (event === "visualViewport") {
          emitVisualViewportResize();
        }
      }
    },
    emitResize() {
      emitWindow("resize");
    },
    emitOrientationChange() {
      emitWindow("orientationchange");
    },
    emitScreenOrientationChange,
    emitLandscapeMediaChange,
    emitVisualViewportResize,
    flushFrame() {
      const pending = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, callback] of pending) {
        callback(performance.now());
      }
    },
  };
}

describe("useStandaloneRotationFix", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    onReplaceTint = null;
    onRemoveNode = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("is a no-op outside standalone/fullscreen PWA mode", () => {
    const env = setupFakeEnvironment({
      standaloneMedia: false,
      fullscreenMedia: false,
      navigatorStandalone: false,
      initialOrientation: "landscape",
    });

    expect(isStandaloneDisplayMode()).toBe(false);
    const cleanup = installStandaloneRotationFix();
    expect(env.addWindowListener).not.toHaveBeenCalled();

    env.rotateTo("portrait");
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.createElement).not.toHaveBeenCalled();
    expect(env.body.style.minHeight).toBe("");
    expect(env.statusBarTint).toBe(env.initialStatusBarTint);
    cleanup();
  });

  it("activates for fullscreen display-mode and legacy navigator.standalone", () => {
    setupFakeEnvironment({
      standaloneMedia: false,
      fullscreenMedia: true,
      navigatorStandalone: false,
    });
    expect(isStandaloneDisplayMode()).toBe(true);

    setupFakeEnvironment({
      standaloneMedia: false,
      fullscreenMedia: false,
      navigatorStandalone: true,
    });
    expect(isStandaloneDisplayMode()).toBe(true);
  });

  it("does not trigger on cold portrait launch or portrait -> landscape rotation", () => {
    const env = setupFakeEnvironment({ initialOrientation: "portrait" });
    const cleanup = installStandaloneRotationFix();

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.createElement).not.toHaveBeenCalled();

    env.rotateTo("landscape");
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.createElement).not.toHaveBeenCalled();
    expect(env.body.style.minHeight).toBe("");
    expect(env.body.children).toHaveLength(0);
    cleanup();
  });

  it("recovers immediately (0ms, single pass) with an out-of-flow 1px spacer without mutating body.style.minHeight or #statusbar-tint", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "portrait",
      initialMinHeight: "",
    });
    const cleanup = installStandaloneRotationFix();
    const initialTint = env.initialStatusBarTint;

    // Rotate portrait -> landscape first (no nudge).
    env.rotateTo("landscape");
    vi.advanceTimersByTime(350);
    expect(env.scrollTo).not.toHaveBeenCalled();

    // Rotate landscape -> portrait with all events firing together at 0ms.
    // Single pass must run immediately once — not duplicated by screen/media/resize/visualViewport.
    env.rotateTo("portrait");
    expect(vi.getTimerCount()).toBe(0);
    expect(env.body.style.minHeight).toBe("");
    expect(env.statusBarTint).toBe(initialTint);
    expect(env.tintReplaceCount).toBe(0);
    expect(env.getElementById).not.toHaveBeenCalled();
    expect(initialTint?.cloneNode).not.toHaveBeenCalled();
    expect(initialTint?.replaceWith).not.toHaveBeenCalled();

    // Exact 1px out-of-flow spacer appended to document.body.
    expect(env.createElement).toHaveBeenCalledTimes(1);
    expect(env.createElement).toHaveBeenCalledWith("div");
    expect(env.body.children).toHaveLength(1);
    const spacer = env.body.children[0];
    expect(spacer.tagName).toBe("DIV");
    expect(spacer.getAttribute("aria-hidden")).toBe("true");
    expect(spacer.style.position).toBe("absolute");
    expect(spacer.style.top).toBe("100%");
    expect(spacer.style.left).toBe("0");
    expect(spacer.style.width).toBe("1px");
    expect(spacer.style.height).toBe("1px");
    expect(spacer.style.pointerEvents).toBe("none");
    expect(spacer.style.visibility).toBe("hidden");

    // Layout flushed (needsSpacer check + post-append flush = 2 scrollHeight reads) before scrollTo(0, 1).
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollToHistory[0]).toEqual({
      x: 0,
      y: 1,
      minHeightAtCall: "",
      spacerAttachedAtCall: true,
      scrollHeightReadsAtCall: 2,
    });
    expect(env.pendingFrameCount).toBe(1);

    // Frame 1 commits scrollY = 1 with spacer still attached.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.children).toHaveLength(1);
    expect(env.body.children[0]).toBe(spacer);
    expect(env.body.style.minHeight).toBe("");
    expect(env.pendingFrameCount).toBe(1);

    // Frame 2 resets scroll to (0, 0) while spacer is still attached, then removes spacer.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "",
      spacerAttachedAtCall: true,
      scrollHeightReadsAtCall: 2,
    });
    expect(window.scrollY).toBe(0);
    expect(spacer.removed).toBe(true);
    expect(env.body.children).toHaveLength(0);
    expect(env.body.style.minHeight).toBe("");
    expect(env.pendingFrameCount).toBe(0);

    // No second nudge at 350ms, MAX_TRANSITION_WINDOW_MS, or on subsequent portrait resizes.
    vi.advanceTimersByTime(350);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    env.setDimensions(393, 840, false);
    env.emitResize();
    env.emitVisualViewportResize();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.createElement).toHaveBeenCalledTimes(1);
    expect(env.statusBarTint).toBe(initialTint);
    expect(env.tintReplaceCount).toBe(0);

    cleanup();
  });

  it("triggers recovery immediately after cold landscape launch -> portrait rotation without touching existing body.style.minHeight", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "480px",
    });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);
    expect(env.body.style.minHeight).toBe("480px");
    expect(env.body.children).toHaveLength(1);

    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.children).toHaveLength(1);

    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(window.scrollY).toBe(0);
    expect(env.body.children).toHaveLength(0);
    expect(env.body.style.minHeight).toBe("480px");
    expect(env.pendingFrameCount).toBe(0);

    cleanup();
  });

  it("waits for portrait dimensions when orientationchange fires before dimensions flip, then recovers once on resize or visualViewport.resize", () => {
    // Subcase 1: window.resize delivers portrait dimensions.
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    // orientationchange arrives while innerWidth > innerHeight (852x393).
    env.setScreenOrientation("portrait");
    env.emitOrientationChange();
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.createElement).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    // 80ms later, resize delivers portrait dimensions -> single pass runs immediately.
    vi.advanceTimersByTime(80);
    env.setDimensions(393, 852, false);
    env.emitResize();
    expect(vi.getTimerCount()).toBe(0);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);
    expect(env.body.children).toHaveLength(1);

    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(env.body.children).toHaveLength(0);

    // Subsequent portrait resizes (same or changed height) and timers must NOT nudge again.
    env.emitResize();
    env.setDimensions(393, 840, false);
    env.emitResize();
    env.emitVisualViewportResize();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.createElement).toHaveBeenCalledTimes(1);
    cleanup();

    // Subcase 2: visualViewport.resize delivers portrait dimensions first.
    const env2 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup2 = installStandaloneRotationFix();

    env2.setScreenOrientation("portrait");
    env2.emitOrientationChange();
    expect(env2.scrollTo).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(40);
    env2.setDimensions(393, 852, false);
    env2.emitVisualViewportResize();
    expect(vi.getTimerCount()).toBe(0);
    expect(env2.scrollTo).toHaveBeenCalledTimes(1);
    expect(env2.scrollTo).toHaveBeenCalledWith(0, 1);
    expect(env2.body.children).toHaveLength(1);

    // Subsequent window.resize with same or different portrait dimensions does not nudge again.
    env2.emitResize();
    env2.setDimensions(393, 840, false);
    env2.emitResize();
    expect(env2.scrollTo).toHaveBeenCalledTimes(1);

    env2.flushFrame();
    env2.flushFrame();
    expect(env2.scrollTo).toHaveBeenCalledTimes(2);
    expect(env2.body.children).toHaveLength(0);
    cleanup2();
  });

  it("skips creating a spacer on already-scrollable pages while still completing the double-rAF scroll nudge and mid-nudge cancellation", () => {
    // Subcase 1: normal completion without spacer.
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      extraScrollHeight: 400,
    });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    expect(env.createElement).not.toHaveBeenCalled();
    expect(env.body.children).toHaveLength(0);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollToHistory[0]).toEqual({
      x: 0,
      y: 1,
      minHeightAtCall: "",
      spacerAttachedAtCall: false,
      scrollHeightReadsAtCall: 1,
    });
    expect(env.pendingFrameCount).toBe(1);

    // Frame 1 keeps scrollY = 1.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.pendingFrameCount).toBe(1);

    // Frame 2 resets to (0, 0).
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(window.scrollY).toBe(0);
    expect(env.pendingFrameCount).toBe(0);
    cleanup();

    // Subcase 2: rotating back to landscape mid-nudge (before Frame 1) still resets scrollTo(0, 0).
    const env2 = setupFakeEnvironment({
      initialOrientation: "landscape",
      extraScrollHeight: 400,
    });
    const cleanup2 = installStandaloneRotationFix();

    env2.rotateTo("portrait");
    expect(env2.createElement).not.toHaveBeenCalled();
    expect(window.scrollY).toBe(1);

    env2.rotateTo("landscape");
    expect(env2.scrollTo).toHaveBeenCalledTimes(2);
    expect(env2.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(window.scrollY).toBe(0);
    expect(env2.pendingFrameCount).toBe(0);
    expect(env2.cancelFrame).toHaveBeenCalledTimes(1);
    env2.flushFrame();
    expect(env2.scrollTo).toHaveBeenCalledTimes(2);
    cleanup2();

    // Subcase 3: unmounting mid-nudge (between Frame 1 and Frame 2) still resets scrollTo(0, 0).
    const env3 = setupFakeEnvironment({
      initialOrientation: "landscape",
      extraScrollHeight: 400,
    });
    const cleanup3 = installStandaloneRotationFix();

    env3.rotateTo("portrait");
    env3.flushFrame();
    expect(env3.createElement).not.toHaveBeenCalled();
    expect(window.scrollY).toBe(1);
    expect(env3.pendingFrameCount).toBe(1);

    cleanup3();
    expect(env3.scrollTo).toHaveBeenCalledTimes(2);
    expect(env3.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(window.scrollY).toBe(0);
    expect(env3.pendingFrameCount).toBe(0);
    expect(env3.cancelFrame).toHaveBeenCalledTimes(1);
    env3.flushFrame();
    expect(env3.scrollTo).toHaveBeenCalledTimes(2);
  });

  it("scrolls directly to (0, 0) without creating a spacer when window.scrollY > 0", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialScrollY: 42,
      initialMinHeight: "",
    });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");

    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(window.scrollY).toBe(0);
    expect(env.createElement).not.toHaveBeenCalled();
    expect(env.body.children).toHaveLength(0);
    expect(env.body.style.minHeight).toBe("");
    expect(env.pendingFrameCount).toBe(0);
    expect(env.tintReplaceCount).toBe(0);

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("expires cleanly at 1500ms if portrait dimensions never arrive, and cancels expiryTimer on unmount", () => {
    // Subcase 1: portrait dimensions arrive before expiry (500ms) -> recovers once.
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.setScreenOrientation("portrait");
    env.emitOrientationChange();
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(500);
    expect(env.scrollTo).not.toHaveBeenCalled();

    env.setDimensions(393, 852, false);
    env.emitResize();
    expect(vi.getTimerCount()).toBe(0);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);

    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(env.body.children).toHaveLength(0);
    cleanup();

    // Subcase 2: portrait dimensions never arrive -> expires at MAX_TRANSITION_WINDOW_MS (1500ms).
    const env2 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup2 = installStandaloneRotationFix();

    env2.setScreenOrientation("portrait");
    env2.emitOrientationChange();
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS - 1);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(env2.scrollTo).not.toHaveBeenCalled();

    // Late portrait resize after expiry must not trigger a stale nudge.
    env2.setDimensions(393, 852, false);
    env2.emitResize();
    expect(env2.scrollTo).not.toHaveBeenCalled();
    expect(env2.createElement).not.toHaveBeenCalled();
    cleanup2();

    // Subcase 3: unmount while expiryTimer is pending cancels it (1 -> 0).
    const env3 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup3 = installStandaloneRotationFix();

    env3.setScreenOrientation("portrait");
    env3.emitOrientationChange();
    expect(vi.getTimerCount()).toBe(1);

    cleanup3();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    env3.setDimensions(393, 852, false);
    env3.emitResize();
    expect(env3.scrollTo).not.toHaveBeenCalled();
    expect(env3.createElement).not.toHaveBeenCalled();
  });

  it("cancels pendingTransition and expiryTimer if rotated back to landscape before portrait dimensions arrive (with and without screen.orientation)", () => {
    // Subcase 1: with screen.orientation.
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      withScreenOrientation: true,
    });
    const cleanup = installStandaloneRotationFix();

    env.setScreenOrientation("portrait");
    env.emitOrientationChange();
    expect(vi.getTimerCount()).toBe(1);

    env.rotateTo("landscape");
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.createElement).not.toHaveBeenCalled();
    cleanup();

    // Subcase 2: without screen.orientation (width stays 852 while matchMedia flips portrait -> landscape).
    const env2 = setupFakeEnvironment({
      initialOrientation: "landscape",
      withScreenOrientation: false,
    });
    const cleanup2 = installStandaloneRotationFix();

    // Rotate landscape -> portrait while dimensions are still 852x393 (matchMedia flipped first).
    env2.setDimensions(852, 393, false);
    env2.emitLandscapeMediaChange();
    expect(env2.scrollTo).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    // Rotate back to landscape while dimensions are still 852x393 (same innerWidth === lastWidth).
    // The keyboard guard must NOT suppress this cancellation while pendingTransition is armed.
    env2.setDimensions(852, 393, true);
    env2.emitLandscapeMediaChange();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env2.scrollTo).not.toHaveBeenCalled();

    // A genuine landscape -> portrait rotation afterward still recovers cleanly.
    env2.rotateTo("portrait", ["media", "resize", "visualViewport"]);
    expect(env2.scrollTo).toHaveBeenCalledTimes(1);
    expect(env2.scrollTo).toHaveBeenCalledWith(0, 1);
    env2.flushFrame();
    env2.flushFrame();
    expect(env2.scrollTo).toHaveBeenCalledTimes(2);
    expect(env2.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(env2.body.children).toHaveLength(0);
    cleanup2();
  });

  it("resets scrollTo(0, 0) and removes activeSpacer when rotating back to landscape or unmounting mid-nudge (before Frame 1 and between Frame 1 & Frame 2)", () => {
    // Subcase 1: unmount before Frame 1.
    const env1 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup1 = installStandaloneRotationFix();

    env1.rotateTo("portrait");
    expect(env1.scrollTo).toHaveBeenCalledTimes(1);
    expect(env1.body.children).toHaveLength(1);
    expect(env1.pendingFrameCount).toBe(1);
    const spacer1 = env1.body.children[0];

    cleanup1();
    expect(env1.scrollTo).toHaveBeenCalledTimes(2);
    expect(env1.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "",
      spacerAttachedAtCall: true,
      scrollHeightReadsAtCall: 2,
    });
    expect(window.scrollY).toBe(0);
    expect(spacer1.removed).toBe(true);
    expect(env1.body.children).toHaveLength(0);
    expect(env1.pendingFrameCount).toBe(0);
    expect(env1.cancelFrame).toHaveBeenCalledTimes(1);
    expect(env1.removeWindowListener).toHaveBeenCalledWith("orientationchange", expect.any(Function));
    expect(env1.removeWindowListener).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(env1.fakeScreenOrientation.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    expect(env1.landscapeMedia.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    expect(env1.fakeVisualViewport.removeEventListener).toHaveBeenCalledWith(
      "resize",
      expect.any(Function),
    );

    // Further frames and rotations after unmount must do nothing.
    env1.flushFrame();
    env1.rotateTo("landscape");
    env1.rotateTo("portrait");
    expect(env1.scrollTo).toHaveBeenCalledTimes(2);

    // Subcase 2: unmount between Frame 1 and Frame 2.
    const env2 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup2 = installStandaloneRotationFix();

    env2.rotateTo("portrait");
    env2.flushFrame();
    expect(window.scrollY).toBe(1);
    expect(env2.body.children).toHaveLength(1);
    expect(env2.pendingFrameCount).toBe(1);
    const spacer2 = env2.body.children[0];

    cleanup2();
    expect(env2.scrollTo).toHaveBeenCalledTimes(2);
    expect(env2.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "",
      spacerAttachedAtCall: true,
      scrollHeightReadsAtCall: 2,
    });
    expect(window.scrollY).toBe(0);
    expect(spacer2.removed).toBe(true);
    expect(env2.body.children).toHaveLength(0);
    expect(env2.pendingFrameCount).toBe(0);
    expect(env2.cancelFrame).toHaveBeenCalledTimes(1);
    env2.flushFrame();
    expect(env2.scrollTo).toHaveBeenCalledTimes(2);

    // Subcase 3: rotate back to landscape before Frame 1, then rotate portrait again.
    const env3 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup3 = installStandaloneRotationFix();

    env3.rotateTo("portrait");
    const spacer3a = env3.body.children[0];
    expect(window.scrollY).toBe(1);

    env3.rotateTo("landscape");
    expect(env3.scrollTo).toHaveBeenCalledTimes(2);
    expect(env3.scrollToHistory[1].spacerAttachedAtCall).toBe(true);
    expect(window.scrollY).toBe(0);
    expect(spacer3a.removed).toBe(true);
    expect(env3.body.children).toHaveLength(0);
    expect(env3.pendingFrameCount).toBe(0);

    // Subcase 4: rotate portrait, advance to Frame 1, rotate landscape between Frame 1 & Frame 2, then portrait again.
    env3.rotateTo("portrait");
    const spacer3b = env3.body.children[0];
    env3.flushFrame();
    expect(window.scrollY).toBe(1);
    expect(env3.body.children).toHaveLength(1);

    env3.rotateTo("landscape");
    expect(env3.scrollTo).toHaveBeenCalledTimes(4);
    expect(env3.scrollToHistory[3].spacerAttachedAtCall).toBe(true);
    expect(window.scrollY).toBe(0);
    expect(spacer3b.removed).toBe(true);
    expect(env3.body.children).toHaveLength(0);
    expect(env3.pendingFrameCount).toBe(0);

    // Subsequent portrait rotation completes cleanly with no leaked spacers.
    env3.rotateTo("portrait");
    expect(env3.body.children).toHaveLength(1);
    env3.flushFrame();
    env3.flushFrame();
    expect(window.scrollY).toBe(0);
    expect(env3.body.children).toHaveLength(0);
    expect(env3.pendingFrameCount).toBe(0);
    cleanup3();
  });

  it("does not trigger on virtual keyboard open/close in portrait (with or without screen.orientation, including visualViewport resize and blurred dismissal)", () => {
    // Case 1: modern iOS with screen.orientation staying portrait-primary and visualViewport resizing.
    const envWithScreen = setupFakeEnvironment({
      initialOrientation: "portrait",
      withScreenOrientation: true,
    });
    const cleanup1 = installStandaloneRotationFix();

    const input = new FakeHTMLElement({ tagName: "INPUT" });
    envWithScreen.setActiveElement(input);
    envWithScreen.emitVisualViewportResize();
    envWithScreen.setDimensions(393, 320, true);
    envWithScreen.emitLandscapeMediaChange();
    envWithScreen.emitVisualViewportResize();
    envWithScreen.emitResize();

    envWithScreen.setActiveElement(envWithScreen.body);
    envWithScreen.setDimensions(393, 852, false);
    envWithScreen.emitLandscapeMediaChange();
    envWithScreen.emitVisualViewportResize();
    envWithScreen.emitResize();

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(envWithScreen.scrollTo).not.toHaveBeenCalled();
    expect(envWithScreen.createElement).not.toHaveBeenCalled();
    cleanup1();

    // Case 2: fallback without screen.orientation when keyboard opens, blurs mid-dismissal, and closes.
    const envWithoutScreen = setupFakeEnvironment({
      initialOrientation: "portrait",
      withScreenOrientation: false,
    });
    const cleanup2 = installStandaloneRotationFix();

    const input2 = new FakeHTMLElement({ tagName: "INPUT" });
    envWithoutScreen.setActiveElement(input2);
    envWithoutScreen.setDimensions(393, 320, true);
    envWithoutScreen.emitLandscapeMediaChange();
    envWithoutScreen.emitVisualViewportResize();
    envWithoutScreen.emitResize();

    // Tapping "Done" blurs activeElement before keyboard finishes closing (still wider than tall).
    envWithoutScreen.setActiveElement(envWithoutScreen.body);
    envWithoutScreen.setDimensions(393, 360, true);
    envWithoutScreen.emitVisualViewportResize();
    envWithoutScreen.emitResize();

    // Keyboard finishes closing back to full portrait height.
    envWithoutScreen.setDimensions(393, 852, false);
    envWithoutScreen.emitLandscapeMediaChange();
    envWithoutScreen.emitVisualViewportResize();
    envWithoutScreen.emitResize();

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    envWithoutScreen.flushFrame();
    envWithoutScreen.flushFrame();

    expect(envWithoutScreen.scrollTo).not.toHaveBeenCalled();
    expect(envWithoutScreen.createElement).not.toHaveBeenCalled();
    expect(envWithoutScreen.body.style.minHeight).toBe("");

    // A genuine landscape -> portrait rotation afterward (innerWidth changes) still recovers immediately.
    envWithoutScreen.rotateTo("landscape", ["media", "resize", "visualViewport"]);
    envWithoutScreen.rotateTo("portrait", ["media", "resize", "visualViewport"]);
    expect(envWithoutScreen.scrollTo).toHaveBeenCalledTimes(1);
    expect(envWithoutScreen.scrollTo).toHaveBeenCalledWith(0, 1);
    envWithoutScreen.flushFrame();
    envWithoutScreen.flushFrame();
    expect(envWithoutScreen.scrollTo).toHaveBeenCalledTimes(2);
    expect(envWithoutScreen.scrollTo).toHaveBeenLastCalledWith(0, 0);
    cleanup2();
  });

  it.each([
    ["INPUT", () => new FakeHTMLElement({ tagName: "INPUT" })],
    ["TEXTAREA", () => new FakeHTMLElement({ tagName: "TEXTAREA" })],
    ["SELECT", () => new FakeHTMLElement({ tagName: "SELECT" })],
    ["isContentEditable", () => new FakeHTMLElement({ tagName: "DIV", isContentEditable: true })],
    [
      'contentEditable="true"',
      () => new FakeHTMLElement({ tagName: "DIV", contentEditable: "true" }),
    ],
    [
      'contentEditable="plaintext-only"',
      () => new FakeHTMLElement({ tagName: "DIV", contentEditable: "plaintext-only" }),
    ],
  ])(
    "skips recovery nudge and disarms pendingTransition when an editable element (%s) is focused",
    (_label, createElement) => {
      // Subcase 1: portrait dimensions already present at rotation -> skips nudge, no pending transition.
      const env = setupFakeEnvironment({ initialOrientation: "landscape" });
      const cleanup = installStandaloneRotationFix();

      env.setActiveElement(createElement());
      env.rotateTo("portrait");
      expect(vi.getTimerCount()).toBe(0);
      expect(env.scrollTo).not.toHaveBeenCalled();
      expect(env.createElement).not.toHaveBeenCalled();

      // Blurring / dismissing the keyboard afterward must NOT trigger a stale nudge.
      env.setActiveElement(env.body);
      env.setDimensions(393, 852, false);
      env.emitVisualViewportResize();
      env.emitResize();
      vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
      env.flushFrame();
      expect(env.scrollTo).not.toHaveBeenCalled();
      expect(env.createElement).not.toHaveBeenCalled();
      cleanup();

      // Subcase 2: delayed portrait dimensions arrive while editable element is focused -> skips AND disarms pendingTransition.
      const env2 = setupFakeEnvironment({ initialOrientation: "landscape" });
      const cleanup2 = installStandaloneRotationFix();

      env2.setActiveElement(createElement());
      env2.setScreenOrientation("portrait");
      env2.emitOrientationChange();
      expect(vi.getTimerCount()).toBe(1);

      vi.advanceTimersByTime(80);
      env2.setDimensions(393, 852, false);
      env2.emitResize();
      expect(vi.getTimerCount()).toBe(0);
      expect(env2.scrollTo).not.toHaveBeenCalled();
      expect(env2.createElement).not.toHaveBeenCalled();

      // Blurring / dismissing keyboard later must NOT trigger a stale nudge.
      env2.setActiveElement(env2.body);
      env2.setDimensions(393, 840, false);
      env2.emitVisualViewportResize();
      env2.emitResize();
      vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
      env2.flushFrame();
      expect(env2.scrollTo).not.toHaveBeenCalled();
      expect(env2.createElement).not.toHaveBeenCalled();
      cleanup2();
    },
  );

  it("guards safely with zero side effects when document.body is missing and a spacer is needed", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      withBody: false,
      extraScrollHeight: 0,
    });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.createElement).not.toHaveBeenCalled();
    expect(env.pendingFrameCount).toBe(0);
    cleanup();
  });

  it("falls back synchronously to (0, 1) -> (0, 0) and removes spacer immediately when requestAnimationFrame is unavailable", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    vi.stubGlobal("requestAnimationFrame", undefined);
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory).toEqual([
      {
        x: 0,
        y: 1,
        minHeightAtCall: "",
        spacerAttachedAtCall: true,
        scrollHeightReadsAtCall: 2,
      },
      {
        x: 0,
        y: 0,
        minHeightAtCall: "",
        spacerAttachedAtCall: true,
        scrollHeightReadsAtCall: 2,
      },
    ]);
    expect(window.scrollY).toBe(0);
    expect(env.createdElements).toHaveLength(1);
    expect(env.createdElements[0].removed).toBe(true);
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    cleanup();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
  });

  it("resets scrollTo(0, 0) and removes activeSpacer immediately with zero leaks if requestAnimationFrame throws on Frame 1", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    env.requestFrame.mockImplementationOnce(() => {
      throw new Error("rAF frame 1 failed");
    });
    const cleanup = installStandaloneRotationFix();

    expect(() => env.rotateTo("portrait")).not.toThrow();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory).toEqual([
      {
        x: 0,
        y: 1,
        minHeightAtCall: "",
        spacerAttachedAtCall: true,
        scrollHeightReadsAtCall: 2,
      },
      {
        x: 0,
        y: 0,
        minHeightAtCall: "",
        spacerAttachedAtCall: true,
        scrollHeightReadsAtCall: 2,
      },
    ]);
    expect(window.scrollY).toBe(0);
    expect(env.createdElements).toHaveLength(1);
    expect(env.createdElements[0].removed).toBe(true);
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    cleanup();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
  });

  it("resets scrollTo(0, 0) and removes activeSpacer immediately with zero leaks if requestAnimationFrame throws on Frame 2", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(1);
    const spacer = env.body.children[0];

    env.requestFrame.mockImplementationOnce(() => {
      throw new Error("rAF frame 2 failed");
    });
    expect(() => env.flushFrame()).not.toThrow();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "",
      spacerAttachedAtCall: true,
      scrollHeightReadsAtCall: 2,
    });
    expect(window.scrollY).toBe(0);
    expect(spacer.removed).toBe(true);
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    cleanup();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
  });

  it("removes activeSpacer and skips scheduling frames if window.scrollTo(0, 1) throws", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    env.scrollTo.mockImplementationOnce(() => {
      throw new Error("scrollTo failed");
    });
    const cleanup = installStandaloneRotationFix();

    expect(() => env.rotateTo("portrait")).not.toThrow();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);
    expect(env.createdElements).toHaveLength(1);
    expect(env.createdElements[0].removed).toBe(true);
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    cleanup();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
  });
});
