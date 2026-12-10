import { urlTestDelayTone, type DelayTone } from "../api/format";
import type { Group, GroupItem } from "../gen/daemon/started_service_pb";

export const SINGLE_URL_TEST_TIMEOUT_MS = 20_000;
export const GROUP_BATCH_CONCURRENCY = 10;
export const GROUP_BATCH_TIMEOUT_MS = 16_000;
export const MAX_GROUP_URL_TEST_TIMEOUT_MS = 60_000;

export interface ItemDelayState {
  readonly time: bigint;
  readonly delay: number;
}

export interface GroupSnapshotEntry {
  readonly selectable: boolean;
  readonly selected: string;
  readonly isExpand: boolean;
  readonly itemTags: readonly string[];
}

export interface GroupsSnapshot {
  readonly groupsByTag: ReadonlyMap<string, GroupSnapshotEntry>;
  readonly itemsByTag: ReadonlyMap<string, ItemDelayState>;
}

export interface PendingUrlTest {
  readonly runId: number;
  readonly tag: string;
  readonly isGroup: boolean;
  readonly watchedTags: readonly string[];
  readonly baselineItems: ReadonlyMap<string, ItemDelayState>;
  readonly baselineSelected: string | null;
  readonly allUntested: boolean;
  readonly rpcSettled: boolean;
  readonly streamCompleted: boolean;
  readonly streamFailed: boolean;
  readonly timeoutMs: number;
}

export interface ReconcileResult {
  readonly nextPending: Map<string, PendingUrlTest>;
  readonly completed: string[];
  readonly confirmedFailed: string[];
}

export interface SettleRpcResult {
  readonly nextPending: Map<string, PendingUrlTest>;
  readonly completed: boolean;
  readonly confirmedFailed: boolean;
}

export interface ItemDelayDisplay {
  readonly label: string;
  readonly tone: DelayTone;
}

const EMPTY_DELAY_STATE: ItemDelayState = { time: 0n, delay: 0 };

function isUntestedState(state: ItemDelayState | undefined): boolean {
  return state === undefined || (state.time === 0n && state.delay === 0);
}

export function buildGroupsSnapshot(groups: readonly Group[]): GroupsSnapshot {
  const groupsByTag = new Map<string, GroupSnapshotEntry>();
  const itemsByTag = new Map<string, ItemDelayState>();

  for (const group of groups) {
    const itemTags: string[] = [];
    for (const item of group.items) {
      itemTags.push(item.tag);
      itemsByTag.set(item.tag, {
        time: item.urlTestTime,
        delay: item.urlTestDelay,
      });
    }
    groupsByTag.set(group.tag, {
      selectable: group.selectable,
      selected: group.selected,
      isExpand: group.isExpand,
      itemTags,
    });
  }

  return { groupsByTag, itemsByTag };
}

export function hasGroupsSnapshotDiff(prev: GroupsSnapshot, next: GroupsSnapshot): boolean {
  if (
    prev.groupsByTag.size !== next.groupsByTag.size ||
    prev.itemsByTag.size !== next.itemsByTag.size
  ) {
    return true;
  }

  for (const [tag, prevGroup] of prev.groupsByTag) {
    const nextGroup = next.groupsByTag.get(tag);
    if (
      nextGroup === undefined ||
      prevGroup.selectable !== nextGroup.selectable ||
      prevGroup.selected !== nextGroup.selected ||
      prevGroup.isExpand !== nextGroup.isExpand ||
      prevGroup.itemTags.length !== nextGroup.itemTags.length
    ) {
      return true;
    }
    for (let index = 0; index < prevGroup.itemTags.length; index += 1) {
      if (prevGroup.itemTags[index] !== nextGroup.itemTags[index]) {
        return true;
      }
    }
  }

  for (const [tag, prevItem] of prev.itemsByTag) {
    const nextItem = next.itemsByTag.get(tag);
    if (
      nextItem === undefined ||
      prevItem.time !== nextItem.time ||
      prevItem.delay !== nextItem.delay
    ) {
      return true;
    }
  }

  return false;
}

export function collectGroupMemberTags(groupTag: string, snapshot: GroupsSnapshot): string[] {
  const visited = new Set<string>();
  const members = new Set<string>();
  const stack = [groupTag];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);
    const group = snapshot.groupsByTag.get(current);
    if (group === undefined) {
      continue;
    }
    for (const itemTag of group.itemTags) {
      members.add(itemTag);
      if (snapshot.groupsByTag.has(itemTag) && !visited.has(itemTag)) {
        stack.push(itemTag);
      }
    }
  }

  return Array.from(members);
}

