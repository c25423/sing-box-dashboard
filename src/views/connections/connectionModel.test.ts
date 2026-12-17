import { create } from "@bufbuild/protobuf";
import { createTable, getCoreRowModel, type SortingState } from "@tanstack/react-table";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConnectionRow } from "@/api/daemon";
import type { Translate } from "@/app/i18n";
import { createConnectionColumns } from "@/views/ConnectionsView";
import {
  ConnectionSchema,
  ProcessInfoSchema,
  type ProcessInfo,
} from "@/gen/daemon/started_service_pb";
import {
  computeTableColumnWidths,
  connectionDestination,
  connectionDurationMs,
  connectionInbound,
  connectionNetwork,
  connectionOutbound,
  connectionRule,
  countConnectionStates,
  cycleTableSorting,
  extractConnectionFields,
  filterConnectionEntries,
  formatDetailProcess,
  getPreparedConnectionEntry,
  matchesConnectionSearch,
  parseProcessName,
  prepareConnectionEntries,
  TABLE_COLUMN_IDS,
  TABLE_EXPANDABLE_COLUMNS,
  TABLE_FIXED_COLUMN_WIDTHS,
  TABLE_MIN_TOTAL_WIDTH,
  TABLE_MOBILE_MIN_TOTAL_WIDTH,
  TABLE_SORT_KEYS,
} from "./connectionModel";
import {
  loadConnectionSort,
  loadConnectionStateFilter,
  normalizeConnectionSort,
  saveConnectionSort,
  saveConnectionStateFilter,
} from "./connectionPreferences";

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
      closedAt:
        options.closedAt !== undefined && options.closedAt !== null
          ? BigInt(options.closedAt)
          : 0n,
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

