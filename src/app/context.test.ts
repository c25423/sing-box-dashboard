import { afterEach, describe, expect, it, vi } from "vitest";

import {
  locationHashSnapshot,
  navigate,
  normalizeAccentColor,
  registerNavigationGuard,
  runWithNavigationGuard,
  subscribeLocationHash,
} from "./context";

interface HistoryEntry {
  hash: string;
  state: unknown;
}

function createFakeBrowser(initialHash = "#/overview", options?: { asyncGo?: boolean }) {
  const entries: HistoryEntry[] = [{ hash: initialHash, state: null }];
  let cursor = 0;
  const listeners = new Map<string, Set<() => void>>();

  const emitEvent = (type: "hashchange" | "popstate") => {
    for (const listener of [...(listeners.get(type) ?? [])]) {
      listener();
    }
  };

  const emitHashChange = () => {
    emitEvent("hashchange");
  };

  const normalizeBrowserHash = (value: string) => {
    if (value === "" || value === "#") {
      return "";
    }
    const prefixed = value.startsWith("#") ? value : `#${value}`;
    return prefixed.replaceAll(" ", "%20");
  };

  const fakeLocation = {
    pathname: "/",
    search: "",
    get hash() {
      return entries[cursor].hash;
    },
    set hash(value: string) {
      const normalized = normalizeBrowserHash(value);
      if (normalized === entries[cursor].hash) {
        return;
      }
      entries.splice(cursor + 1);
      entries.push({ hash: normalized, state: null });
      cursor = entries.length - 1;
      queueMicrotask(emitHashChange);
    },
  };

  const fakeHistory = {
    get state() {
      return entries[cursor].state;
    },
    replaceState(state: unknown, _title: string, url?: string | URL | null) {
      entries[cursor].state = state;
      if (typeof url === "string") {
        const hashAt = url.indexOf("#");
        entries[cursor].hash = hashAt >= 0 ? normalizeBrowserHash(url.slice(hashAt)) : "";
      }
    },
    go(delta: number) {
      const step = () => {
        const next = cursor + delta;
        if (next < 0 || next >= entries.length) {
          return;
        }
        const changed = entries[next].hash !== entries[cursor].hash;
        cursor = next;
        const dispatch = () => {
          emitEvent("popstate");
          if (changed) {
            emitHashChange();
          }
        };
        if (options?.asyncGo) {
          dispatch();
        } else {
          queueMicrotask(dispatch);
        }
      };
      if (options?.asyncGo) {
        queueMicrotask(step);
      } else {
        step();
      }
    },
  };

  const addEventListener = vi.fn((type: string, listener: () => void) => {
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    set.add(listener);
  });

  const removeEventListener = vi.fn((type: string, listener: () => void) => {
    listeners.get(type)?.delete(listener);
  });

  const fakeWindow = {
    addEventListener,
    removeEventListener,
  };

  vi.stubGlobal("window", fakeWindow);
  vi.stubGlobal("location", fakeLocation);
  vi.stubGlobal("history", fakeHistory);

  return {
    entries,
    get cursor() {
      return cursor;
    },
    fakeLocation,
    fakeHistory,
    addEventListener,
    removeEventListener,
    async flush() {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    },
    async back(steps = 1) {
      fakeHistory.go(-steps);
      await this.flush();
    },
    async forward(steps = 1) {
      fakeHistory.go(steps);
      await this.flush();
    },
    async editHash(hash: string) {
      entries.splice(cursor + 1);
      entries.push({ hash: normalizeBrowserHash(hash), state: null });
      cursor = entries.length - 1;
      emitHashChange();
      await this.flush();
    },
  };
}

describe("normalizeAccentColor", () => {
  it("expands 3-digit hex colors, accepts optional leading #, and lowercases 6-digit hex colors", () => {
    expect(normalizeAccentColor("#abc")).toBe("#aabbcc");
    expect(normalizeAccentColor("abc")).toBe("#aabbcc");
    expect(normalizeAccentColor(" #Ff0 ")).toBe("#ffff00");
    expect(normalizeAccentColor("#0A84FF")).toBe("#0a84ff");
    expect(normalizeAccentColor("123456")).toBe("#123456");
    expect(normalizeAccentColor("#123456")).toBe("#123456");
  });

  it("returns null for invalid accent color values", () => {
    expect(normalizeAccentColor("")).toBeNull();
    expect(normalizeAccentColor("blue")).toBeNull();
    expect(normalizeAccentColor("##123456")).toBeNull();
    expect(normalizeAccentColor("#12")).toBeNull();
    expect(normalizeAccentColor("#12345")).toBeNull();
    expect(normalizeAccentColor("#1234567")).toBeNull();
    expect(normalizeAccentColor("#gggggg")).toBeNull();
  });
});