export function createPendingUrlTest(
  tag: string,
  snapshot: GroupsSnapshot,
  runId: number,
): PendingUrlTest {
  const group = snapshot.groupsByTag.get(tag);
  const isGroup = group !== undefined;

  let watchedTags: string[];
  let baselineSelected: string | null = null;
  let timeoutMs = SINGLE_URL_TEST_TIMEOUT_MS;

  if (group !== undefined) {
    const memberSet = new Set(collectGroupMemberTags(tag, snapshot));
    if (snapshot.itemsByTag.has(tag)) {
      memberSet.add(tag);
    }
    watchedTags = memberSet.size > 0 ? Array.from(memberSet) : [tag];
    baselineSelected = group.selectable ? null : group.selected;
    const batches = Math.ceil(Math.max(1, watchedTags.length) / GROUP_BATCH_CONCURRENCY);
    timeoutMs = Math.min(
      MAX_GROUP_URL_TEST_TIMEOUT_MS,
      Math.max(SINGLE_URL_TEST_TIMEOUT_MS, batches * GROUP_BATCH_TIMEOUT_MS),
    );
  } else {
    watchedTags = [tag];
  }

  const baselineItems = new Map<string, ItemDelayState>();
  for (const watchedTag of watchedTags) {
    baselineItems.set(watchedTag, snapshot.itemsByTag.get(watchedTag) ?? EMPTY_DELAY_STATE);
  }

  const allUntested = watchedTags.every((watchedTag) =>
    isUntestedState(baselineItems.get(watchedTag)),
  );

  return {
    runId,
    tag,
    isGroup,
    watchedTags,
    baselineItems,
    baselineSelected,
    allUntested,
    rpcSettled: false,
    streamCompleted: false,
    streamFailed: false,
    timeoutMs,
  };
}

