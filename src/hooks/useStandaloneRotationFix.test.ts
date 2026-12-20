import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  installStandaloneRotationFix,
  isStandaloneDisplayMode,
  ROTATION_SETTLE_DELAY_MS,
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

  const fakeWindow = {
    matchMedia,
    scrollTo,
    addEventListener: addWindowListener,
    removeEventListener: removeWindowListener,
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

  return {
    body,
    scrollTo,
    scrollToHistory,
    requestFrame,
    cancelFrame,
    addWindowListener,
    removeWindowListener,
    fakeScreenOrientation,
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
    rotateTo(next: "portrait" | "landscape", emitEvents: Array<"orientationchange" | "screen" | "media" | "resize"> = ["orientationchange", "screen", "media", "resize"]) {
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
        }
      }
    },
    emitResize() {
      emitWindow("resize");
    },
    emitOrientationChange() {
      emitWindow("orientationchange");
    },
    emitLandscapeMediaChange,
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
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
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

    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);

    env.rotateTo("landscape");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");
    cleanup();
  });

  it("debounces landscape -> portrait rotation and performs 1px scroll cycle + statusbar-tint refresh", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "portrait",
      initialMinHeight: "480px",
    });
    const cleanup = installStandaloneRotationFix();

    // Rotate portrait -> landscape first (no nudge).
    env.rotateTo("landscape");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS);
    expect(env.scrollTo).not.toHaveBeenCalled();

    // Rotate landscape -> portrait; simulate iOS animated resize firing additional resize events.
    env.rotateTo("portrait", ["orientationchange"]);
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS - 100);
    expect(env.scrollTo).not.toHaveBeenCalled();

    // Another resize arrives during animation -> resets settle debounce.
    env.emitResize();
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS - 1);
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);

    // Final 1ms completes settle timer -> nudge starts.
    vi.advanceTimersByTime(1);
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

    cleanup();
  });

  it("triggers recovery after cold landscape launch -> portrait rotation", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS);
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
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS);

    expect(env.tintReplaceCount).toBe(1);
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(env.body.style.minHeight).toBe("");

    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.body.children).toHaveLength(0);

    cleanup();
  });

  it("cancels a pending portrait recovery if rotated back to landscape before settle", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS - 50);
    env.rotateTo("landscape");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");
    cleanup();
  });

  it("does not trigger on virtual keyboard open/close in portrait (with or without screen.orientation)", () => {
    // Case 1: modern iOS with screen.orientation staying portrait-primary.
    const envWithScreen = setupFakeEnvironment({
      initialOrientation: "portrait",
      withScreenOrientation: true,
    });
    const cleanup1 = installStandaloneRotationFix();

    const input = new FakeHTMLElement({ tagName: "INPUT" });
    envWithScreen.setActiveElement(input);
    envWithScreen.setDimensions(393, 320, true);
    envWithScreen.emitLandscapeMediaChange();
    envWithScreen.emitResize();

    envWithScreen.setActiveElement(envWithScreen.body);
    envWithScreen.setDimensions(393, 852, false);
    envWithScreen.emitLandscapeMediaChange();
    envWithScreen.emitResize();

    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
    expect(envWithScreen.scrollTo).not.toHaveBeenCalled();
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
    envWithoutScreen.emitResize();

    // Keyboard closes; activeElement returns to body and height restores to 852.
    envWithoutScreen.setActiveElement(envWithoutScreen.body);
    envWithoutScreen.setDimensions(393, 852, false);
    envWithoutScreen.emitLandscapeMediaChange();
    envWithoutScreen.emitResize();

    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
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
    env.emitResize();

    // Tapping "Done" or outside the input blurs activeElement before the keyboard
    // finishes animating closed, producing an intermediate wider-than-tall resize.
    env.setActiveElement(env.body);
    env.setDimensions(393, 360, true);
    env.emitResize();

    // Keyboard finishes closing back to full portrait height.
    env.setDimensions(393, 852, false);
    env.emitLandscapeMediaChange();
    env.emitResize();

    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
    env.flushFrame();
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");

    // A genuine landscape -> portrait rotation afterward (innerWidth changes) still recovers.
    env.rotateTo("landscape", ["media", "resize"]);
    env.rotateTo("portrait", ["media", "resize"]);
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS);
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
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
    env.flushFrame();

    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");
    cleanup();
  });

  it("cleans up listeners, pending timers, pending rAFs, flash node, and body.style.minHeight on unmount mid-nudge", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "200px",
    });
    const cleanup = installStandaloneRotationFix();

    // Trigger nudge so minHeight is temporarily bumped and rAFs are in flight.
    env.rotateTo("portrait");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    expect(env.body.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(2);

    // Unmount mid-nudge before Frame 1 executes.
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

    // Flushing frames and further rotations after unmount must do nothing.
    env.flushFrame();
    env.flushFrame();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    env.rotateTo("landscape");
    env.rotateTo("portrait");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
  });

  it("resets scrollY to 0 and restores minHeight when cancelled between Frame 1 and Frame 2", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "320px",
    });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS);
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

  it("restores original minHeight when rotating back to landscape mid-nudge and rotating to portrait again", () => {
    const env = setupFakeEnvironment({
      initialOrientation: "landscape",
      initialMinHeight: "360px",
    });
    const cleanup = installStandaloneRotationFix();

    // First landscape -> portrait nudge starts and reaches Frame 1.
    env.rotateTo("portrait");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS);
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(window.scrollY).toBe(1);
    env.flushFrame();
    expect(env.body.style.minHeight).toBe("calc(100% + 1px)");
    expect(window.scrollY).toBe(1);

    // Rotate back to landscape mid-nudge: must reset scrollY and restore original minHeight.
    env.rotateTo("landscape");
    expect(window.scrollY).toBe(0);
    expect(env.body.style.minHeight).toBe("360px");
    expect(env.body.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    // Second landscape -> portrait rotation must still capture and restore "360px", not "calc(100% + 1px)".
    env.rotateTo("portrait");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS);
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

    cleanup();
  });

  it("cancels pending settle timer when unmounted before settle completes", () => {
    const env = setupFakeEnvironment({ initialOrientation: "landscape" });
    const cleanup = installStandaloneRotationFix();

    env.rotateTo("portrait");
    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS - 50);
    cleanup();

    vi.advanceTimersByTime(ROTATION_SETTLE_DELAY_MS * 2);
    expect(env.scrollTo).not.toHaveBeenCalled();
    expect(env.tintReplaceCount).toBe(0);
    expect(env.body.style.minHeight).toBe("");
  });
});
