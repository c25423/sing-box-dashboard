import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import {
  GroupItemSchema,
  GroupSchema,
  type Group,
  type GroupItem,
} from "@/gen/daemon/started_service_pb";
import {
  buildGroupsSnapshot,
  collectGroupMemberTags,
  createPendingUrlTest,
  GROUP_BATCH_CONCURRENCY,
  GROUP_BATCH_TIMEOUT_MS,
  hasGroupsSnapshotDiff,
  itemDelayDisplay,
  MAX_GROUP_URL_TEST_TIMEOUT_MS,
  pruneFailedTags,
  reconcilePendingUrlTests,
  settlePendingUrlTestRpc,
  SINGLE_URL_TEST_TIMEOUT_MS,
  type PendingUrlTest,
} from "./groupUrlTest";

function makeItem(
  tag: string,
  options: { type?: string; time?: bigint; delay?: number } = {},
): GroupItem {
  return create(GroupItemSchema, {
    tag,
    type: options.type ?? "shadowsocks",
    urlTestTime: options.time ?? 0n,
    urlTestDelay: options.delay ?? 0,
  });
}

function makeGroup(
  tag: string,
  items: GroupItem[],
  options: { type?: string; selectable?: boolean; selected?: string; isExpand?: boolean } = {},
): Group {
  return create(GroupSchema, {
    tag,
    type: options.type ?? "selector",
    selectable: options.selectable ?? true,
    selected: options.selected ?? items[0]?.tag ?? "",
    isExpand: options.isExpand ?? true,
    items,
  });
}

function pendingMap(...entries: PendingUrlTest[]): Map<string, PendingUrlTest> {
  return new Map(entries.map((entry) => [entry.tag, entry]));
}

describe("groupUrlTest snapshot diffing", () => {
  it("detects identical vs changed group structure, metadata, and item delays", () => {
    const base = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("n1", { time: 10n, delay: 50 }), makeItem("n2")], {
        selectable: true,
        selected: "n1",
        isExpand: false,
      }),
    ]);
    const same = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("n1", { time: 10n, delay: 50 }), makeItem("n2")], {
        selectable: true,
        selected: "n1",
        isExpand: false,
      }),
    ]);
    expect(hasGroupsSnapshotDiff(base, same)).toBe(false);

    // Group count changed
    const extraGroup = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("n1", { time: 10n, delay: 50 }), makeItem("n2")]),
      makeGroup("direct-g", [makeItem("direct")]),
    ]);
    expect(hasGroupsSnapshotDiff(base, extraGroup)).toBe(true);

    // Selected changed
    const changedSelected = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("n1", { time: 10n, delay: 50 }), makeItem("n2")], {
        selectable: true,
        selected: "n2",
        isExpand: false,
      }),
    ]);
    expect(hasGroupsSnapshotDiff(base, changedSelected)).toBe(true);

    // Order changed
    const reordered = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("n2"), makeItem("n1", { time: 10n, delay: 50 })], {
        selectable: true,
        selected: "n1",
        isExpand: false,
      }),
    ]);
    expect(hasGroupsSnapshotDiff(base, reordered)).toBe(true);

    // Delay changed
    const changedDelay = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("n1", { time: 10n, delay: 65 }), makeItem("n2")], {
        selectable: true,
        selected: "n1",
        isExpand: false,
      }),
    ]);
    expect(hasGroupsSnapshotDiff(base, changedDelay)).toBe(true);

    // Timestamp changed
    const changedTime = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("n1", { time: 11n, delay: 50 }), makeItem("n2")], {
        selectable: true,
        selected: "n1",
        isExpand: false,
      }),
    ]);
    expect(hasGroupsSnapshotDiff(base, changedTime)).toBe(true);
  });
});

