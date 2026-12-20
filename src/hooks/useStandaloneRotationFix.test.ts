import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  installStandaloneRotationFix,
  isStandaloneDisplayMode,
  MAX_TRANSITION_WINDOW_MS,
  POST_ANIMATION_SAFETY_DELAY_MS,
} from "./useStandaloneRotationFix";

class FakeHTMLElement {
  tagName: string;
  isContentEditable: boolean;
  contentEditable: string;
  id: string;
  style: { minHeight: string };
  children: FakeHTMLElement[] = [];
  removed = false;

  constructor(options?: {
    tagName?: string;
    isContentEditable?: boolean;
    contentEditable?: string;
    id?: string;
    minHeight?: string;
  }) {
    this.tagName = options?.tagName ?? "DIV";
    this.isContentEditable = options?.isContentEditable ?? false;
    this.contentEditable = options?.contentEditable ?? "inherit";
    this.id = options?.id ?? "";
    this.style = { minHeight: options?.minHeight ?? "" };
  }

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

  removeAttribute = vi.fn((name: string) => {
    if (name === "id") {
      this.id = "";
    }
  });

  appendChild = vi.fn((child: FakeHTMLElement) => {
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
  withStatusBarTint?: boolean;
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
    withStatusBarTint = true,
  } = options;

  let isLandscape = initialOrientation === "landscape";
  let screenOrientationType = isLandscape ? "landscape-primary" : "portrait-primary";
  let innerWidth = isLandscape ? 852 : 393;
  let innerHeight = isLandscape ? 393 : 852;
  let scrollY = initialScrollY;

  const windowListeners = new Map<string, Set<() => void>>();
  const screenListeners = new Map<string, Set<() => void>>();
  const visualViewportListeners = new Map<string, Set<() => void>>();
  const landscapeMediaListeners = new Set<() => void>();

  const body = new FakeHTMLElement({ tagName: "BODY", minHeight: initialMinHeight });
  let statusBarTint: FakeHTMLElement | null = withStatusBarTint
    ? new FakeHTMLElement({ tagName: "DIV", id: "statusbar-tint" })
    : null;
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

  let activeElement: FakeHTMLElement | null = body;

  const scrollToHistory: Array<{
    x: number;
    y: number;
    minHeightAtCall: string;
  }> = [];

  const scrollTo = vi.fn((x: number, y: number) => {
    scrollToHistory.push({ x, y, minHeightAtCall: body.style.minHeight });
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

  const fakeDocument = {
    body,
    documentElement: {
      get scrollHeight() {
        return body.style.minHeight === "calc(100% + 1px)" ? innerHeight + 1 : innerHeight;
      },
    },
    get activeElement() {
      return activeElement;
    },
    getElementById: vi.fn((id: string) => {
      if (id === "statusbar-tint") {
        return statusBarTint;
      }
      return null;
    }),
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
    scrollTo,
    scrollToHistory,
    requestFrame,
    cancelFrame,
    addWindowListener,
    removeWindowListener,
    fakeScreenOrientation,
    fakeVisualViewport,
    landscapeMedia,
    get tintReplaceCount() {
      return tintReplaceCount;
    },
    get statusBarTint() {
      return statusBarTint;
    },
    get pendingFrameCount() {
      return rafQueue.size;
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
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS * 2);
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");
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

    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS * 2);
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);

    env.rotateTo("landscape");
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS * 2);
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");
    cleanup();
  });

  it("fires Pass 1 immediately (0ms) when landscape -> portrait already has portrait dimensions and runs Pass 2 at 350ms", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "portrait",
      initialMinHeight: "480px",
    });
    const cleanup = installStandaloneRotationFix();

    // Rotate portrait -> landscape first (no nudge).
    env.rotateTo("landscape");
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    expect(env.scrollTo).not.toHaveBeenCalled();

    // Rotate landscape -> portrait with all events firing together at 0ms.
    // Pass 1 must run immediately (0ms) once — not duplicated by screen/media/resize/visualViewport.
    env.rotateTo("portrait");
    expect(env.tintReplaceCount).toBe(1);
    expect(env.body.children).toHaveLength(1);
    expect(env.body.children[0].id).toBe("");
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollToHistory[0]).toEqual({
      x: 0,
      y: 1,
      minHeightAtCall: "calc(100% + 1px)",
    });

    // Frame 1 commits the 1px expansion + scrollY = 1 to iOS UIProcess without resetting yet.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.body.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(2);

    // Frame 2 resets scroll to (0, 0) while still expanded, restores minHeight,
    // and removes the temporary statusbar-tint flash element.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("480px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    // Pass 2 safety net has not fired yet at 349ms.
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS - 1);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.tintReplaceCount).toBe(1);

    // Final 1ms triggers Pass 2 at exact 350ms from transition start.
    vi.advanceTimersByTime(1);
    expect(env.tintReplaceCount).toBe(2);
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    expect(env.scrollToHistory[2]).toEqual({
      x: 0,
      y: 1,
      minHeightAtCall: "calc(100% + 1px)",
    });

    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
    expect(env.scrollToHistory[3]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("480px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    // Transition window is now closed; later portrait resizes must not nudge again.
    env.setDimensions(393, 840, false);
    env.emitResize();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
    expect(env.tintReplaceCount).toBe(2);

    cleanup();
  });

  it("waits for portrait dimensions when orientationchange fires before dimensions flip, then fires Pass 1 immediately at 0ms on resize or visualViewport resize", () => {
    // Subcase 1: window.resize delivers portrait dimensions.
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    // orientationchange arrives while innerWidth > innerHeight (852x393).
    env.setScreenOrientation("portrait");
    env.emitOrientationChange();
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);

    // 80ms later, resize delivers portrait dimensions -> Pass 1 runs immediately (0ms after resize).
    vi.advanceTimersByTime(80);
    env.setDimensions(393, 852, false);
    env.emitResize();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);
    expect(env.tintReplaceCount).toBe(1);

    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);

    // Bounded safety net fires at 350ms from orientationchange (270ms after the 80ms resize).
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS - 80 - 1);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 1);
    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
    cleanup();

    // Subcase 2: visualViewport.resize delivers portrait dimensions first.
    const env2 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup2 = installStandaloneRotationFix();

    env2.setScreenOrientation("portrait");
    env2.emitOrientationChange();
    expect(env2.scrollTo).not.toHaveBeenCalled();

    vi.advanceTimersByTime(40);
    env2.setDimensions(393, 852, false);
    env2.emitVisualViewportResize();
    expect(env2.scrollTo).toHaveBeenCalledTimes(1);
    expect(env2.scrollTo).toHaveBeenCalledWith(0, 1);

    // Subsequent window.resize with the exact same dimensions does not duplicate Pass 1.
    env2.emitResize();
    expect(env2.scrollTo).toHaveBeenCalledTimes(1);

    env2.flushFrame();
    env2.flushFrame();
    cleanup2();
  });

  it("does not re-debounce the 350ms safety net on intermediate resizes and allows a clean re-nudge if portrait dimensions change", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "240px",
    });
    const cleanup = installStandaloneRotationFix();

    // t=0: orientationchange arrives with intermediate portrait dimensions (393x800).
    env.setScreenOrientation("portrait");
    env.setDimensions(393, 800, false);
    env.emitOrientationChange();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 1);
    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.body.style.minHeight).toBe("240px");

    // t=150ms: duplicate resize with unchanged dimensions (393x800) does nothing and does not delay safety net.
    vi.advanceTimersByTime(150);
    env.emitResize();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);

    // t=200ms: second portrait resize arrives with changed dimensions (393x852) -> clean re-nudge, no timer reset.
    vi.advanceTimersByTime(50);
    env.setDimensions(393, 852, false);
    env.emitResize();
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 1);
    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
    expect(env.body.style.minHeight).toBe("240px");

    // t=350ms (150ms after the t=200ms resize, 350ms from transition start): safety net still fires on schedule!
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS - 200 - 1);
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(1);
    expect(env.scrollTo).toHaveBeenCalledTimes(5);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 1);

    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(6);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(env.body.style.minHeight).toBe("240px");
    cleanup();
  });

  it("does not clobber an in-flight Pass 1 when Pass 2 fires between rAF1 and rAF2, chaining Pass 2 cleanly after rAF2", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "300px",
    });
    const cleanup = installStandaloneRotationFix();

    // Pass 1 starts immediately at t=0.
    env.rotateTo("portrait");
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollToHistory[0]).toEqual({
      x: 0,
      y: 1,
      minHeightAtCall: "calc(100% + 1px)",
    });

    // Advance past Frame 1 so Pass 1 is between rAF1 and rAF2.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.pendingFrameCount).toBe(2);

    // Safety net fires at 350ms while Pass 1 is mid-flight -> must NOT clobber Pass 1!
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.cancelFrame).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(1);

    // Frame 2 finishes Pass 1 cleanly (scrollTo(0, 0) + restore original minHeight)
    // and schedules Pass 2 on the next frame so Frame 2 commits scrollY = 0 first.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("300px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(1);

    // Frame 3 starts Pass 2 from a clean committed scrollY = 0 baseline.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    expect(env.scrollToHistory[2]).toEqual({
      x: 0,
      y: 1,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(env.tintReplaceCount).toBe(2);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");

    // Frame 4 & Frame 5 complete Pass 2 and restore the original "300px" minHeight.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
    expect(env.scrollToHistory[3]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("300px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    cleanup();
  });

  it("chains a changed-dimensions portrait resize cleanly via followUpRaf when it arrives between Frame 1 and Frame 2 of Pass 1", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "240px",
    });
    const cleanup = installStandaloneRotationFix();

    // t=0: Pass 1 starts with intermediate portrait dimensions (393x800).
    env.setScreenOrientation("portrait");
    env.setDimensions(393, 800, false);
    env.emitOrientationChange();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollToHistory[0]).toEqual({
      x: 0,
      y: 1,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(env.tintReplaceCount).toBe(1);
    expect(env.pendingFrameCount).toBe(2);

    // Advance past Frame 1 so Pass 1 is between Frame 1 and Frame 2.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.pendingFrameCount).toBe(2);

    // Changed portrait dimensions (393x852) arrive mid-flight -> must NOT clobber Pass 1.
    vi.advanceTimersByTime(50);
    env.setDimensions(393, 852, false);
    env.emitResize();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.cancelFrame).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(1);

    // Frame 2 finishes Pass 1 cleanly and schedules the follow-up on Frame 3 via followUpRaf.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("240px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(1);

    // Another changed resize during the 1-frame gap while followUpRaf is pending is coalesced.
    env.setDimensions(393, 850, false);
    env.emitResize();
    env.setDimensions(393, 852, false);
    env.emitResize();
    expect(env.pendingFrameCount).toBe(1);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);

    // Frame 3 starts the chained follow-up nudge from a clean scrollY = 0 baseline.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    expect(env.scrollToHistory[2]).toEqual({
      x: 0,
      y: 1,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(env.tintReplaceCount).toBe(2);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.pendingFrameCount).toBe(2);

    // Frame 4 & Frame 5 complete the follow-up nudge cleanly.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
    expect(env.scrollToHistory[3]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("240px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    // Duplicate resize with the already-nudged 393x852 dimensions does not re-nudge.
    env.emitResize();
    expect(env.scrollTo).toHaveBeenCalledTimes(4);

    cleanup();
  });

  it("cancels a queued follow-up when rotating back to landscape between Frame 1 and Frame 2, or rotating/unmounting during the Frame 2 -> Frame 3 gap", () => {
    // Subcase (a): rotating back to landscape while Pass 2 is queued between Frame 1 and Frame 2.
    const envA = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "310px",
    });
    const cleanupA = installStandaloneRotationFix();

    envA.rotateTo("portrait");
    expect(envA.scrollTo).toHaveBeenCalledTimes(1);
    envA.flushFrame();
    expect(envA.pendingFrameCount).toBe(2);

    // Queue Pass 2 while Pass 1 is between Frame 1 and Frame 2.
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    expect(envA.scrollTo).toHaveBeenCalledTimes(1);

    // Rotating back to landscape must reset scrollY, restore minHeight, and drop the queued follow-up.
    envA.rotateTo("landscape");
    expect(envA.scrollTo).toHaveBeenCalledTimes(2);
    expect(envA.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(envA.body.style.minHeight).toBe("310px");
    expect(envA.body.children).toHaveLength(0);
    expect(envA.pendingFrameCount).toBe(0);
    expect(envA.cancelFrame).toHaveBeenCalledTimes(2);

    envA.flushFrame();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(envA.scrollTo).toHaveBeenCalledTimes(2);
    expect(envA.tintReplaceCount).toBe(1);
    cleanupA();

    // Subcase (b1): rotating back to landscape during the 1-frame gap (followUpRaf pending).
    const envB1 = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "310px",
    });
    const cleanupB1 = installStandaloneRotationFix();

    envB1.rotateTo("portrait");
    envB1.flushFrame();
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    envB1.flushFrame();
    expect(envB1.scrollTo).toHaveBeenCalledTimes(2);
    expect(window.scrollY).toBe(0);
    expect(envB1.body.style.minHeight).toBe("310px");
    expect(envB1.pendingFrameCount).toBe(1);

    envB1.rotateTo("landscape");
    expect(envB1.pendingFrameCount).toBe(0);
    expect(envB1.cancelFrame).toHaveBeenCalledTimes(1);
    expect(envB1.scrollTo).toHaveBeenCalledTimes(2);
    expect(envB1.body.style.minHeight).toBe("310px");

    envB1.flushFrame();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(envB1.scrollTo).toHaveBeenCalledTimes(2);
    expect(envB1.tintReplaceCount).toBe(1);
    cleanupB1();

    // Subcase (b2): unmounting during the 1-frame gap (followUpRaf pending).
    const envB2 = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "310px",
    });
    const cleanupB2 = installStandaloneRotationFix();

    envB2.rotateTo("portrait");
    envB2.flushFrame();
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    envB2.flushFrame();
    expect(envB2.scrollTo).toHaveBeenCalledTimes(2);
    expect(envB2.pendingFrameCount).toBe(1);

    cleanupB2();
    expect(envB2.pendingFrameCount).toBe(0);
    expect(envB2.cancelFrame).toHaveBeenCalledTimes(1);
    expect(envB2.scrollTo).toHaveBeenCalledTimes(2);
    expect(envB2.body.style.minHeight).toBe("310px");

    envB2.flushFrame();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(envB2.scrollTo).toHaveBeenCalledTimes(2);
    expect(envB2.tintReplaceCount).toBe(1);
  });

  it("handles slow rotation where portrait dimensions arrive after 350ms and expires cleanly if dimensions never arrive", () => {
    // Subcase 1: portrait dimensions arrive at 500ms (> 350ms, < MAX_TRANSITION_WINDOW_MS).
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.setScreenOrientation("portrait");
    env.emitOrientationChange();

    // At 350ms, dimensions are still landscape (852x393) -> no nudge yet, stays armed.
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);

    // At 500ms, portrait dimensions arrive -> recovers immediately and closes transition.
    vi.advanceTimersByTime(150);
    env.setDimensions(393, 852, false);
    env.emitResize();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);
    expect(env.tintReplaceCount).toBe(1);

    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);

    // Transition is closed; subsequent portrait resizes must not nudge again.
    env.setDimensions(393, 840, false);
    env.emitResize();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS * 2);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.tintReplaceCount).toBe(1);
    cleanup();

    // Subcase 2: portrait dimensions NEVER arrive -> upper bound expires cleanly.
    const env2 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup2 = installStandaloneRotationFix();

    env2.setScreenOrientation("portrait");
    env2.emitOrientationChange();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env2.scrollTo).not.toHaveBeenCalled();

    // Unrelated portrait resize minutes later must NOT trigger a stale transition.
    vi.advanceTimersByTime(60_000);
    env2.setDimensions(393, 852, false);
    env2.emitResize();
    expect(env2.scrollTo).not.toHaveBeenCalled();
    expect(env2.tintReplaceCount).toBe(0);
    cleanup2();
  });

  it("triggers recovery immediately after cold landscape launch -> portrait rotation", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");

    // Frame 1 preserves scrollY = 1 and expanded minHeight.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");

    // Frame 2 resets scrollY to 0 and restores minHeight.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("");
    expect(env.pendingFrameCount).toBe(0);

    cleanup();
  });

  it("scrolls directly to (0, 0) without mutating body.style.minHeight when window.scrollY > 0", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialScrollY: 42,
      initialMinHeight: "",
    });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");

    expect(env.tintReplaceCount).toBe(1);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(env.body.style.minHeight).toBe("");

    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.body.children).toHaveLength(0);

    // If scrollY is non-zero again when Pass 2 fires, Pass 2 also resets directly without minHeight mutation.
    env.setScrollY(18);
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    expect(env.tintReplaceCount).toBe(2);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(env.body.style.minHeight).toBe("");

    env.flushFrame();
    env.flushFrame();
    expect(env.body.children).toHaveLength(0);
    cleanup();
  });

  it("cancels a pending portrait transition if rotated back to landscape before portrait dimensions arrive", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.setScreenOrientation("portrait");
    env.emitOrientationChange();
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS - 50);

    env.rotateTo("landscape");
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");
    cleanup();
  });

  it("cancels a pending portrait transition without screen.orientation if rotated back to landscape before portrait dimensions arrive", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      withScreenOrientation: false,
    });
    const cleanup = installStandaloneRotationFix();

    // Rotate landscape -> portrait while dimensions are still 852x393 (matchMedia flipped first).
    env.setDimensions(852, 393, false);
    env.emitLandscapeMediaChange();
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    // Rotate back to landscape while dimensions are still 852x393 (same innerWidth === lastWidth).
    // The keyboard guard must NOT suppress this cancellation because portrait dimensions never arrived.
    env.setDimensions(852, 393, true);
    env.emitLandscapeMediaChange();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);

    // A genuine landscape -> portrait rotation afterward still triggers recovery cleanly.
    env.rotateTo("portrait", ["media", "resize", "visualViewport"]);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);
    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);

    cleanup();
  });

  it("closes the transition at 350ms without arming expiryTimer if a virtual keyboard shrinks the viewport after Pass 1", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      withScreenOrientation: true,
    });
    const cleanup = installStandaloneRotationFix();

    // t=0: Pass 1 runs with full portrait dimensions (393x852).
    env.rotateTo("portrait");
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.tintReplaceCount).toBe(1);
    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.pendingFrameCount).toBe(0);
    expect(vi.getTimerCount()).toBe(1);

    // Before t=350ms, virtual keyboard shrinks viewport to 393x320 while screen.orientation stays portrait-primary.
    vi.advanceTimersByTime(200);
    const input = new FakeHTMLElement({ tagName: "INPUT" });
    env.setActiveElement(input);
    env.setDimensions(393, 320, true);
    env.emitVisualViewportResize();
    env.emitResize();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.tintReplaceCount).toBe(1);

    // t=350ms: safetyTimer fires, sees sawPortraitDimensions is already true, and closes the transition (no expiryTimer).
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS - 200);
    expect(vi.getTimerCount()).toBe(0);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.tintReplaceCount).toBe(1);

    // t=900ms: dismissing the keyboard restores 393x852 and must trigger zero nudges.
    vi.advanceTimersByTime(550);
    env.setActiveElement(env.body);
    env.setDimensions(393, 852, false);
    env.emitLandscapeMediaChange();
    env.emitVisualViewportResize();
    env.emitResize();

    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.tintReplaceCount).toBe(1);
    expect(env.pendingFrameCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    cleanup();
  });

  it("does not trigger on virtual keyboard open/close in portrait (including visualViewport resize, with or without screen.orientation)", () => {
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
    expect(envWithScreen.tintReplaceCount).toBe(0);
    cleanup1();

    // Case 2: fallback without screen.orientation when innerHeight shrinks below innerWidth.
    const envWithoutScreen = setupFakeEnvironment({
      initialOrientation: "portrait",
      withScreenOrientation: false,
    });
    const cleanup2 = installStandaloneRotationFix();

    const input2 = new FakeHTMLElement({ tagName: "INPUT" });
    envWithoutScreen.setActiveElement(input2);
    // Width stays 393 while keyboard shrinks height to 320 (< 393).
    envWithoutScreen.setDimensions(393, 320, true);
    envWithoutScreen.emitLandscapeMediaChange();
    envWithoutScreen.emitVisualViewportResize();
    envWithoutScreen.emitResize();

    // Keyboard closes; activeElement returns to body and height restores to 852.
    envWithoutScreen.setActiveElement(envWithoutScreen.body);
    envWithoutScreen.setDimensions(393, 852, false);
    envWithoutScreen.emitLandscapeMediaChange();
    envWithoutScreen.emitVisualViewportResize();
    envWithoutScreen.emitResize();

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(envWithoutScreen.scrollTo).not.toHaveBeenCalled();
    expect(envWithoutScreen.tintReplaceCount).toBe(0);
    cleanup2();
  });

  it("does not trigger on blurred keyboard dismissal without screen.orientation", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "portrait",
      withScreenOrientation: false,
    });
    const cleanup = installStandaloneRotationFix();

    const input = new FakeHTMLElement({ tagName: "INPUT" });
    env.setActiveElement(input);
    env.setDimensions(393, 320, true);
    env.emitLandscapeMediaChange();
    env.emitVisualViewportResize();
    env.emitResize();

    // Tapping "Done" or outside the input blurs activeElement before the keyboard
    // finishes animating closed, producing an intermediate wider-than-tall resize.
    env.setActiveElement(env.body);
    env.setDimensions(393, 360, true);
    env.emitVisualViewportResize();
    env.emitResize();

    // Keyboard finishes closing back to full portrait height.
    env.setDimensions(393, 852, false);
    env.emitLandscapeMediaChange();
    env.emitVisualViewportResize();
    env.emitResize();

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    env.flushFrame();
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");

    // A genuine landscape -> portrait rotation afterward (innerWidth changes) still recovers immediately.
    env.rotateTo("landscape", ["media", "resize", "visualViewport"]);
    env.rotateTo("portrait", ["media", "resize", "visualViewport"]);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 1);
    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollTo).toHaveBeenLastCalledWith(0, 0);

    cleanup();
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
  ])("skips recovery nudge when an editable element (%s) is focused", (_label, createElement) => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.setActiveElement(createElement());
    env.rotateTo("portrait");
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");
    cleanup();
  });

  it("cleans up listeners, pending timers, pending rAFs, flash node, and body.style.minHeight on unmount mid-Pass-1", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "200px",
    });
    const cleanup = installStandaloneRotationFix();

    // Trigger Pass 1 immediately so minHeight is temporarily bumped and rAFs are in flight.
    env.rotateTo("portrait");
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.body.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(2);

    // Unmount mid-Pass-1 before Frame 1 executes.
    cleanup();

    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("200px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);
    expect(env.cancelFrame).toHaveBeenCalledTimes(2);
    expect(env.removeWindowListener).toHaveBeenCalledWith("orientationchange", expect.any(Function));
    expect(env.removeWindowListener).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(env.fakeScreenOrientation.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    expect(env.landscapeMedia.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    expect(env.fakeVisualViewport.removeEventListener).toHaveBeenCalledWith(
      "resize",
      expect.any(Function),
    );

    // Flushing frames, advancing timers past Pass 2, and further rotations must do nothing.
    env.flushFrame();
    env.flushFrame();
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    env.rotateTo("landscape");
    env.rotateTo("portrait");
    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
  });

  it("resets scrollY to 0, restores minHeight, and cancels queued Pass 2 when unmounted between Frame 1 and Frame 2", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "320px",
    });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");

    // Advance past Frame 1 so both nudgeRaf2 and tint raf2 are pending.
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(window.scrollY).toBe(1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.body.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(2);

    // Fire safety timer while Pass 1 is between Frame 1 and Frame 2 so Pass 2 is queued.
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);

    // Cancel between Frame 1 and Frame 2.
    cleanup();

    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.scrollToHistory[1]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("320px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);
    expect(env.cancelFrame).toHaveBeenCalledTimes(2);

    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
  });

  it("cleans up cleanly when unmounted mid-Pass-2", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "280px",
    });
    const cleanup = installStandaloneRotationFix();

    // Complete Pass 1.
    env.rotateTo("portrait");
    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    expect(env.body.style.minHeight).toBe("280px");

    // Start Pass 2 at 350ms and advance to Frame 1.
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    env.flushFrame();
    expect(window.scrollY).toBe(1);
    expect(env.pendingFrameCount).toBe(2);

    // Unmount mid-Pass-2.
    cleanup();
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
    expect(env.scrollToHistory[3]).toEqual({
      x: 0,
      y: 0,
      minHeightAtCall: "calc(100% + 1px)",
    });
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("280px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(4);
  });

  it("handles rapid portrait <-> landscape <-> portrait cycling without corrupting saved minHeight", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "portrait",
      initialMinHeight: "360px",
    });
    const cleanup = installStandaloneRotationFix();

    // Cycle 1: portrait -> landscape -> portrait (Pass 1 starts immediately and reaches Frame 1).
    env.rotateTo("landscape");
    env.rotateTo("portrait");
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(window.scrollY).toBe(1);
    env.flushFrame();
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(window.scrollY).toBe(1);

    // Rotate back to landscape mid-Pass-1: must cancel safety timer, reset scrollY, and restore "360px".
    env.rotateTo("landscape");
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("360px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    // Advancing timers while in landscape must NOT fire cancelled Pass 2.
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS * 2);
    expect(env.body.style.minHeight).toBe("360px");
    const scrollCallsBeforeSecondPortrait = env.scrollTo.mock.calls.length;

    // Cycle 2: landscape -> portrait must still capture and restore "360px", not "calc(100% + 1px)".
    env.rotateTo("portrait");
    expect(env.scrollTo).toHaveBeenCalledTimes(scrollCallsBeforeSecondPortrait + 1);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(window.scrollY).toBe(1);

    env.flushFrame();
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(window.scrollY).toBe(1);

    env.flushFrame();
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("360px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    // Pass 2 for Cycle 2 also completes cleanly and restores "360px".
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    env.flushFrame();
    env.flushFrame();
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("360px");
    expect(env.pendingFrameCount).toBe(0);

    cleanup();
  });

  it("cancels pending safety and slow-rotation expiry timers when unmounted before portrait dimensions arrive", () => {
    // Subcase 1: unmount while safetyTimer is still pending (before 350ms).
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.setScreenOrientation("portrait");
    env.emitOrientationChange();
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS - 50);
    expect(vi.getTimerCount()).toBe(1);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    env.setDimensions(393, 852, false);
    env.emitResize();
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");

    // Subcase 2: unmount after safetyTimer fires (400ms) while slow-rotation expiryTimer is armed.
    const env2 = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup2 = installStandaloneRotationFix();

    env2.setScreenOrientation("portrait");
    env2.emitOrientationChange();
    vi.advanceTimersByTime(POST_ANIMATION_SAFETY_DELAY_MS + 50);
    expect(vi.getTimerCount()).toBe(1);
    cleanup2();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(MAX_TRANSITION_WINDOW_MS);
    env2.setDimensions(393, 852, false);
    env2.emitResize();
    expect(env2.scrollTo).not.toHaveBeenCalled();
    expect(env2.tintReplaceCount).toBe(0);
    expect(env2.body.style.minHeight).toBe("");
  });
});