export function reconcilePendingUrlTests(
  pending: ReadonlyMap<string, PendingUrlTest>,
  prevSnapshot: GroupsSnapshot | null,
  nextSnapshot: GroupsSnapshot,
): ReconcileResult {
  if (pending.size === 0) {
    return {
      nextPending: new Map(),
      completed: [],
      confirmedFailed: [],
    };
  }

  const nextPending = new Map(pending);
  const completed: string[] = [];
  const confirmedFailed: string[] = [];
  const hasAnyDiff = prevSnapshot === null ? true : hasGroupsSnapshotDiff(prevSnapshot, nextSnapshot);
  const claimedTags = new Set<string>();

  // Pass 1: Remove entries whose outbound/group disappeared (e.g. profile reload).
  for (const [tag, entry] of nextPending) {
    if (!nextSnapshot.groupsByTag.has(entry.tag) && !nextSnapshot.itemsByTag.has(entry.tag)) {
      nextPending.delete(tag);
      completed.push(entry.tag);
    }
  }

  // Clear stale streamFailed if a subsequent stream update resolved the item before RPC settled.
  for (const [tag, entry] of nextPending) {
    if (!entry.streamCompleted || !entry.streamFailed) {
      continue;
    }
    const current = nextSnapshot.itemsByTag.get(entry.tag);
    if (current === undefined || !isUntestedState(current)) {
      nextPending.set(tag, {
        ...entry,
        streamFailed: false,
      });
    }
  }

  // Pass 2: Direct delay/timestamp changes for leaf (non-group) tests.
  for (const [tag, entry] of nextPending) {
    if (entry.isGroup || entry.streamCompleted) {
      continue;
    }
    const current = nextSnapshot.itemsByTag.get(entry.tag);
    if (current === undefined) {
      // Tag no longer appears as a group item (e.g. became a top-level group only).
      nextPending.set(tag, {
        ...entry,
        streamCompleted: true,
        streamFailed: false,
      });
      continue;
    }
    const baseline = entry.baselineItems.get(entry.tag) ?? EMPTY_DELAY_STATE;
    if (current.time !== baseline.time || current.delay !== baseline.delay) {
      nextPending.set(tag, {
        ...entry,
        streamCompleted: true,
        streamFailed: isUntestedState(current),
      });
      claimedTags.add(entry.tag);
    }
  }

  // Pass 3: Direct changes for group tests (ignore changes solely claimed by concurrent leaf tests).
  for (const [tag, entry] of nextPending) {
    if (!entry.isGroup || entry.streamCompleted) {
      continue;
    }
    const nextGroup = nextSnapshot.groupsByTag.get(entry.tag);
    const selectedChanged =
      nextGroup !== undefined &&
      entry.baselineSelected !== null &&
      nextGroup.selected !== entry.baselineSelected;

    const changedTags: string[] = [];
    for (const watchedTag of entry.watchedTags) {
      const current = nextSnapshot.itemsByTag.get(watchedTag);
      if (current === undefined) {
        continue;
      }
      const baseline = entry.baselineItems.get(watchedTag) ?? EMPTY_DELAY_STATE;
      if (current.time !== baseline.time || current.delay !== baseline.delay) {
        changedTags.push(watchedTag);
      }
    }

    const completedByStream =
      selectedChanged ||
      changedTags.some((watchedTag) => !claimedTags.has(watchedTag)) ||
      (changedTags.length > 0 && entry.watchedTags.every((watchedTag) => claimedTags.has(watchedTag)));

    if (!completedByStream) {
      continue;
    }

    const selfItem = nextSnapshot.itemsByTag.get(entry.tag);
    const allWatchedCleared = entry.watchedTags.every((watchedTag) => {
      const current = nextSnapshot.itemsByTag.get(watchedTag);
      return current !== undefined && isUntestedState(current);
    });
    const streamFailed =
      !selectedChanged && selfItem !== undefined && isUntestedState(selfItem) && allWatchedCleared;

    nextPending.set(tag, {
      ...entry,
      streamCompleted: true,
      streamFailed,
    });
  }

  // Pass 4: No-diff stream push (NotifyUpdated emits an unchanged snapshot when a previously
  // untested outbound fails, or when a re-test completes in the same second with identical delay).
  if (!hasAnyDiff) {
    const incompleteEntries: PendingUrlTest[] = [];
    for (const entry of nextPending.values()) {
      if (!entry.streamCompleted) {
        incompleteEntries.push(entry);
      }
    }

    const untestedEntries = incompleteEntries.filter((entry) => entry.allUntested);
    if (untestedEntries.length > 0) {
      const unambiguousSingleItem = untestedEntries.length === 1;
      for (const entry of untestedEntries) {
        nextPending.set(entry.tag, {
          ...entry,
          streamCompleted: true,
          streamFailed:
            unambiguousSingleItem && !entry.isGroup && nextSnapshot.itemsByTag.has(entry.tag),
        });
      }
    } else {
      for (const entry of incompleteEntries) {
        nextPending.set(entry.tag, {
          ...entry,
          streamCompleted: true,
          streamFailed: false,
        });
      }
    }
  }

  // Pass 5: Finalize entries whose stream result and RPC acknowledgment have both arrived.
  for (const [tag, entry] of nextPending) {
    if (entry.streamCompleted && entry.rpcSettled) {
      nextPending.delete(tag);
      completed.push(entry.tag);
      if (entry.streamFailed) {
        confirmedFailed.push(entry.tag);
      }
    }
  }

  return {
    nextPending,
    completed,
    confirmedFailed,
  };
}

export function settlePendingUrlTestRpc(
  pending: ReadonlyMap<string, PendingUrlTest>,
  tag: string,
): SettleRpcResult {
  const entry = pending.get(tag);
  if (entry === undefined) {
    return {
      nextPending: new Map(pending),
      completed: false,
      confirmedFailed: false,
    };
  }

  const nextPending = new Map(pending);
  if (entry.streamCompleted) {
    nextPending.delete(tag);
    return {
      nextPending,
      completed: true,
      confirmedFailed: entry.streamFailed,
    };
  }

  nextPending.set(tag, {
    ...entry,
    rpcSettled: true,
  });

  return {
    nextPending,
    completed: false,
    confirmedFailed: false,
  };
}

export function pruneFailedTags(
  prev: ReadonlySet<string>,
  snapshot: GroupsSnapshot,
): ReadonlySet<string> {
  if (prev.size === 0) {
    return prev;
  }
  let changed = false;
  const next = new Set<string>();
  for (const tag of prev) {
    const item = snapshot.itemsByTag.get(tag);
    if (item !== undefined && isUntestedState(item)) {
      next.add(tag);
    } else {
      changed = true;
    }
  }
  return changed ? next : prev;
}

export function itemDelayDisplay(
  item: Pick<GroupItem, "urlTestTime" | "urlTestDelay">,
): ItemDelayDisplay | null {
  if (item.urlTestDelay > 0) {
    return {
      label: `${item.urlTestDelay}ms`,
      tone: urlTestDelayTone(item.urlTestDelay),
    };
  }
  if (item.urlTestTime > 0n) {
    return {
      label: "<1ms",
      tone: "good",
    };
  }
  return null;
}