describe("groupUrlTest state machine", () => {
  it("returns empty result when pending map is empty", () => {
    const snap = buildGroupsSnapshot([makeGroup("proxy", [makeItem("node-a")])]);
    const result = reconcilePendingUrlTests(new Map(), snap, snap);
    expect(result.nextPending.size).toBe(0);
    expect(result.completed).toEqual([]);
    expect(result.confirmedFailed).toEqual([]);
  });

  it("handles settlePendingUrlTestRpc safely for unknown tags", () => {
    const snap = buildGroupsSnapshot([makeGroup("proxy", [makeItem("node-a")])]);
    const pending = pendingMap(createPendingUrlTest("node-a", snap, 1));
    const result = settlePendingUrlTestRpc(pending, "missing");
    expect(result.completed).toBe(false);
    expect(result.confirmedFailed).toBe(false);
    expect(result.nextPending.has("node-a")).toBe(true);
  });

  it("completes an untested leaf when it succeeds with delay > 0", () => {
    const prev = buildGroupsSnapshot([makeGroup("proxy", [makeItem("node-a")])]);
    const pending = createPendingUrlTest("node-a", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "node-a");
    expect(settled.completed).toBe(false);

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 100n, delay: 42 })]),
    ]);
    const result = reconcilePendingUrlTests(settled.nextPending, prev, next);

    expect(result.completed).toEqual(["node-a"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.size).toBe(0);
  });

  it("completes an untested leaf when it succeeds in <1ms (time > 0n, delay === 0)", () => {
    const prev = buildGroupsSnapshot([makeGroup("proxy", [makeItem("local-node")])]);
    const pending = createPendingUrlTest("local-node", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "local-node");

    const nextItem = makeItem("local-node", { time: 101n, delay: 0 });
    const next = buildGroupsSnapshot([makeGroup("proxy", [nextItem])]);
    const result = reconcilePendingUrlTests(settled.nextPending, prev, next);

    expect(result.completed).toEqual(["local-node"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(itemDelayDisplay(nextItem)).toEqual({ label: "<1ms", tone: "good" });
  });

  it("completes a previously tested leaf when delay or timestamp updates", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 100n, delay: 42 })]),
    ]);
    const pending = createPendingUrlTest("node-a", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "node-a");

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 105n, delay: 85 })]),
    ]);
    const result = reconcilePendingUrlTests(settled.nextPending, prev, next);

    expect(result.completed).toEqual(["node-a"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.size).toBe(0);
  });

  it("marks a previously tested leaf as confirmedFailed when it drops to (0n, 0)", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 100n, delay: 42 })]),
    ]);
    const pending = createPendingUrlTest("node-a", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "node-a");

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 0n, delay: 0 })]),
    ]);
    const result = reconcilePendingUrlTests(settled.nextPending, prev, next);

    expect(result.completed).toEqual(["node-a"]);
    expect(result.confirmedFailed).toEqual(["node-a"]);
    expect(result.nextPending.size).toBe(0);
  });

  it("marks an untested leaf as confirmedFailed on a no-diff stream push when alone", () => {
    const prev = buildGroupsSnapshot([makeGroup("proxy", [makeItem("node-a")])]);
    const pending = createPendingUrlTest("node-a", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "node-a");

    const next = buildGroupsSnapshot([makeGroup("proxy", [makeItem("node-a")])]);
    expect(hasGroupsSnapshotDiff(prev, next)).toBe(false);

    const result = reconcilePendingUrlTests(settled.nextPending, prev, next);

    expect(result.completed).toEqual(["node-a"]);
    expect(result.confirmedFailed).toEqual(["node-a"]);
    expect(result.nextPending.size).toBe(0);
  });

  it("completes a re-tested leaf on a no-diff push without marking it failed", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 100n, delay: 42 })]),
    ]);
    const pending = createPendingUrlTest("node-a", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "node-a");

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 100n, delay: 42 })]),
    ]);
    const result = reconcilePendingUrlTests(settled.nextPending, prev, next);

    expect(result.completed).toEqual(["node-a"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.size).toBe(0);
  });

  it("does not clear a slow pending leaf when a concurrent fast leaf finishes", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("fast"), makeItem("slow")]),
    ]);
    const fastPending = createPendingUrlTest("fast", prev, 1);
    const slowPending = createPendingUrlTest("slow", prev, 2);

    let state = settlePendingUrlTestRpc(pendingMap(fastPending, slowPending), "fast").nextPending;
    state = settlePendingUrlTestRpc(state, "slow").nextPending;

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("fast", { time: 101n, delay: 20 }), makeItem("slow")]),
    ]);
    const result = reconcilePendingUrlTests(state, prev, next);

    expect(result.completed).toEqual(["fast"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.has("fast")).toBe(false);
    expect(result.nextPending.has("slow")).toBe(true);
  });

  it("clears only the untested failing leaf on a no-diff push while keeping a tested slow leaf pending", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [
        makeItem("untested-bad"),
        makeItem("tested-slow", { time: 100n, delay: 50 }),
      ]),
    ]);
    const badPending = createPendingUrlTest("untested-bad", prev, 1);
    const slowPending = createPendingUrlTest("tested-slow", prev, 2);

    let state = settlePendingUrlTestRpc(pendingMap(badPending, slowPending), "untested-bad").nextPending;
    state = settlePendingUrlTestRpc(state, "tested-slow").nextPending;

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [
        makeItem("untested-bad"),
        makeItem("tested-slow", { time: 100n, delay: 50 }),
      ]),
    ]);
    const result = reconcilePendingUrlTests(state, prev, next);

    expect(result.completed).toEqual(["untested-bad"]);
    expect(result.confirmedFailed).toEqual(["untested-bad"]);
    expect(result.nextPending.has("tested-slow")).toBe(true);
    expect(result.nextPending.get("tested-slow")?.streamCompleted).toBe(false);
  });

  it("clears both concurrent untested leaves on a no-diff push without attributing failure to either", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a"), makeItem("node-b")]),
    ]);
    const aPending = createPendingUrlTest("node-a", prev, 1);
    const bPending = createPendingUrlTest("node-b", prev, 2);

    let state = settlePendingUrlTestRpc(pendingMap(aPending, bPending), "node-a").nextPending;
    state = settlePendingUrlTestRpc(state, "node-b").nextPending;

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a"), makeItem("node-b")]),
    ]);
    const result = reconcilePendingUrlTests(state, prev, next);

    expect(result.completed.sort()).toEqual(["node-a", "node-b"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.size).toBe(0);
  });

  it("ignores unrelated selection changes while a leaf test is pending", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a"), makeItem("node-b")], { selected: "node-a" }),
    ]);
    const pending = createPendingUrlTest("node-b", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "node-b");

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a"), makeItem("node-b")], { selected: "node-b" }),
    ]);
    const result = reconcilePendingUrlTests(settled.nextPending, prev, next);

    expect(result.completed).toEqual([]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.has("node-b")).toBe(true);
    expect(result.nextPending.get("node-b")?.streamCompleted).toBe(false);
  });

  it("handles stream result arriving before RPC settles and preserves failure state", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 100n, delay: 42 })]),
    ]);
    const pending = createPendingUrlTest("node-a", prev, 1);

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 0n, delay: 0 })]),
    ]);
    const streamResult = reconcilePendingUrlTests(pendingMap(pending), prev, next);

    expect(streamResult.completed).toEqual([]);
    expect(streamResult.nextPending.get("node-a")?.streamCompleted).toBe(true);
    expect(streamResult.nextPending.get("node-a")?.streamFailed).toBe(true);

    const rpcResult = settlePendingUrlTestRpc(streamResult.nextPending, "node-a");
    expect(rpcResult.completed).toBe(true);
    expect(rpcResult.confirmedFailed).toBe(true);
    expect(rpcResult.nextPending.size).toBe(0);
  });

  it("claims single-member updates without prematurely clearing a multi-member group test, but clears single-member groups", () => {
    const multiPrev = buildGroupsSnapshot([
      makeGroup("multi", [makeItem("m1"), makeItem("m2")]),
    ]);
    let multiState = pendingMap(
      createPendingUrlTest("multi", multiPrev, 1),
      createPendingUrlTest("m1", multiPrev, 2),
    );
    multiState = settlePendingUrlTestRpc(multiState, "multi").nextPending;
    multiState = settlePendingUrlTestRpc(multiState, "m1").nextPending;

    const multiNext = buildGroupsSnapshot([
      makeGroup("multi", [makeItem("m1", { time: 101n, delay: 30 }), makeItem("m2")]),
    ]);
    const multiResult = reconcilePendingUrlTests(multiState, multiPrev, multiNext);

    expect(multiResult.completed).toEqual(["m1"]);
    expect(multiResult.nextPending.has("multi")).toBe(true);

    const singlePrev = buildGroupsSnapshot([makeGroup("solo", [makeItem("only")])]);
    let singleState = pendingMap(
      createPendingUrlTest("solo", singlePrev, 3),
      createPendingUrlTest("only", singlePrev, 4),
    );
    singleState = settlePendingUrlTestRpc(singleState, "solo").nextPending;
    singleState = settlePendingUrlTestRpc(singleState, "only").nextPending;

    const singleNext = buildGroupsSnapshot([
      makeGroup("solo", [makeItem("only", { time: 102n, delay: 25 })]),
    ]);
    const singleResult = reconcilePendingUrlTests(singleState, singlePrev, singleNext);

    expect(singleResult.completed.sort()).toEqual(["only", "solo"]);
    expect(singleResult.nextPending.size).toBe(0);
  });

  it("handles nested group tags, cycle safety, selected changes, and adaptive timeout scaling", () => {
    const cyclic = buildGroupsSnapshot([
      makeGroup("a", [makeItem("b", { type: "urltest" }), makeItem("leaf-1")], {
        type: "urltest",
        selectable: false,
      }),
      makeGroup("b", [makeItem("a", { type: "urltest" }), makeItem("leaf-2")], {
        type: "urltest",
        selectable: false,
      }),
    ]);

    expect(collectGroupMemberTags("a", cyclic).sort()).toEqual(["a", "b", "leaf-1", "leaf-2"]);

    const nestedPending = createPendingUrlTest("a", cyclic, 1);
    expect(nestedPending.isGroup).toBe(true);
    expect(nestedPending.timeoutMs).toBe(SINGLE_URL_TEST_TIMEOUT_MS);

    const settled = settlePendingUrlTestRpc(pendingMap(nestedPending), "a").nextPending;
    const nextSelected = buildGroupsSnapshot([
      makeGroup("a", [makeItem("b", { type: "urltest" }), makeItem("leaf-1")], {
        type: "urltest",
        selectable: false,
        selected: "leaf-1",
      }),
      makeGroup("b", [makeItem("a", { type: "urltest" }), makeItem("leaf-2")], {
        type: "urltest",
        selectable: false,
      }),
    ]);
    const selectedResult = reconcilePendingUrlTests(settled, cyclic, nextSelected);
    expect(selectedResult.completed).toEqual(["a"]);
    expect(selectedResult.confirmedFailed).toEqual([]);

    // Empty group falls back to watching its own tag with single timeout
    const emptySnap = buildGroupsSnapshot([makeGroup("empty", [])]);
    const emptyPending = createPendingUrlTest("empty", emptySnap, 99);
    expect(emptyPending.watchedTags).toEqual(["empty"]);
    expect(emptyPending.timeoutMs).toBe(SINGLE_URL_TEST_TIMEOUT_MS);

    const mediumItems = Array.from({ length: GROUP_BATCH_CONCURRENCY * 2 }, (_, idx) =>
      makeItem(`n-${idx}`),
    );
    const mediumSnap = buildGroupsSnapshot([makeGroup("medium", mediumItems)]);
    expect(createPendingUrlTest("medium", mediumSnap, 2).timeoutMs).toBe(
      2 * GROUP_BATCH_TIMEOUT_MS,
    );

    const hugeItems = Array.from({ length: GROUP_BATCH_CONCURRENCY * 10 }, (_, idx) =>
      makeItem(`h-${idx}`),
    );
    const hugeSnap = buildGroupsSnapshot([makeGroup("huge", hugeItems)]);
    expect(createPendingUrlTest("huge", hugeSnap, 3).timeoutMs).toBe(
      MAX_GROUP_URL_TEST_TIMEOUT_MS,
    );
  });

  it("completes a nested group test when a nested member delay updates", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("root", [makeItem("sub", { type: "urltest" })]),
      makeGroup("sub", [makeItem("leaf-1"), makeItem("leaf-2")], {
        type: "urltest",
        selectable: false,
      }),
    ]);
    const pending = createPendingUrlTest("root", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "root").nextPending;

    const next = buildGroupsSnapshot([
      makeGroup("root", [makeItem("sub", { type: "urltest" })]),
      makeGroup("sub", [makeItem("leaf-1", { time: 200n, delay: 44 }), makeItem("leaf-2")], {
        type: "urltest",
        selectable: false,
      }),
    ]);
    const result = reconcilePendingUrlTests(settled, prev, next);

    expect(result.completed).toEqual(["root"]);
    expect(result.confirmedFailed).toEqual([]);
  });

  it("marks a nested group as confirmedFailed when all watched delays and self delay drop to untested", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("root", [makeItem("sub", { type: "urltest", time: 100n, delay: 50 })]),
      makeGroup("sub", [makeItem("leaf-1", { time: 100n, delay: 50 })], {
        type: "urltest",
        selectable: false,
        selected: "leaf-1",
      }),
    ]);
    const pending = createPendingUrlTest("sub", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "sub").nextPending;

    const next = buildGroupsSnapshot([
      makeGroup("root", [makeItem("sub", { type: "urltest", time: 0n, delay: 0 })]),
      makeGroup("sub", [makeItem("leaf-1", { time: 0n, delay: 0 })], {
        type: "urltest",
        selectable: false,
        selected: "leaf-1",
      }),
    ]);
    const result = reconcilePendingUrlTests(settled, prev, next);

    expect(result.completed).toEqual(["sub"]);
    expect(result.confirmedFailed).toEqual(["sub"]);
  });

  it("clears disappeared outbounds or groups cleanly without marking them failed", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("gone-leaf"), makeItem("kept-leaf")]),
      makeGroup("gone-group", [makeItem("other")]),
    ]);
    const state = pendingMap(
      createPendingUrlTest("gone-leaf", prev, 1),
      createPendingUrlTest("gone-group", prev, 2),
      createPendingUrlTest("kept-leaf", prev, 3),
    );

    const next = buildGroupsSnapshot([makeGroup("proxy", [makeItem("kept-leaf")])]);
    const result = reconcilePendingUrlTests(state, prev, next);

    expect(result.completed.sort()).toEqual(["gone-group", "gone-leaf"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.has("kept-leaf")).toBe(true);
  });

  it("prunes failed tags when they succeed or disappear, preserving reference when unchanged", () => {
    const snap1 = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("bad-1"), makeItem("bad-2")]),
    ]);
    const initial = new Set(["bad-1", "bad-2"]);

    expect(pruneFailedTags(new Set(), snap1).size).toBe(0);
    expect(pruneFailedTags(initial, snap1)).toBe(initial);

    const snap2 = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("bad-1", { time: 100n, delay: 33 }), makeItem("bad-2")]),
    ]);
    const pruned1 = pruneFailedTags(initial, snap2);
    expect(Array.from(pruned1)).toEqual(["bad-2"]);

    const snap3 = buildGroupsSnapshot([makeGroup("proxy", [])]);
    const pruned2 = pruneFailedTags(pruned1, snap3);
    expect(pruned2.size).toBe(0);
  });

  it("maps itemDelayDisplay tones and labels accurately", () => {
    expect(itemDelayDisplay({ urlTestTime: 0n, urlTestDelay: 0 })).toBeNull();
    expect(itemDelayDisplay({ urlTestTime: 100n, urlTestDelay: 0 })).toEqual({
      label: "<1ms",
      tone: "good",
    });
    expect(itemDelayDisplay({ urlTestTime: 100n, urlTestDelay: 150 })).toEqual({
      label: "150ms",
      tone: "good",
    });
    expect(itemDelayDisplay({ urlTestTime: 100n, urlTestDelay: 799 })).toEqual({
      label: "799ms",
      tone: "good",
    });
    expect(itemDelayDisplay({ urlTestTime: 100n, urlTestDelay: 800 })).toEqual({
      label: "800ms",
      tone: "medium",
    });
    expect(itemDelayDisplay({ urlTestTime: 100n, urlTestDelay: 1499 })).toEqual({
      label: "1499ms",
      tone: "medium",
    });
    expect(itemDelayDisplay({ urlTestTime: 100n, urlTestDelay: 1500 })).toEqual({
      label: "1500ms",
      tone: "bad",
    });
  });

  it("does not mark a nested multi-member untested group as failed on a no-diff push", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("auto", { type: "urltest" }), makeItem("direct")]),
      makeGroup("auto", [makeItem("m1"), makeItem("m2")], {
        type: "urltest",
        selectable: false,
      }),
    ]);
    const pending = createPendingUrlTest("auto", prev, 1);
    const settled = settlePendingUrlTestRpc(pendingMap(pending), "auto").nextPending;

    const next = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("auto", { type: "urltest" }), makeItem("direct")]),
      makeGroup("auto", [makeItem("m1"), makeItem("m2")], {
        type: "urltest",
        selectable: false,
      }),
    ]);
    const result = reconcilePendingUrlTests(settled, prev, next);

    expect(result.completed).toEqual(["auto"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.size).toBe(0);
  });

  it("keeps a selector group test pending on manual selection changes, while completing urltest groups", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("selector-group", [makeItem("n1"), makeItem("n2")], {
        type: "selector",
        selectable: true,
        selected: "n1",
      }),
      makeGroup("auto-group", [makeItem("n1"), makeItem("n2")], {
        type: "urltest",
        selectable: false,
        selected: "n1",
      }),
    ]);
    let state = pendingMap(
      createPendingUrlTest("selector-group", prev, 1),
      createPendingUrlTest("auto-group", prev, 2),
    );
    state = settlePendingUrlTestRpc(state, "selector-group").nextPending;
    state = settlePendingUrlTestRpc(state, "auto-group").nextPending;

    const next = buildGroupsSnapshot([
      makeGroup("selector-group", [makeItem("n1"), makeItem("n2")], {
        type: "selector",
        selectable: true,
        selected: "n2",
      }),
      makeGroup("auto-group", [makeItem("n1"), makeItem("n2")], {
        type: "urltest",
        selectable: false,
        selected: "n2",
      }),
    ]);
    const result = reconcilePendingUrlTests(state, prev, next);

    expect(result.completed).toEqual(["auto-group"]);
    expect(result.confirmedFailed).toEqual([]);
    expect(result.nextPending.has("selector-group")).toBe(true);
    expect(result.nextPending.get("selector-group")?.streamCompleted).toBe(false);
  });

  it("clears stale streamFailed if a later stream update succeeds before RPC settles", () => {
    const prev = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 100n, delay: 42 })]),
    ]);
    const pending = createPendingUrlTest("node-a", prev, 1);

    const failedSnap = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 0n, delay: 0 })]),
    ]);
    const firstStream = reconcilePendingUrlTests(pendingMap(pending), prev, failedSnap);
    expect(firstStream.nextPending.get("node-a")?.streamCompleted).toBe(true);
    expect(firstStream.nextPending.get("node-a")?.streamFailed).toBe(true);

    const recoveredSnap = buildGroupsSnapshot([
      makeGroup("proxy", [makeItem("node-a", { time: 110n, delay: 38 })]),
    ]);
    const secondStream = reconcilePendingUrlTests(firstStream.nextPending, failedSnap, recoveredSnap);
    expect(secondStream.nextPending.get("node-a")?.streamCompleted).toBe(true);
    expect(secondStream.nextPending.get("node-a")?.streamFailed).toBe(false);

    const rpcResult = settlePendingUrlTestRpc(secondStream.nextPending, "node-a");
    expect(rpcResult.completed).toBe(true);
    expect(rpcResult.confirmedFailed).toBe(false);
    expect(rpcResult.nextPending.size).toBe(0);
  });
});