describe("navigation and guards", () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.unstubAllGlobals();
  });

  it("chains multiple concurrent navigation guards in order", () => {
    const order: string[] = [];
    let approveFirst: (() => void) | null = null;
    let approveSecond: (() => void) | null = null;

    cleanups.push(
      registerNavigationGuard((proceed) => {
        order.push("first");
        approveFirst = proceed;
      }),
    );
    cleanups.push(
      registerNavigationGuard((proceed) => {
        order.push("second");
        approveSecond = proceed;
      }),
    );

    const proceeded = vi.fn();
    runWithNavigationGuard(proceeded);
    expect(order).toEqual(["first"]);
    expect(proceeded).not.toHaveBeenCalled();

    approveFirst!();
    expect(order).toEqual(["first", "second"]);
    expect(proceeded).not.toHaveBeenCalled();

    approveSecond!();
    expect(proceeded).toHaveBeenCalledOnce();
  });

  it("blocks navigate() when guarded and bypasses guards with force: true", async () => {
    const browser = createFakeBrowser("#/tools");
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    let pendingProceed: (() => void) | null = null;
    cleanups.push(
      registerNavigationGuard((proceed) => {
        pendingProceed = proceed;
      }),
    );

    navigate("overview");
    await browser.flush();
    expect(browser.fakeLocation.hash).toBe("#/tools");
    expect(locationHashSnapshot()).toBe("#/tools");
    expect(pendingProceed).not.toBeNull();

    navigate("settings", { force: true });
    await browser.flush();
    expect(browser.fakeLocation.hash).toBe("#/settings");
    expect(locationHashSnapshot()).toBe("#/settings");
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("captures browser-normalized percent-encoded hash without double-prompting", async () => {
    const browser = createFakeBrowser("#/tools");
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    let guardCalls = 0;
    cleanups.push(
      registerNavigationGuard((proceed) => {
        guardCalls += 1;
        proceed();
      }),
    );

    navigate("tools/tailscale/my tag");
    await browser.flush();

    expect(guardCalls).toBe(1);
    expect(browser.fakeLocation.hash).toBe("#/tools/tailscale/my%20tag");
    expect(locationHashSnapshot()).toBe("#/tools/tailscale/my%20tag");
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("uses single shared hashchange and popstate listeners for multiple subscribers", async () => {
    const browser = createFakeBrowser("#/overview");
    const subA = vi.fn();
    const subB = vi.fn();
    const unsubA = subscribeLocationHash(subA);
    const unsubB = subscribeLocationHash(subB);
    cleanups.push(unsubA, unsubB);

    expect(browser.addEventListener).toHaveBeenCalledTimes(2);
    expect(browser.addEventListener).toHaveBeenCalledWith("hashchange", expect.any(Function));
    expect(browser.addEventListener).toHaveBeenCalledWith("popstate", expect.any(Function));

    navigate("logs");
    await browser.flush();
    expect(subA).toHaveBeenCalledOnce();
    expect(subB).toHaveBeenCalledOnce();

    unsubA();
    expect(browser.removeEventListener).not.toHaveBeenCalled();

    navigate("tools");
    await browser.flush();
    expect(subA).toHaveBeenCalledOnce();
    expect(subB).toHaveBeenCalledTimes(2);

    unsubB();
    expect(browser.removeEventListener).toHaveBeenCalledTimes(2);
    expect(browser.removeEventListener).toHaveBeenCalledWith("hashchange", expect.any(Function));
    expect(browser.removeEventListener).toHaveBeenCalledWith("popstate", expect.any(Function));
  });

  it("reverts guarded Back navigation via history.go without clobbering history, and replays on confirm", async () => {
    const browser = createFakeBrowser("#/tools");
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    navigate("tools/usbip/s1");
    await browser.flush();
    expect(browser.entries.map((entry) => entry.hash)).toEqual(["#/tools", "#/tools/usbip/s1"]);
    expect(browser.cursor).toBe(1);
    onChange.mockClear();

    let pendingProceed: (() => void) | null = null;
    cleanups.push(
      registerNavigationGuard((proceed) => {
        pendingProceed = proceed;
      }),
    );

    // User clicks Back, then cancels (does not call pendingProceed).
    await browser.back();
    expect(browser.cursor).toBe(1);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(browser.entries.map((entry) => entry.hash)).toEqual(["#/tools", "#/tools/usbip/s1"]);
    expect(onChange).not.toHaveBeenCalled();
    expect(pendingProceed).not.toBeNull();

    // User confirms Leave -> replays Back to #/tools while keeping #/tools/usbip/s1 in forward history.
    pendingProceed!();
    await browser.flush();
    expect(browser.cursor).toBe(0);
    expect(browser.fakeLocation.hash).toBe("#/tools");
    expect(locationHashSnapshot()).toBe("#/tools");
    expect(browser.entries.map((entry) => entry.hash)).toEqual(["#/tools", "#/tools/usbip/s1"]);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("handles guarded direct hash edits cleanly on cancel and confirm", async () => {
    const browser = createFakeBrowser("#/tools/usbip/s1");
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    let pendingProceed: (() => void) | null = null;
    cleanups.push(
      registerNavigationGuard((proceed) => {
        pendingProceed = proceed;
      }),
    );

    await browser.editHash("#/overview");
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(onChange).not.toHaveBeenCalled();

    pendingProceed!();
    await browser.flush();
    expect(browser.fakeLocation.hash).toBe("#/overview");
    expect(locationHashSnapshot()).toBe("#/overview");
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("handles rapid double-Back on a guarded view without swallowing navigation or desyncing UI", async () => {
    const browser = createFakeBrowser("#/overview");
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    navigate("tools");
    await browser.flush();
    navigate("tools/usbip/s1");
    await browser.flush();
    expect(browser.cursor).toBe(2);
    onChange.mockClear();

    const proceeds: (() => void)[] = [];
    cleanups.push(
      registerNavigationGuard((proceed) => {
        proceeds.push(proceed);
      }),
    );

    // First Back moves to #/tools (cursor 1); run 1 microtask so revert to cursor 2 is queued.
    browser.fakeHistory.go(-1);
    await Promise.resolve();
    expect(proceeds).toHaveLength(1);

    // Before the revert hashchange fires, user triggers another Back to #/overview (cursor 0).
    browser.fakeHistory.go(-2);
    await browser.flush();

    // The mismatched revert must not swallow #/overview; the guard reverts back to #/tools/usbip/s1.
    expect(browser.cursor).toBe(2);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(onChange).not.toHaveBeenCalled();
    expect(proceeds).toHaveLength(2);

    // Confirming the latest guard replays all the way to #/overview (cursor 0).
    proceeds[proceeds.length - 1]();
    await browser.flush();
    expect(browser.cursor).toBe(0);
    expect(browser.fakeLocation.hash).toBe("#/overview");
    expect(locationHashSnapshot()).toBe("#/overview");
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("handles concurrent navigate(..., { force: true }) while a revert is pending", async () => {
    const browser = createFakeBrowser("#/tools");
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    navigate("tools/usbip/s1");
    await browser.flush();
    onChange.mockClear();

    const unregister = registerNavigationGuard(() => {});
    cleanups.push(unregister);

    // Trigger Back and run 1 microtask so the revert is queued and pending.
    browser.fakeHistory.go(-1);
    await Promise.resolve();

    // Force-navigate while the revert hashchange is still in flight.
    navigate("settings", { force: true });
    await browser.flush();

    expect(browser.fakeLocation.hash).toBe("#/settings");
    expect(locationHashSnapshot()).toBe("#/settings");
    expect(onChange).toHaveBeenCalledOnce();

    // Subsequent unguarded Back navigation works cleanly with no stale pending action.
    unregister();
    onChange.mockClear();
    await browser.back();
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("queues deferred replay when a guard calls proceed() synchronously during async history.go()", async () => {
    const browser = createFakeBrowser("#/tools", { asyncGo: true });
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    navigate("tools/usbip/s1");
    await browser.flush();
    expect(browser.cursor).toBe(1);
    onChange.mockClear();

    let guardCalls = 0;
    cleanups.push(
      registerNavigationGuard((proceed) => {
        guardCalls += 1;
        proceed();
      }),
    );

    await browser.back();
    expect(guardCalls).toBe(1);
    expect(browser.cursor).toBe(0);
    expect(browser.fakeLocation.hash).toBe("#/tools");
    expect(locationHashSnapshot()).toBe("#/tools");
    expect(onChange).toHaveBeenCalledOnce();

    // Verify no stale pending actions leaked by navigating forward next.
    onChange.mockClear();
    await browser.forward();
    expect(guardCalls).toBe(2);
    expect(browser.cursor).toBe(1);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("preserves exact history index alignment after a cancelled guarded direct hash edit", async () => {
    const browser = createFakeBrowser("#/tools");
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    navigate("tools/usbip/s1");
    await browser.flush();
    expect(browser.cursor).toBe(1);
    onChange.mockClear();

    let pendingProceed: (() => void) | null = null;
    const unregister = registerNavigationGuard((proceed) => {
      pendingProceed = proceed;
    });
    cleanups.push(unregister);

    // Direct hash edit pushes cursor 2 without a navIndex; user cancels (does not call proceed).
    await browser.editHash("#/overview");
    expect(browser.cursor).toBe(2);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(onChange).not.toHaveBeenCalled();
    expect(pendingProceed).not.toBeNull();

    // Navigating Back 2 steps to #/tools (cursor 0) reverts back to cursor 2 (exact 1:1 delta).
    pendingProceed = null;
    await browser.back(2);
    expect(browser.cursor).toBe(2);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(pendingProceed).not.toBeNull();

    // Confirming replays Back 2 steps cleanly to cursor 0 (#/tools).
    pendingProceed!();
    await browser.flush();
    expect(browser.cursor).toBe(0);
    expect(browser.fakeLocation.hash).toBe("#/tools");
    expect(locationHashSnapshot()).toBe("#/tools");
    expect(onChange).toHaveBeenCalledOnce();

    // Forward 2 steps returns to cursor 2 (#/tools/usbip/s1) without drift.
    unregister();
    onChange.mockClear();
    await browser.forward(2);
    expect(browser.cursor).toBe(2);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("resyncs committedNavIndex on same-hash popstate so subsequent guarded Back stays in bounds", async () => {
    const browser = createFakeBrowser("#/tools");
    const onChange = vi.fn();
    cleanups.push(subscribeLocationHash(onChange));

    navigate("tools/usbip/s1");
    await browser.flush();
    expect(browser.cursor).toBe(1);
    onChange.mockClear();

    let pendingProceed: (() => void) | null = null;
    cleanups.push(
      registerNavigationGuard((proceed) => {
        pendingProceed = proceed;
      }),
    );

    // 1. Guarded direct hash edit -> Cancel (pushes cursor 2 with the same hash as cursor 1).
    await browser.editHash("#/overview");
    expect(browser.cursor).toBe(2);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(pendingProceed).not.toBeNull();

    // 2. Same-hash Back from cursor 2 to cursor 1 emits popstate without hashchange.
    pendingProceed = null;
    await browser.back(1);
    expect(browser.cursor).toBe(1);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(pendingProceed).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    // 3. Another guarded direct hash edit -> Cancel (replaces entry at cursor 2 with index 2, not 3).
    await browser.editHash("#/logs");
    expect(browser.cursor).toBe(2);
    expect(browser.entries).toHaveLength(3);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(pendingProceed).not.toBeNull();

    // 4. Guarded Back 2 steps to #/tools (cursor 0): revert delta (+2) stays in bounds and reverts cleanly.
    const goSpy = vi.spyOn(browser.fakeHistory, "go");
    pendingProceed = null;
    await browser.back(2);
    expect(goSpy).toHaveBeenCalledWith(2);
    expect(browser.cursor).toBe(2);
    expect(browser.fakeLocation.hash).toBe("#/tools/usbip/s1");
    expect(locationHashSnapshot()).toBe("#/tools/usbip/s1");
    expect(onChange).not.toHaveBeenCalled();
    expect(pendingProceed).not.toBeNull();

    // Confirming replays Back 2 steps cleanly to cursor 0 (#/tools).
    pendingProceed!();
    await browser.flush();
    expect(browser.cursor).toBe(0);
    expect(browser.fakeLocation.hash).toBe("#/tools");
    expect(locationHashSnapshot()).toBe("#/tools");
    expect(onChange).toHaveBeenCalledOnce();
  });
});
