import { create } from "@bufbuild/protobuf";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConnectionRow } from "../api/daemon";
import { formatDurationMs } from "../api/format";
import {
  loadConnectionSort,
  loadConnectionStateFilter,
  saveConnectionSort,
  saveConnectionStateFilter,
} from "../app/connectionPreferences";
import {
  ConnectionSchema,
  ProcessInfoSchema,
  type ProcessInfo,
} from "../gen/daemon/started_service_pb";
import {
  computeTableColumnWidths,
  cycleConnectionSort,
  extractConnectionFields,
  getAvailableSortKeys,
  matchesConnectionSearch,
  parseProcessName,
  prepareConnectionEntries,
  resolveConnectionViewMode,
  resolveEffectiveSort,
  resolveMeasuredContainerWidth,
  TABLE_EXPANDABLE_COLUMNS,
  TABLE_FALLBACK_VIEWPORT_WIDTH,
  TABLE_FIXED_COLUMN_WIDTHS,
  TABLE_MIN_CONTAINER_WIDTH,
  TABLE_MIN_TOTAL_WIDTH,
  TABLE_SORT_KEYS,
  TABLE_WIDTH_THROUGH_OUTBOUND,
} from "./connectionModel";

class MemoryStorage {
  private map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function makeProcessInfo(overrides: Partial<ProcessInfo> = {}): ProcessInfo {
  return create(ProcessInfoSchema, {
    processId: 1234,
    userId: 501,
    userName: "alice",
    processPath: "",
    packageNames: [],
    ...overrides,
  });
}

function makeRow(options: {
  id: string;
  inbound?: string;
  inboundType?: string;
  network?: string;
  source?: string;
  destination?: string;
  domain?: string;
  createdAt?: bigint;
  closedAt?: number | null;
  uplinkRate?: number;
  downlinkRate?: number;
  uplinkTotal?: bigint;
  downlinkTotal?: bigint;
  rule?: string;
  outbound?: string;
  chainList?: string[];
  processInfo?: ProcessInfo;
}): ConnectionRow {
  return {
    connection: create(ConnectionSchema, {
      id: options.id,
      inbound: options.inbound ?? "mixed-in",
      inboundType: options.inboundType ?? "mixed",
      network: options.network ?? "tcp",
      source: options.source ?? "127.0.0.1:50000",
      destination: options.destination ?? "93.184.216.34:443",
      domain: options.domain ?? "",
      createdAt: options.createdAt ?? 1_000_000n,
      closedAt: options.closedAt !== undefined && options.closedAt !== null ? BigInt(options.closedAt) : 0n,
      rule: options.rule ?? "",
      outbound: options.outbound ?? "direct",
      chainList: options.chainList ?? [],
      processInfo: options.processInfo,
    }),
    uplinkRate: options.uplinkRate ?? 0,
    downlinkRate: options.downlinkRate ?? 0,
    uplinkTotal: options.uplinkTotal ?? 0n,
    downlinkTotal: options.downlinkTotal ?? 0n,
    closedAt: options.closedAt ?? null,
  };
}

describe("parseProcessName", () => {
  it("returns empty string when processInfo is missing or blank", () => {
    expect(parseProcessName(undefined)).toBe("");
    expect(parseProcessName(makeProcessInfo({ processPath: "", packageNames: [] }))).toBe("");
    expect(parseProcessName(makeProcessInfo({ processPath: "   ", packageNames: ["  "] }))).toBe("");
    expect(parseProcessName(makeProcessInfo({ processPath: "///" }))).toBe("");
  });

  it("extracts process executable names across macOS, Linux, and Windows paths", () => {
    expect(
      parseProcessName(
        makeProcessInfo({
          processPath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        }),
      ),
    ).toBe("Google Chrome");
    expect(parseProcessName(makeProcessInfo({ processPath: "/usr/bin/curl" }))).toBe("curl");
    expect(parseProcessName(makeProcessInfo({ processPath: "/usr/lib/firefox/firefox" }))).toBe(
      "firefox",
    );
    expect(
      parseProcessName(
        makeProcessInfo({
          processPath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        }),
      ),
    ).toBe("chrome.exe");
    expect(parseProcessName(makeProcessInfo({ processPath: "/usr/bin/curl/" }))).toBe("curl");
    expect(parseProcessName(makeProcessInfo({ processPath: "curl" }))).toBe("curl");
  });

  it("prefers non-empty packageNames on Android over processPath", () => {
    expect(
      parseProcessName(
        makeProcessInfo({
          processPath: "/system/bin/app_process64",
          packageNames: [" com.android.chrome ", ""],
        }),
      ),
    ).toBe("com.android.chrome");
    expect(
      parseProcessName(
        makeProcessInfo({
          processPath: "",
          packageNames: ["com.example.one", "com.example.two"],
        }),
      ),
    ).toBe("com.example.one, com.example.two");
  });
});

describe("resolveConnectionViewMode", () => {
  it("always chooses card view on mobile regardless of container width", () => {
    expect(
      resolveConnectionViewMode({ isMobile: true, containerWidth: 688, viewportWidth: 720 }),
    ).toBe("card");
    expect(
      resolveConnectionViewMode({ isMobile: true, containerWidth: 1000, viewportWidth: 720 }),
    ).toBe("card");
  });

  it("switches monotonically on desktop at TABLE_MIN_CONTAINER_WIDTH", () => {
    expect(
      resolveConnectionViewMode({
        isMobile: false,
        containerWidth: TABLE_MIN_CONTAINER_WIDTH - 1,
        viewportWidth: 1200,
      }),
    ).toBe("card");
    expect(
      resolveConnectionViewMode({
        isMobile: false,
        containerWidth: TABLE_MIN_CONTAINER_WIDTH,
        viewportWidth: 900,
      }),
    ).toBe("table");
  });

  it("falls back to viewport width before the container is measured", () => {
    expect(
      resolveConnectionViewMode({
        isMobile: false,
        containerWidth: null,
        viewportWidth: TABLE_FALLBACK_VIEWPORT_WIDTH - 1,
      }),
    ).toBe("card");
    expect(
      resolveConnectionViewMode({
        isMobile: false,
        containerWidth: 0,
        viewportWidth: TABLE_FALLBACK_VIEWPORT_WIDTH,
      }),
    ).toBe("table");
  });

  it("ignores stale mobile container width across the 720px -> 721px breakpoint", () => {
    const staleMobileMeasurement = { width: 688, isMobile: true };
    const desktopWidth = resolveMeasuredContainerWidth(staleMobileMeasurement, false);
    expect(desktopWidth).toBeNull();
    expect(
      resolveConnectionViewMode({
        isMobile: false,
        containerWidth: desktopWidth,
        viewportWidth: 721,
      }),
    ).toBe("card");

    const narrowDesktopMeasurement = { width: 700, isMobile: false };
    expect(resolveMeasuredContainerWidth(narrowDesktopMeasurement, false)).toBe(700);
    expect(
      resolveConnectionViewMode({
        isMobile: false,
        containerWidth: resolveMeasuredContainerWidth(narrowDesktopMeasurement, false),
        viewportWidth: TABLE_FALLBACK_VIEWPORT_WIDTH,
      }),
    ).toBe("card");

    const freshDesktopMeasurement = { width: TABLE_MIN_CONTAINER_WIDTH, isMobile: false };
    expect(resolveMeasuredContainerWidth(freshDesktopMeasurement, false)).toBe(
      TABLE_MIN_CONTAINER_WIDTH,
    );
    expect(
      resolveConnectionViewMode({
        isMobile: false,
        containerWidth: resolveMeasuredContainerWidth(freshDesktopMeasurement, false),
        viewportWidth: TABLE_FALLBACK_VIEWPORT_WIDTH,
      }),
    ).toBe("table");
  });

  it("enables table view only once all columns through outbound fit", () => {
    expect(TABLE_WIDTH_THROUGH_OUTBOUND).toBe(946);
    expect(TABLE_MIN_CONTAINER_WIDTH).toBe(956);
    expect(TABLE_FALLBACK_VIEWPORT_WIDTH).toBe(1260);
    expect(TABLE_MIN_CONTAINER_WIDTH).toBeGreaterThanOrEqual(TABLE_WIDTH_THROUGH_OUTBOUND);
  });
});

describe("extractConnectionFields", () => {
  it("returns a referentially stable cached object for the same Connection instance", () => {
    const row = makeRow({
      id: "cached-1",
      domain: "example.com",
      network: "tcp",
      inbound: "tun-in",
      rule: "rule-a",
      outbound: "direct",
      processInfo: makeProcessInfo({ processPath: "/usr/bin/curl" }),
    });
    const first = extractConnectionFields(row.connection);
    const second = extractConnectionFields(row.connection);
    expect(first).toBe(second);
  });
});

describe("dynamic sort keys and cycling", () => {
  it("returns all 11 non-status columns in exact column order for table view", () => {
    const expected = [
      "process",
      "destination",
      "network",
      "inbound",
      "rule",
      "outbound",
      "downlinkRate",
      "uplinkRate",
      "downlinkTotal",
      "uplinkTotal",
      "duration",
    ];
    expect(TABLE_SORT_KEYS).toEqual(expected);
    expect(getAvailableSortKeys("table", "active")).toEqual(expected);
    expect(getAvailableSortKeys("table", "closed")).toEqual(expected);
    expect(getAvailableSortKeys("table", "all")).toEqual(expected);
  });

  it("adjusts card view sort keys dynamically by state filter", () => {
    expect(getAvailableSortKeys("card", "active")).toEqual([
      "destination",
      "network",
      "outbound",
      "downlinkRate",
      "uplinkRate",
    ]);
    expect(getAvailableSortKeys("card", "closed")).toEqual([
      "destination",
      "network",
      "outbound",
      "downlinkTotal",
      "uplinkTotal",
    ]);
    expect(getAvailableSortKeys("card", "all")).toEqual([
      "destination",
      "network",
      "outbound",
      "downlinkRate",
      "uplinkRate",
      "downlinkTotal",
      "uplinkTotal",
    ]);
  });

  it("resolves effective sort only when key is visible in the current view", () => {
    const activeCardKeys = getAvailableSortKeys("card", "active");
    expect(resolveEffectiveSort({ key: "process", direction: "asc" }, activeCardKeys)).toBeNull();
    expect(
      resolveEffectiveSort({ key: "downlinkTotal", direction: "desc" }, activeCardKeys),
    ).toBeNull();
    expect(resolveEffectiveSort({ key: "downlinkRate", direction: "desc" }, activeCardKeys)).toEqual(
      { key: "downlinkRate", direction: "desc" },
    );
  });

  it("cycles sort state through asc -> desc -> null and resets on column change", () => {
    const first = cycleConnectionSort(null, "destination");
    expect(first).toEqual({ key: "destination", direction: "asc" });

    const second = cycleConnectionSort(first, "destination");
    expect(second).toEqual({ key: "destination", direction: "desc" });

    const third = cycleConnectionSort(second, "destination");
    expect(third).toBeNull();

    expect(cycleConnectionSort(second, "outbound")).toEqual({
      key: "outbound",
      direction: "asc",
    });
  });
});

describe("matchesConnectionSearch", () => {
  const sample = makeRow({
    id: "c1",
    processInfo: makeProcessInfo({
      processPath: "/Applications/Safari.app/Contents/MacOS/Safari",
    }),
    domain: "api.example.com",
    destination: "93.184.216.34:443",
    source: "10.0.0.5:51234",
    network: "tcp",
    inbound: "tun-in",
    inboundType: "tun",
    rule: "rule_set=geosite-cn",
    outbound: "proxy-hk",
  });

  it("matches plain keywords across all 6 attributes regardless of case", () => {
    expect(matchesConnectionSearch(sample, "")).toBe(true);
    expect(matchesConnectionSearch(sample, "   ")).toBe(true);
    expect(matchesConnectionSearch(sample, "safari")).toBe(true);
    expect(matchesConnectionSearch(sample, "example.com")).toBe(true);
    expect(matchesConnectionSearch(sample, "93.184")).toBe(true);
    expect(matchesConnectionSearch(sample, "TCP")).toBe(true);
    expect(matchesConnectionSearch(sample, "tun-in")).toBe(true);
    expect(matchesConnectionSearch(sample, "geosite-cn")).toBe(true);
    expect(matchesConnectionSearch(sample, "PROXY-HK")).toBe(true);
  });

  it("does not match unparsed directory segments or plain-keyword source IP", () => {
    expect(matchesConnectionSearch(sample, "Applications")).toBe(false);
    expect(matchesConnectionSearch(sample, "10.0.0.5")).toBe(false);
    expect(matchesConnectionSearch(sample, "source:10.0.0.5")).toBe(true);
  });

  it("supports multi-token AND search and key:value prefix filters", () => {
    expect(matchesConnectionSearch(sample, "safari tcp proxy-hk")).toBe(true);
    expect(matchesConnectionSearch(sample, "safari udp")).toBe(false);
    expect(matchesConnectionSearch(sample, "process:safari network:tc inbound:tun rule:geosite outbound:hk")).toBe(
      true,
    );
    expect(matchesConnectionSearch(sample, "inbound.type:tun destination:example")).toBe(true);
    expect(matchesConnectionSearch(sample, "process:")).toBe(true);
  });

  it("falls back to plain matching for colons in host:port or rule values", () => {
    expect(matchesConnectionSearch(sample, "rule_set=geosite-cn")).toBe(true);
    const ipv6Row = makeRow({
      id: "c2",
      destination: "[2001:db8::1]:443",
      rule: "domain:example.org",
    });
    expect(matchesConnectionSearch(ipv6Row, "2001:db8")).toBe(true);
    expect(matchesConnectionSearch(ipv6Row, "domain:example.org")).toBe(true);
  });
});

describe("prepareConnectionEntries sorting and filtering", () => {
  const rows = [
    makeRow({
      id: "b",
      createdAt: 1000n,
      closedAt: null,
      processInfo: makeProcessInfo({ processPath: "/usr/bin/curl" }),
      domain: "b.example.com",
      network: "tcp",
      inbound: "tun-in",
      rule: "rule-2",
      outbound: "proxy-b",
      downlinkRate: 200,
      uplinkRate: 50,
      downlinkTotal: 2000n,
      uplinkTotal: 500n,
    }),
    makeRow({
      id: "a",
      createdAt: 3000n,
      closedAt: null,
      processInfo: makeProcessInfo({ processPath: "" }),
      domain: "a.example.com",
      network: "udp",
      inbound: "mixed-in",
      rule: "",
      outbound: "proxy-a",
      downlinkRate: 500,
      uplinkRate: 100,
      downlinkTotal: 1000n,
      uplinkTotal: 9007199254740993n,
    }),
    makeRow({
      id: "c",
      createdAt: 2000n,
      closedAt: 4500,
      processInfo: makeProcessInfo({ packageNames: ["com.zeta.app"] }),
      domain: "c.example.com",
      network: "tcp",
      inbound: "socks-in",
      rule: "rule-1",
      outbound: "direct",
      downlinkRate: 0,
      uplinkRate: 0,
      downlinkTotal: 9007199254740994n,
      uplinkTotal: 9007199254740992n,
    }),
    makeRow({
      id: "d",
      createdAt: 2000n,
      closedAt: 3000,
      processInfo: makeProcessInfo({ processPath: "/usr/bin/alpha" }),
      domain: "d.example.com",
      network: "udp",
      inbound: "http-in",
      rule: "rule-3",
      outbound: "proxy-c",
      downlinkRate: 0,
      uplinkRate: 0,
      downlinkTotal: 500n,
      uplinkTotal: 100n,
    }),
  ];

  it("sorts by createdAt latest to oldest by default with deterministic id tie-breaking", () => {
    const result = prepareConnectionEntries(rows, "all", "", null, 5000);
    expect(result.map((entry) => entry.row.connection.id)).toEqual(["a", "c", "d", "b"]);
  });

  it("places empty text values at the bottom in both asc and desc order", () => {
    const processAsc = prepareConnectionEntries(rows, "all", "", { key: "process", direction: "asc" }, 5000);
    expect(processAsc.map((entry) => entry.row.connection.id)).toEqual(["d", "c", "b", "a"]);

    const processDesc = prepareConnectionEntries(
      rows,
      "all",
      "",
      { key: "process", direction: "desc" },
      5000,
    );
    expect(processDesc.map((entry) => entry.row.connection.id)).toEqual(["b", "c", "d", "a"]);

    const ruleAsc = prepareConnectionEntries(rows, "all", "", { key: "rule", direction: "asc" }, 5000);
    expect(ruleAsc.map((entry) => entry.row.connection.id)).toEqual(["c", "b", "d", "a"]);
  });

  it("places closed connections at the bottom when sorting by live speed in both asc and desc", () => {
    const dlAsc = prepareConnectionEntries(
      rows,
      "all",
      "",
      { key: "downlinkRate", direction: "asc" },
      5000,
    );
    expect(dlAsc.map((entry) => entry.row.connection.id)).toEqual(["b", "a", "c", "d"]);

    const dlDesc = prepareConnectionEntries(
      rows,
      "all",
      "",
      { key: "downlinkRate", direction: "desc" },
      5000,
    );
    expect(dlDesc.map((entry) => entry.row.connection.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("sorts remaining columns accurately including bigint totals and duration", () => {
    expect(
      prepareConnectionEntries(rows, "all", "", { key: "destination", direction: "asc" }, 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["a", "b", "c", "d"]);

    expect(
      prepareConnectionEntries(rows, "all", "", { key: "network", direction: "desc" }, 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["a", "d", "c", "b"]);

    expect(
      prepareConnectionEntries(rows, "all", "", { key: "inbound", direction: "asc" }, 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["d", "a", "c", "b"]);

    expect(
      prepareConnectionEntries(rows, "all", "", { key: "outbound", direction: "asc" }, 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["c", "a", "b", "d"]);

    expect(
      prepareConnectionEntries(rows, "all", "", { key: "uplinkRate", direction: "asc" }, 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["b", "a", "c", "d"]);

    expect(
      prepareConnectionEntries(
        rows,
        "all",
        "",
        { key: "downlinkTotal", direction: "desc" },
        5000,
      ).map((e) => e.row.connection.id),
    ).toEqual(["c", "b", "a", "d"]);

    // Verifies exact bigint precision above Number.MAX_SAFE_INTEGER
    expect(
      prepareConnectionEntries(rows, "all", "", { key: "uplinkTotal", direction: "desc" }, 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["a", "c", "b", "d"]);

    // Durations at nowMs=5000: d=1000ms, a=2000ms, c=2500ms, b=4000ms
    expect(
      prepareConnectionEntries(rows, "all", "", { key: "duration", direction: "asc" }, 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["d", "a", "c", "b"]);
    expect(
      prepareConnectionEntries(rows, "all", "", { key: "duration", direction: "desc" }, 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["b", "c", "a", "d"]);
  });

  it("clamps negative clock skew durations to zero", () => {
    const skewed = [
      makeRow({ id: "skew", createdAt: 10_000n, closedAt: null }),
      makeRow({ id: "normal", createdAt: 4_000n, closedAt: null }),
    ];
    const sorted = prepareConnectionEntries(
      skewed,
      "active",
      "",
      { key: "duration", direction: "asc" },
      5_000,
    );
    expect(sorted.map((entry) => entry.row.connection.id)).toEqual(["skew", "normal"]);
  });
});

describe("formatDurationMs", () => {
  it("clamps negative/invalid values and handles rounding boundaries monotonically", () => {
    expect(formatDurationMs(-50)).toBe("0ms");
    expect(formatDurationMs(Number.NaN)).toBe("0ms");
    expect(formatDurationMs(0)).toBe("0ms");
    expect(formatDurationMs(999.4)).toBe("999ms");
    expect(formatDurationMs(999.6)).toBe("1.0s");
    expect(formatDurationMs(9949)).toBe("9.9s");
    expect(formatDurationMs(9950)).toBe("10s");
    expect(formatDurationMs(59499)).toBe("59s");
    expect(formatDurationMs(59500)).toBe("1m 0s");
    expect(formatDurationMs(119499)).toBe("1m 59s");
    expect(formatDurationMs(119500)).toBe("2m 0s");
    expect(formatDurationMs(3_599_499)).toBe("59m 59s");
    expect(formatDurationMs(3_599_500)).toBe("1h 0m");
    expect(formatDurationMs(3_660_000)).toBe("1h 1m");
  });
});

describe("connectionPreferences", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips state filter and sort preferences", () => {
    expect(loadConnectionStateFilter()).toBe("active");
    saveConnectionStateFilter("closed");
    expect(loadConnectionStateFilter()).toBe("closed");

    expect(loadConnectionSort()).toBeNull();
    saveConnectionSort({ key: "destination", direction: "asc" });
    expect(loadConnectionSort()).toEqual({ key: "destination", direction: "asc" });

    saveConnectionSort(null);
    expect(loadConnectionSort()).toBeNull();
  });

  it("migrates legacy string sort preferences and invalid objects back to default null", () => {
    localStorage.setItem("sing-box-dashboard.connection-sort", JSON.stringify("date"));
    expect(loadConnectionSort()).toBeNull();

    localStorage.setItem("sing-box-dashboard.connection-sort", JSON.stringify("traffic"));
    expect(loadConnectionSort()).toBeNull();

    localStorage.setItem(
      "sing-box-dashboard.connection-sort",
      JSON.stringify({ key: "unknown", direction: "asc" }),
    );
    expect(loadConnectionSort()).toBeNull();

    localStorage.setItem(
      "sing-box-dashboard.connection-sort",
      JSON.stringify({ key: "process", direction: "sideways" }),
    );
    expect(loadConnectionSort()).toBeNull();
  });
});

describe("computeTableColumnWidths", () => {
  it("clamps to minimum column widths when availableWidth is narrower or invalid", () => {
    for (const width of [0, -100, Number.NaN, 800, TABLE_MIN_TOTAL_WIDTH]) {
      const layout = computeTableColumnWidths(width);
      expect(layout.totalWidth).toBe(TABLE_MIN_TOTAL_WIDTH);
      for (const [id, fixedWidth] of Object.entries(TABLE_FIXED_COLUMN_WIDTHS)) {
        expect(layout.widths[id as keyof typeof layout.widths]).toBe(fixedWidth);
      }
      for (const spec of TABLE_EXPANDABLE_COLUMNS) {
        expect(layout.widths[spec.key]).toBe(spec.minWidth);
      }
    }
  });

  it("keeps fixed columns constant regardless of width and matches exact pixel sum", () => {
    for (const width of [
      800,
      TABLE_MIN_TOTAL_WIDTH,
      TABLE_MIN_TOTAL_WIDTH + 1.7,
      1500,
      1600,
      1919,
      2560,
      4000,
    ]) {
      const layout = computeTableColumnWidths(width);
      const expectedTotal = Math.max(TABLE_MIN_TOTAL_WIDTH, Math.floor(width));
      expect(layout.totalWidth).toBe(expectedTotal);

      for (const [id, fixedWidth] of Object.entries(TABLE_FIXED_COLUMN_WIDTHS)) {
        expect(layout.widths[id as keyof typeof layout.widths]).toBe(fixedWidth);
      }
      for (const spec of TABLE_EXPANDABLE_COLUMNS) {
        expect(layout.widths[spec.key]).toBeGreaterThanOrEqual(spec.minWidth);
      }

      const sum = Object.values(layout.widths).reduce((acc, value) => acc + value, 0);
      expect(sum).toBe(layout.totalWidth);
    }
  });

  it("expands destination (4x), matched rule (2x), and process/inbound/outbound (1x) in 3 tiers", () => {
    const baseline = computeTableColumnWidths(TABLE_MIN_TOTAL_WIDTH);
    const expanded = computeTableColumnWidths(TABLE_MIN_TOTAL_WIDTH + 900);

    expect(expanded.widths.destination - baseline.widths.destination).toBe(400);
    expect(expanded.widths.rule - baseline.widths.rule).toBe(200);
    expect(expanded.widths.process - baseline.widths.process).toBe(100);
    expect(expanded.widths.inbound - baseline.widths.inbound).toBe(100);
    expect(expanded.widths.outbound - baseline.widths.outbound).toBe(100);

    for (const id of Object.keys(TABLE_FIXED_COLUMN_WIDTHS)) {
      const key = id as keyof typeof TABLE_FIXED_COLUMN_WIDTHS;
      expect(expanded.widths[key]).toBe(baseline.widths[key]);
    }
  });

  it("enforces destination > rule > shared process/inbound/outbound minimum widths and compact type width", () => {
    const minByKey = Object.fromEntries(
      TABLE_EXPANDABLE_COLUMNS.map((spec) => [spec.key, spec.minWidth]),
    );
    expect(TABLE_FIXED_COLUMN_WIDTHS.network).toBe(64);
    expect(TABLE_MIN_TOTAL_WIDTH).toBe(1520);
    expect(minByKey.destination).toBe(240);
    expect(minByKey.rule).toBe(192);
    expect(minByKey.process).toBe(140);
    expect(minByKey.inbound).toBe(140);
    expect(minByKey.outbound).toBe(140);
    expect(minByKey.destination).toBeGreaterThan(minByKey.rule);
    expect(minByKey.rule).toBeGreaterThan(minByKey.process);
    expect(minByKey.process).toBe(minByKey.inbound);
    expect(minByKey.inbound).toBe(minByKey.outbound);
  });
});
