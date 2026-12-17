import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  dashboardCardIds,
  groupCardRows,
  loadDashboardCardsConfig,
  moveCard,
  orderedEnabledCards,
  resetDashboardCardsConfig,
  saveDashboardCardsConfig,
  toggleCard,
} from "./dashboardCards";

class MemoryStorage {
  private map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }

  removeItem(key: string) {
    this.map.delete(key);
  }
}

const STORAGE_KEY = "sing-box-dashboard.dashboard-cards";

beforeEach(() => {
  vi.stubGlobal("localStorage", new MemoryStorage());
});

describe("loadDashboardCardsConfig / saveDashboardCardsConfig / resetDashboardCardsConfig", () => {
  it("returns defaults when storage is empty or malformed", () => {
    const defaults = dashboardCardIds();
    expect(loadDashboardCardsConfig()).toEqual({ enabled: defaults, order: defaults });

    localStorage.setItem(STORAGE_KEY, "{not json");
    expect(loadDashboardCardsConfig()).toEqual({ enabled: defaults, order: defaults });
  });

  it("deduplicates enabled and order, strips unknown IDs, and appends missing defaults", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        enabled: ["status", "unknown", "status", 42, "clashMode", "clashMode"],
        order: ["clashMode", "bad", "clashMode", "status", "status"],
      }),
    );

    expect(loadDashboardCardsConfig()).toEqual({
      enabled: ["status", "clashMode"],
      order: ["clashMode", "status", "uploadTraffic", "downloadTraffic", "connections"],
    });
  });

  it("round-trips through save and clears on reset", () => {
    const custom = {
      enabled: ["clashMode", "status"],
      order: ["clashMode", "status", "uploadTraffic", "downloadTraffic", "connections"],
    };
    saveDashboardCardsConfig(custom);
    expect(loadDashboardCardsConfig()).toEqual(custom);

    const defaults = dashboardCardIds();
    expect(resetDashboardCardsConfig()).toEqual({ enabled: defaults, order: defaults });
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("orderedEnabledCards / toggleCard", () => {
  it("returns enabled cards in configured order and toggles cleanly", () => {
    const initial = {
      enabled: ["uploadTraffic", "clashMode"],
      order: ["clashMode", "status", "uploadTraffic", "downloadTraffic", "connections"],
    };
    expect(orderedEnabledCards(initial)).toEqual(["clashMode", "uploadTraffic"]);

    const disabled = toggleCard(initial, "clashMode");
    expect(disabled.enabled).toEqual(["uploadTraffic"]);

    const reenabled = toggleCard(disabled, "status");
    expect(reenabled.enabled).toEqual(["status", "uploadTraffic"]);
  });
});

describe("moveCard", () => {
  const base = {
    enabled: dashboardCardIds(),
    order: ["uploadTraffic", "downloadTraffic", "status", "connections", "clashMode"],
  };

  it("moves cards within valid bounds", () => {
    expect(moveCard(base, 0, 2).order).toEqual([
      "downloadTraffic",
      "status",
      "uploadTraffic",
      "connections",
      "clashMode",
    ]);
    expect(moveCard(base, 4, 1).order).toEqual([
      "uploadTraffic",
      "clashMode",
      "downloadTraffic",
      "status",
      "connections",
    ]);
  });

  it("returns the original config unchanged for out-of-bounds, non-integer, or equal indices", () => {
    expect(moveCard(base, -1, 2)).toBe(base);
    expect(moveCard(base, 2, -1)).toBe(base);
    expect(moveCard(base, 5, 1)).toBe(base);
    expect(moveCard(base, 1, 5)).toBe(base);
    expect(moveCard(base, 2, 2)).toBe(base);
    expect(moveCard(base, Number.NaN, 1)).toBe(base);
    expect(moveCard(base, 0, 1.5)).toBe(base);
  });
});

describe("groupCardRows", () => {
  it("pairs adjacent cards sharing a pairGroup and keeps others single", () => {
    expect(
      groupCardRows(["uploadTraffic", "downloadTraffic", "status", "connections", "clashMode"]),
    ).toEqual([
      ["uploadTraffic", "downloadTraffic"],
      ["status", "connections"],
      ["clashMode"],
    ]);

    expect(groupCardRows(["uploadTraffic", "clashMode", "downloadTraffic"])).toEqual([
      ["uploadTraffic"],
      ["clashMode"],
      ["downloadTraffic"],
    ]);
  });
});