describe("column extractors", () => {
  it("defines exact 12 columns and 11 sortable columns in canonical order", () => {
    expect(TABLE_COLUMN_IDS).toEqual([
      "status",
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
    ]);
    expect(TABLE_SORT_KEYS).toEqual(TABLE_COLUMN_IDS.slice(1));
  });

  it("extracts process names across macOS, Linux, Windows, and Android packages", () => {
    expect(parseProcessName(undefined)).toBe("");
    expect(parseProcessName(makeProcessInfo({ processPath: "", packageNames: [] }))).toBe("");
    expect(parseProcessName(makeProcessInfo({ processPath: "   ", packageNames: ["  "] }))).toBe("");
    expect(parseProcessName(makeProcessInfo({ processPath: "///" }))).toBe("");

    expect(
      parseProcessName(
        makeProcessInfo({
          processPath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        }),
      ),
    ).toBe("Google Chrome");
    expect(parseProcessName(makeProcessInfo({ processPath: "/usr/bin/curl" }))).toBe("curl");
    expect(
      parseProcessName(
        makeProcessInfo({
          processPath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        }),
      ),
    ).toBe("chrome.exe");
    expect(parseProcessName(makeProcessInfo({ processPath: "/usr/bin/curl/" }))).toBe("curl");
    expect(parseProcessName(makeProcessInfo({ processPath: "curl" }))).toBe("curl");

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

  it("formats detail process label from processPath and processId", () => {
    expect(
      formatDetailProcess(makeProcessInfo({ processPath: "/usr/bin/curl", processId: 42 })),
    ).toBe("/usr/bin/curl (42)");
    expect(
      formatDetailProcess(makeProcessInfo({ processPath: "/usr/bin/curl", processId: 0 })),
    ).toBe("/usr/bin/curl");
    expect(formatDetailProcess(makeProcessInfo({ processPath: "", processId: 99 }))).toBe("99");
    expect(formatDetailProcess(makeProcessInfo({ processPath: "  ", processId: 0 }))).toBe("");
  });

  it("extracts destination, network, inbound, rule, outbound, and duration accurately", () => {
    const withDomain = makeRow({
      id: "c1",
      domain: "api.example.com",
      destination: "93.184.216.34:443",
      network: "tcp",
      inbound: "tun-in",
      inboundType: "tun",
      rule: "geosite=cn",
      outbound: "proxy-hk",
      chainList: ["fallback-chain"],
      createdAt: 10_000n,
      closedAt: null,
    });
    expect(connectionDestination(withDomain.connection)).toBe("api.example.com");
    expect(connectionNetwork(withDomain.connection)).toBe("TCP");
    expect(connectionInbound(withDomain.connection)).toBe("tun-in");
    expect(connectionRule(withDomain.connection)).toBe("geosite=cn");
    expect(connectionOutbound(withDomain.connection)).toBe("proxy-hk");
    expect(connectionDurationMs(withDomain, 15_500)).toBe(5_500);

    const withFallbacks = makeRow({
      id: "c2",
      domain: "",
      destination: "1.1.1.1:53",
      network: "udp",
      inbound: "",
      inboundType: "direct",
      rule: "",
      outbound: "",
      chainList: ["dns-out", "selector"],
      createdAt: 10_000n,
      closedAt: 12_250,
    });
    expect(connectionDestination(withFallbacks.connection)).toBe("1.1.1.1:53");
    expect(connectionNetwork(withFallbacks.connection)).toBe("UDP");
    expect(connectionInbound(withFallbacks.connection)).toBe("direct");
    expect(connectionRule(withFallbacks.connection)).toBe("");
    expect(connectionOutbound(withFallbacks.connection)).toBe("dns-out");
    expect(connectionDurationMs(withFallbacks, 99_999)).toBe(2_250);

    const noOutbound = makeRow({
      id: "c3",
      outbound: "",
      chainList: [],
      createdAt: 20_000n,
      closedAt: null,
    });
    expect(connectionOutbound(noOutbound.connection)).toBe("");
    expect(connectionDurationMs(noOutbound, 15_000)).toBe(0);
    expect(connectionDurationMs(noOutbound, Number.NaN)).toBe(0);
  });

  it("caches extracted fields referentially per Connection instance", () => {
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
    expect(first).toEqual({
      process: "curl",
      destination: "example.com",
      network: "TCP",
      inbound: "tun-in",
      rule: "rule-a",
      outbound: "direct",
    });
  });

  it("caches PreparedConnectionEntry referentially per ConnectionRow across filterConnectionEntries calls", () => {
    const unchangedActive = makeRow({
      id: "active-1",
      domain: "keep.example.com",
      downlinkRate: 100,
    });
    const changingActive = makeRow({
      id: "active-2",
      domain: "live.example.com",
      downlinkRate: 200,
    });
    const unchangedClosed = makeRow({
      id: "closed-1",
      domain: "done.example.com",
      closedAt: 5_000,
    });

    const firstPass = filterConnectionEntries(
      [unchangedActive, changingActive, unchangedClosed],
      "all",
      "",
    );
    const updatedActive: ConnectionRow = {
      ...changingActive,
      downlinkRate: 800,
      downlinkTotal: 1024n,
    };
    const secondPass = filterConnectionEntries(
      [unchangedActive, updatedActive, unchangedClosed],
      "all",
      "",
    );

    expect(firstPass[0]).toBe(secondPass[0]);
    expect(firstPass[0]).toBe(getPreparedConnectionEntry(unchangedActive));
    expect(firstPass[2]).toBe(secondPass[2]);
    expect(firstPass[1]).not.toBe(secondPass[1]);
    // Unchanged Connection metadata still shares cached fields even when ConnectionRow changes.
    expect(firstPass[1].fields).toBe(secondPass[1].fields);

    const searchPass = filterConnectionEntries(
      [unchangedActive, updatedActive, unchangedClosed],
      "all",
      "example.com",
    );
    expect(searchPass[0]).toBe(firstPass[0]);
    expect(searchPass[1]).toBe(secondPass[1]);
    expect(searchPass[2]).toBe(firstPass[2]);
  });

  it("counts active, closed, and total connections accurately", () => {
    const rows = [
      makeRow({ id: "1", closedAt: null }),
      makeRow({ id: "2", closedAt: 5000 }),
      makeRow({ id: "3", closedAt: null }),
    ];
    expect(countConnectionStates(rows)).toEqual({ active: 2, closed: 1, all: 3 });
    expect(countConnectionStates([])).toEqual({ active: 0, closed: 0, all: 0 });
  });
});

describe("computeTableColumnWidths", () => {
  it("uses exact desktop and mobile minimum widths for all 12 columns", () => {
    expect(TABLE_FIXED_COLUMN_WIDTHS).toEqual({
      status: 36,
      network: 76,
      downlinkRate: 132,
      uplinkRate: 120,
      downlinkTotal: 132,
      uplinkTotal: 120,
      duration: 96,
    });
    expect(TABLE_MIN_TOTAL_WIDTH).toBe(
      36 + 76 + 132 + 120 + 132 + 120 + 96 + 220 + 180 + 140 + 130 + 130,
    );
    expect(TABLE_MOBILE_MIN_TOTAL_WIDTH).toBe(
      36 + 76 + 132 + 120 + 132 + 120 + 96 + 180 + 140 + 112 + 108 + 108,
    );
  });

  it("clamps to minimum column widths when availableWidth is narrower or invalid", () => {
    for (const width of [0, -100, Number.NaN, 800, TABLE_MIN_TOTAL_WIDTH]) {
      const layout = computeTableColumnWidths(width, false);
      expect(layout.totalWidth).toBe(TABLE_MIN_TOTAL_WIDTH);
      for (const [id, fixedWidth] of Object.entries(TABLE_FIXED_COLUMN_WIDTHS)) {
        expect(layout.widths[id as keyof typeof layout.widths]).toBe(fixedWidth);
      }
      for (const spec of TABLE_EXPANDABLE_COLUMNS) {
        expect(layout.widths[spec.key]).toBe(spec.minWidth);
      }
    }

    const mobileMin = computeTableColumnWidths(375, true);
    expect(mobileMin.totalWidth).toBe(TABLE_MOBILE_MIN_TOTAL_WIDTH);
    for (const spec of TABLE_EXPANDABLE_COLUMNS) {
      expect(mobileMin.widths[spec.key]).toBe(spec.mobileMinWidth);
    }
  });

  it("expands destination (4x), rule (2x), and process/inbound/outbound (1x) proportionally with exact pixel sums", () => {
    const baseline = computeTableColumnWidths(TABLE_MIN_TOTAL_WIDTH, false);
    const expanded = computeTableColumnWidths(TABLE_MIN_TOTAL_WIDTH + 900, false);

    expect(expanded.widths.destination - baseline.widths.destination).toBe(400);
    expect(expanded.widths.rule - baseline.widths.rule).toBe(200);
    expect(expanded.widths.process - baseline.widths.process).toBe(100);
    expect(expanded.widths.inbound - baseline.widths.inbound).toBe(100);
    expect(expanded.widths.outbound - baseline.widths.outbound).toBe(100);

    for (const width of [1500, 1601, 1919, 2560, 3840]) {
      const layout = computeTableColumnWidths(width, false);
      expect(layout.totalWidth).toBe(Math.max(TABLE_MIN_TOTAL_WIDTH, Math.floor(width)));
      const sum = Object.values(layout.widths).reduce((acc, value) => acc + value, 0);
      expect(sum).toBe(layout.totalWidth);
    }

    const mobileExpanded = computeTableColumnWidths(TABLE_MOBILE_MIN_TOTAL_WIDTH + 900, true);
    expect(mobileExpanded.widths.destination).toBe(180 + 400);
    expect(mobileExpanded.widths.rule).toBe(140 + 200);
    expect(mobileExpanded.widths.process).toBe(112 + 100);
    expect(mobileExpanded.widths.inbound).toBe(108 + 100);
    expect(mobileExpanded.widths.outbound).toBe(108 + 100);
    expect(Object.values(mobileExpanded.widths).reduce((acc, value) => acc + value, 0)).toBe(
      TABLE_MOBILE_MIN_TOTAL_WIDTH + 900,
    );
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

  it("matches plain keywords across visible table fields without matching hidden metadata", () => {
    expect(matchesConnectionSearch(sample, "")).toBe(true);
    expect(matchesConnectionSearch(sample, "   ")).toBe(true);
    expect(matchesConnectionSearch(sample, "safari")).toBe(true);
    expect(matchesConnectionSearch(sample, "example.com")).toBe(true);
    expect(matchesConnectionSearch(sample, "TCP")).toBe(true);
    expect(matchesConnectionSearch(sample, "tun-in")).toBe(true);
    expect(matchesConnectionSearch(sample, "geosite-cn")).toBe(true);
    expect(matchesConnectionSearch(sample, "PROXY-HK")).toBe(true);

    // Hidden fields not displayed when domain replaces raw destination IP, or source/dir:
    expect(matchesConnectionSearch(sample, "93.184")).toBe(false);
    expect(matchesConnectionSearch(sample, "Applications")).toBe(false);
    expect(matchesConnectionSearch(sample, "10.0.0.5")).toBe(false);
  });

  it("supports multi-token AND search and treats colons literally without prefix syntax", () => {
    expect(matchesConnectionSearch(sample, "safari tcp proxy-hk")).toBe(true);
    expect(matchesConnectionSearch(sample, "safari udp")).toBe(false);
    expect(matchesConnectionSearch(sample, "source:10.0.0.5")).toBe(false);

    const ipv6Row = makeRow({
      id: "c2",
      destination: "[2001:db8::1]:443",
      rule: "domain:example.org",
    });
    expect(matchesConnectionSearch(ipv6Row, "2001:db8")).toBe(true);
    expect(matchesConnectionSearch(ipv6Row, "domain:example.org")).toBe(true);
    expect(matchesConnectionSearch(ipv6Row, "[2001:db8::1]:443")).toBe(true);
  });

  it("filters batches with pre-tokenized search without crossing field boundaries", () => {
    const other = makeRow({
      id: "c2",
      domain: "cdn.other.net",
      network: "udp",
      inbound: "socks-in",
      rule: "direct",
      outbound: "direct",
      processInfo: makeProcessInfo({ processPath: "/usr/bin/curl" }),
    });

    expect(
      filterConnectionEntries([sample, other], "all", "  SAFARI   TCP   PROXY-HK  ").map(
        (entry) => entry.row.connection.id,
      ),
    ).toEqual(["c1"]);
    expect(
      filterConnectionEntries([sample, other], "all", "curl socks-in").map(
        (entry) => entry.row.connection.id,
      ),
    ).toEqual(["c2"]);
    expect(matchesConnectionSearch(sample, "example.comtcp")).toBe(false);
  });
});

describe("sorting, comparators, and tie-breaking", () => {
  const rows = [
    makeRow({
      id: "b",
      createdAt: 1000n,
      closedAt: null,
      processInfo: makeProcessInfo({ processPath: "/usr/bin/curl" }),
      domain: "b.example.com",
      network: "tcp",
      inbound: "tun-in",
      rule: "rule-10",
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
      rule: "rule-2",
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

  it("cycles single-column sort through asc -> desc -> cleared", () => {
    const asc = cycleTableSorting([], "destination", false);
    expect(asc).toEqual([{ id: "destination", desc: false }]);

    const desc = cycleTableSorting(asc, "destination", false);
    expect(desc).toEqual([{ id: "destination", desc: true }]);

    const cleared = cycleTableSorting(desc, "destination", false);
    expect(cleared).toEqual([]);

    expect(cycleTableSorting(desc, "outbound", false)).toEqual([
      { id: "outbound", desc: false },
    ]);
  });

  it("supports Shift+click multi-column sort cycling", () => {
    let state = cycleTableSorting([], "network", false);
    state = cycleTableSorting(state, "destination", true);
    expect(state).toEqual([
      { id: "network", desc: false },
      { id: "destination", desc: false },
    ]);

    state = cycleTableSorting(state, "destination", true);
    expect(state).toEqual([
      { id: "network", desc: false },
      { id: "destination", desc: true },
    ]);

    state = cycleTableSorting(state, "network", true);
    expect(state).toEqual([
      { id: "network", desc: true },
      { id: "destination", desc: true },
    ]);

    state = cycleTableSorting(state, "network", true);
    expect(state).toEqual([{ id: "destination", desc: true }]);
  });

  it("sorts by createdAt desc by default with deterministic id asc tie-breaker", () => {
    const result = prepareConnectionEntries(rows, "all", "", [], 5000);
    expect(result.map((e) => e.row.connection.id)).toEqual(["a", "c", "d", "b"]);
  });

  it("places empty text values at the bottom in both asc and desc order and uses numeric collation", () => {
    const processAsc = prepareConnectionEntries(
      rows,
      "all",
      "",
      [{ id: "process", desc: false }],
      5000,
    );
    expect(processAsc.map((e) => e.row.connection.id)).toEqual(["d", "c", "b", "a"]);

    const processDesc = prepareConnectionEntries(
      rows,
      "all",
      "",
      [{ id: "process", desc: true }],
      5000,
    );
    expect(processDesc.map((e) => e.row.connection.id)).toEqual(["b", "c", "d", "a"]);

    // Numeric collation: rule-2 < rule-3 < rule-10, and empty rule ("a") stays at bottom
    const ruleAsc = prepareConnectionEntries(
      rows,
      "all",
      "",
      [{ id: "rule", desc: false }],
      5000,
    );
    expect(ruleAsc.map((e) => e.row.connection.id)).toEqual(["c", "d", "b", "a"]);

    const ruleDesc = prepareConnectionEntries(
      rows,
      "all",
      "",
      [{ id: "rule", desc: true }],
      5000,
    );
    expect(ruleDesc.map((e) => e.row.connection.id)).toEqual(["b", "d", "c", "a"]);
  });

  it("places closed connections at the bottom when sorting by speed in both asc and desc", () => {
    const dlAsc = prepareConnectionEntries(
      rows,
      "all",
      "",
      [{ id: "downlinkRate", desc: false }],
      5000,
    );
    expect(dlAsc.map((e) => e.row.connection.id)).toEqual(["b", "a", "c", "d"]);

    const dlDesc = prepareConnectionEntries(
      rows,
      "all",
      "",
      [{ id: "downlinkRate", desc: true }],
      5000,
    );
    expect(dlDesc.map((e) => e.row.connection.id)).toEqual(["a", "b", "c", "d"]);

    const ulAsc = prepareConnectionEntries(
      rows,
      "all",
      "",
      [{ id: "uplinkRate", desc: false }],
      5000,
    );
    expect(ulAsc.map((e) => e.row.connection.id)).toEqual(["b", "a", "c", "d"]);
  });

  it("sorts bigint totals above MAX_SAFE_INTEGER and duration accurately", () => {
    expect(
      prepareConnectionEntries(rows, "all", "", [{ id: "downlinkTotal", desc: true }], 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["c", "b", "a", "d"]);

    expect(
      prepareConnectionEntries(rows, "all", "", [{ id: "uplinkTotal", desc: true }], 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["a", "c", "b", "d"]);

    // Durations at nowMs=5000: d=1000ms, a=2000ms, c=2500ms, b=4000ms
    expect(
      prepareConnectionEntries(rows, "all", "", [{ id: "duration", desc: false }], 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["d", "a", "c", "b"]);
    expect(
      prepareConnectionEntries(rows, "all", "", [{ id: "duration", desc: true }], 5000).map(
        (e) => e.row.connection.id,
      ),
    ).toEqual(["b", "c", "a", "d"]);
  });

  it("supports multi-column sort tie-breaking", () => {
    // network asc -> TCP (b, c), UDP (a, d); secondary destination desc -> TCP: c then b, UDP: d then a
    const multi = prepareConnectionEntries(
      rows,
      "all",
      "",
      [
        { id: "network", desc: false },
        { id: "destination", desc: true },
      ],
      5000,
    );
    expect(multi.map((e) => e.row.connection.id)).toEqual(["c", "b", "d", "a"]);
  });

  it("filters by active and closed state accurately", () => {
    expect(prepareConnectionEntries(rows, "active", "", [], 5000).map((e) => e.row.connection.id)).toEqual([
      "a",
      "b",
    ]);
    expect(prepareConnectionEntries(rows, "closed", "", [], 5000).map((e) => e.row.connection.id)).toEqual([
      "c",
      "d",
    ]);
  });
});

describe("connectionPreferences & legacy sort migration", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips state filter and TanStack SortingState", () => {
    expect(loadConnectionStateFilter()).toBe("active");
    saveConnectionStateFilter("closed");
    expect(loadConnectionStateFilter()).toBe("closed");

    expect(loadConnectionSort()).toEqual([]);
    saveConnectionSort([
      { id: "network", desc: false },
      { id: "downlinkRate", desc: true },
    ]);
    expect(loadConnectionSort()).toEqual([
      { id: "network", desc: false },
      { id: "downlinkRate", desc: true },
    ]);

    saveConnectionSort([]);
    expect(loadConnectionSort()).toEqual([]);
    expect(localStorage.getItem("sing-box-dashboard.connection-sort")).toBeNull();
  });

  it("migrates legacy master { key, direction } objects into valid SortingState", () => {
    localStorage.setItem(
      "sing-box-dashboard.connection-sort",
      JSON.stringify({ key: "destination", direction: "asc" }),
    );
    expect(loadConnectionSort()).toEqual([{ id: "destination", desc: false }]);

    localStorage.setItem(
      "sing-box-dashboard.connection-sort",
      JSON.stringify({ key: "downlinkRate", direction: "desc" }),
    );
    expect(loadConnectionSort()).toEqual([{ id: "downlinkRate", desc: true }]);

    localStorage.setItem(
      "sing-box-dashboard.connection-sort",
      JSON.stringify({ key: "unknown", direction: "asc" }),
    );
    expect(loadConnectionSort()).toEqual([]);

    localStorage.setItem(
      "sing-box-dashboard.connection-sort",
      JSON.stringify({ key: "process", direction: "sideways" }),
    );
    expect(loadConnectionSort()).toEqual([]);
  });

  it("migrates legacy upstream/main string sort formats into valid SortingState", () => {
    localStorage.setItem("sing-box-dashboard.connection-sort", JSON.stringify("date"));
    expect(loadConnectionSort()).toEqual([]);

    localStorage.setItem("sing-box-dashboard.connection-sort", JSON.stringify("traffic"));
    expect(loadConnectionSort()).toEqual([{ id: "downlinkRate", desc: true }]);

    localStorage.setItem("sing-box-dashboard.connection-sort", JSON.stringify("trafficTotal"));
    expect(loadConnectionSort()).toEqual([{ id: "downlinkTotal", desc: true }]);

    localStorage.setItem("sing-box-dashboard.connection-sort", JSON.stringify("invalid-mode"));
    expect(loadConnectionSort()).toEqual([]);
  });

  it("sanitizes malformed SortingState arrays", () => {
    expect(
      normalizeConnectionSort([
        { id: "process", desc: false },
        { id: "process", desc: true },
        { id: "status", desc: false },
        { id: "rule", desc: "yes" },
        null,
        { id: "duration", desc: true },
      ]),
    ).toEqual([
      { id: "process", desc: false },
      { id: "duration", desc: true },
    ]);
  });
});

describe("TanStack Table column definitions", () => {
  const identityTranslate = ((key: string) => key) as Translate;

  function buildTable(sorting: SortingState = []) {
    return createTable({
      data: [],
      columns: createConnectionColumns(identityTranslate),
      state: { sorting },
      manualSorting: true,
      getCoreRowModel: getCoreRowModel(),
      onStateChange: () => {},
      renderFallbackValue: null,
    });
  }

  it("enables sorting on all 11 data columns via TanStack getCanSort() and disables it on status", () => {
    const table = buildTable();
    const columnsById = new Map(table.getAllLeafColumns().map((column) => [column.id, column]));

    expect(columnsById.get("status")?.getCanSort()).toBe(false);
    for (const sortKey of TABLE_SORT_KEYS) {
      expect(columnsById.get(sortKey)?.getCanSort(), `column ${sortKey} should be sortable`).toBe(
        true,
      );
    }
  });

  it("matches column header alignment metadata to content alignment across all 12 columns", () => {
    const table = buildTable();
    const alignments = Object.fromEntries(
      table
        .getAllLeafColumns()
        .map((column) => [column.id, (column.columnDef.meta as { align?: string } | undefined)?.align]),
    );

    expect(alignments).toEqual({
      status: "center",
      process: "start",
      destination: "start",
      network: "start",
      inbound: "start",
      rule: "start",
      outbound: "start",
      downlinkRate: "end",
      uplinkRate: "end",
      downlinkTotal: "end",
      uplinkTotal: "end",
      duration: "end",
    });
  });

  it("reflects active sort state on sortable columns", () => {
    const ascTable = buildTable([{ id: "downlinkRate", desc: false }]);
    expect(ascTable.getColumn("downlinkRate")?.getIsSorted()).toBe("asc");
    expect(ascTable.getColumn("destination")?.getIsSorted()).toBe(false);

    const descTable = buildTable([{ id: "downlinkRate", desc: true }]);
    expect(descTable.getColumn("downlinkRate")?.getIsSorted()).toBe("desc");
  });
});
