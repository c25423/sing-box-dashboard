import { afterEach, describe, expect, it, vi } from "vitest";

import { isEditableTarget, refreshStatusBarTint } from "./dom";

class FakeHTMLElement {
  tagName: string;
  isContentEditable: boolean;
  contentEditable: string;
  id: string;
  children: FakeHTMLElement[] = [];
  removed = false;

  constructor(options?: {
    tagName?: string;
    isContentEditable?: boolean;
    contentEditable?: string;
    id?: string;
  }) {
    this.tagName = options?.tagName ?? "DIV";
    this.isContentEditable = options?.isContentEditable ?? false;
    this.contentEditable = options?.contentEditable ?? "inherit";
    this.id = options?.id ?? "";
  }

  cloneNode = vi.fn(() => {
    return new FakeHTMLElement({
      tagName: this.tagName,
      id: this.id,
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

function setupTintDom(options?: {
  withTint?: boolean;
  withBody?: boolean;
  withRaf?: boolean;
  withCancelRaf?: boolean;
}) {
  const {
    withTint = true,
    withBody = true,
    withRaf = true,
    withCancelRaf = true,
  } = options ?? {};

  const body = withBody ? new FakeHTMLElement({ tagName: "BODY" }) : null;
  let statusBarTint: FakeHTMLElement | null = withTint
    ? new FakeHTMLElement({ tagName: "DIV", id: "statusbar-tint" })
    : null;
  let replaceCount = 0;

  onReplaceTint = (oldNode, nextNode) => {
    if (statusBarTint === oldNode) {
      statusBarTint = nextNode;
      replaceCount += 1;
    }
  };
  onRemoveNode = (node) => {
    if (!body) {
      return;
    }
    const idx = body.children.indexOf(node);
    if (idx >= 0) {
      body.children.splice(idx, 1);
    }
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
  vi.stubGlobal("document", {
    body,
    getElementById: vi.fn((id: string) => (id === "statusbar-tint" ? statusBarTint : null)),
  });
  vi.stubGlobal("requestAnimationFrame", withRaf ? requestFrame : undefined);
  vi.stubGlobal("cancelAnimationFrame", withCancelRaf ? cancelFrame : undefined);

  return {
    body,
    requestFrame,
    cancelFrame,
    get replaceCount() {
      return replaceCount;
    },
    get statusBarTint() {
      return statusBarTint;
    },
    get pendingFrameCount() {
      return rafQueue.size;
    },
    setStatusBarTint(node: FakeHTMLElement | null) {
      statusBarTint = node;
    },
    flushFrame() {
      const pending = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, callback] of pending) {
        callback(performance.now());
      }
    },
  };
}

describe("isEditableTarget", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["INPUT", { tagName: "INPUT" }],
    ["lowercase input", { tagName: "input" }],
    ["TEXTAREA", { tagName: "TEXTAREA" }],
    ["SELECT", { tagName: "SELECT" }],
    ["isContentEditable", { tagName: "DIV", isContentEditable: true }],
    ['contentEditable="true"', { tagName: "DIV", contentEditable: "true" }],
    ['contentEditable="plaintext-only"', { tagName: "DIV", contentEditable: "plaintext-only" }],
  ])("returns true for %s", (_label, options) => {
    vi.stubGlobal("HTMLElement", FakeHTMLElement);
    const element = new FakeHTMLElement(options);
    expect(isEditableTarget(element as unknown as EventTarget)).toBe(true);
  });

  it("returns false for contentEditable='false', non-editable elements, and non-HTMLElement targets", () => {
    vi.stubGlobal("HTMLElement", FakeHTMLElement);

    class FakeSVGElement {
      tagName = "INPUT";
      isContentEditable = true;
      contentEditable = "true";
    }

    const explicitFalse = new FakeHTMLElement({
      tagName: "DIV",
      isContentEditable: false,
      contentEditable: "false",
    });
    const plainDiv = new FakeHTMLElement({ tagName: "DIV", contentEditable: "inherit" });
    const button = new FakeHTMLElement({ tagName: "BUTTON" });
    const svgLike = new FakeSVGElement();
    const plainObject = { tagName: "INPUT", isContentEditable: true };

    expect(isEditableTarget(explicitFalse as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(plainDiv as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(button as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(svgLike as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(plainObject as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it("returns false when HTMLElement is unavailable", () => {
    vi.stubGlobal("HTMLElement", undefined);
    expect(isEditableTarget({ tagName: "INPUT" } as unknown as EventTarget)).toBe(false);
  });
});

describe("refreshStatusBarTint", () => {
  afterEach(() => {
    // Ensure any active module-level tint cleanup is flushed before unstubbing.
    onReplaceTint = null;
    onRemoveNode = null;
    vi.unstubAllGlobals();
  });

  it("replaces #statusbar-tint and removes the flash clone after two frames", () => {
    const env = setupTintDom();
    const cleanup = refreshStatusBarTint();

    expect(env.replaceCount).toBe(1);
    expect(env.body?.children).toHaveLength(1);
    expect(env.body?.children[0].id).toBe("");
    expect(env.pendingFrameCount).toBe(1);

    // Frame 1 keeps the flash node and schedules Frame 2.
    env.flushFrame();
    expect(env.body?.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(1);

    // Frame 2 removes the flash node cleanly.
    env.flushFrame();
    expect(env.body?.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    // Subsequent cleanup call is an idempotent no-op.
    cleanup();
    expect(env.body?.children).toHaveLength(0);
  });

  it("deduplicates concurrent/back-to-back calls so at most one flash node exists", () => {
    const env = setupTintDom();

    const cleanup1 = refreshStatusBarTint();
    expect(env.body?.children).toHaveLength(1);
    const flash1 = env.body?.children[0];
    expect(env.pendingFrameCount).toBe(1);

    // Second call before Frame 1 must dispose the first flash node and cancel its rAF.
    const cleanup2 = refreshStatusBarTint();
    expect(flash1?.removed).toBe(true);
    expect(env.body?.children).toHaveLength(1);
    const flash2 = env.body?.children[0];
    expect(flash2).not.toBe(flash1);
    expect(env.cancelFrame).toHaveBeenCalledTimes(1);
    expect(env.pendingFrameCount).toBe(1);

    // Calling the superseded cleanup1 must not disturb the active flash2.
    cleanup1();
    expect(flash2?.removed).toBe(false);
    expect(env.body?.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(1);

    // Advance past Frame 1 (now waiting on raf2), then trigger a third overlapping call.
    env.flushFrame();
    expect(env.body?.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(1);

    const cleanup3 = refreshStatusBarTint();
    expect(flash2?.removed).toBe(true);
    expect(env.body?.children).toHaveLength(1);
    const flash3 = env.body?.children[0];
    expect(flash3).not.toBe(flash2);
    expect(env.cancelFrame).toHaveBeenCalledTimes(2);
    expect(env.pendingFrameCount).toBe(1);

    // Calling superseded cleanup2 must not disturb flash3.
    cleanup2();
    expect(flash3?.removed).toBe(false);
    expect(env.body?.children).toHaveLength(1);

    // Two frames cleanly dispose flash3.
    env.flushFrame();
    expect(env.body?.children).toHaveLength(1);
    env.flushFrame();
    expect(flash3?.removed).toBe(true);
    expect(env.body?.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);

    cleanup3();
  });

  it("guards raf1 against scheduling raf2 when already disposed without cancelAnimationFrame", () => {
    const env = setupTintDom({ withCancelRaf: false });

    const cleanup = refreshStatusBarTint();
    expect(env.body?.children).toHaveLength(1);
    expect(env.pendingFrameCount).toBe(1);

    cleanup();
    expect(env.body?.children).toHaveLength(0);

    // Even if raf1 still fires because cancelAnimationFrame was unavailable,
    // disposed guard must prevent scheduling raf2.
    env.flushFrame();
    expect(env.requestFrame).toHaveBeenCalledTimes(1);
    expect(env.pendingFrameCount).toBe(0);
    expect(env.body?.children).toHaveLength(0);
  });

  it("removes flash synchronously when requestAnimationFrame is unavailable", () => {
    const env = setupTintDom({ withRaf: false });

    const cleanup = refreshStatusBarTint();
    expect(env.replaceCount).toBe(1);
    expect(env.body?.children).toHaveLength(0);
    cleanup();
  });

  it("cleans up a previous flash even if a subsequent call finds #statusbar-tint missing", () => {
    const env = setupTintDom();

    refreshStatusBarTint();
    expect(env.body?.children).toHaveLength(1);

    env.setStatusBarTint(null);
    const cleanup2 = refreshStatusBarTint();
    expect(env.body?.children).toHaveLength(0);
    expect(env.pendingFrameCount).toBe(0);
    cleanup2();
  });
});
