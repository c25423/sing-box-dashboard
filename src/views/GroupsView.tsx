import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Folder, Loader2, Zap } from "lucide-react";

import { useStream } from "@/api/stream";
import { useApi } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useI18n } from "@/app/i18n";
import { useLatestRef } from "@/app/useLatest";
import { PageLayout } from "@/components/layout/PageLayout";
import { StreamStates } from "@/components/shared/StreamBanner";
import type { Group, GroupItem } from "@/gen/daemon/started_service_pb";
import { cn } from "@/lib/utils";
import {
  buildGroupsSnapshot,
  createPendingUrlTest,
  pruneFailedTags,
  reconcilePendingUrlTests,
  settlePendingUrlTestRpc,
  type GroupsSnapshot,
  type PendingUrlTest,
} from "./groups/groupUrlTest";
import { OutboundSelect } from "./groups/OutboundSelect";

export const GROUPS_GRID_CLASS =
  "grid grid-cols-1 gap-(--page-gap) @[38rem]/groups:grid-cols-2";

export interface GroupCardProps {
  group: Group;
  selectedTag: string;
  isSelectionPending: boolean;
  isOpen: boolean;
  isGroupTesting: boolean;
  urlTestDisabled: boolean;
  testingTags: ReadonlySet<string>;
  failedTags: ReadonlySet<string>;
  onOpenChange: (open: boolean) => void;
  onTestAll: () => void;
  onTestTag: (tag: string) => void;
  onSelectItem: (item: GroupItem) => void;
}

export function GroupCard({
  group,
  selectedTag,
  isSelectionPending,
  isOpen,
  isGroupTesting,
  urlTestDisabled,
  testingTags,
  failedTags,
  onOpenChange,
  onTestAll,
  onTestTag,
  onSelectItem,
}: GroupCardProps) {
  const { t } = useI18n();
  const testAllDisabled = isGroupTesting || urlTestDisabled || group.items.length === 0;

  return (
    <div
      role="listitem"
      className="flex min-w-0 flex-col gap-2.5 rounded-3xl border border-border bg-card px-3.5 py-3 text-card-foreground"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex min-w-0 flex-1 items-center">
          <span
            className="min-w-0 truncate text-sm leading-5 font-normal text-foreground"
            dir="auto"
            title={group.tag}
          >
            {group.tag}
          </span>
        </div>

        <button
          type="button"
          data-slot="group-test-all-btn"
          disabled={testAllDisabled}
          aria-busy={isGroupTesting || undefined}
          aria-label={`${t("Test all")}: ${group.tag}`}
          title={t("Test all")}
          onClick={onTestAll}
          className={cn(
            "relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-input/50 text-muted-foreground transition-colors outline-none hover:bg-input/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none coarse:after:absolute coarse:after:-inset-1.5 coarse:after:content-[''] dark:bg-input/80 dark:hover:bg-input",
            testAllDisabled && !isGroupTesting && "opacity-50",
          )}
        >
          {isGroupTesting ? (
            <Loader2 className="size-4 animate-spin text-foreground" aria-hidden="true" />
          ) : (
            <Zap className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>

      <OutboundSelect
        group={group}
        selectedTag={selectedTag}
        isSelectionPending={isSelectionPending}
        isOpen={isOpen}
        testingGroup={isGroupTesting}
        urlTestDisabled={urlTestDisabled}
        testingTags={testingTags}
        failedTags={failedTags}
        onOpenChange={onOpenChange}
        onTestTag={onTestTag}
        onSelectItem={onSelectItem}
      />
    </div>
  );
}

const PENDING_SELECTION_SETTLE_MS = 3000;

interface PendingSelectionEntry {
  target: string;
  baseline: string;
  runId: number;
}

function prunePendingSelection(
  prev: Readonly<Record<string, PendingSelectionEntry>>,
  groupsByTag: Map<string, Group>,
): Readonly<Record<string, PendingSelectionEntry>> {
  let changed = false;
  const next: Record<string, PendingSelectionEntry> = {};
  for (const [tag, entry] of Object.entries(prev)) {
    const group = groupsByTag.get(tag);
    if (
      group === undefined ||
      group.selected === entry.target ||
      group.selected !== entry.baseline
    ) {
      changed = true;
    } else {
      next[tag] = entry;
    }
  }
  return changed ? next : prev;
}

function clearPendingSelectionEntry(
  prev: Readonly<Record<string, PendingSelectionEntry>>,
  tag: string,
  runId: number,
): Readonly<Record<string, PendingSelectionEntry>> {
  if (prev[tag]?.runId !== runId) {
    return prev;
  }
  const updated = { ...prev };
  delete updated[tag];
  return updated;
}

function setsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const value of left) {
    if (!right.has(value)) {
      return false;
    }
  }
  return true;
}

export function GroupsView() {
  const api = useApi();
  const { t } = useI18n();
  const groups = useStream(api.groups);

  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [testingTags, setTestingTags] = useState<ReadonlySet<string>>(() => new Set());
  const [failedTags, setFailedTags] = useState<ReadonlySet<string>>(() => new Set());
  const [pendingSelection, setPendingSelection] = useState<
    Readonly<Record<string, PendingSelectionEntry>>
  >({});

  const pendingTestsRef = useRef<Map<string, PendingUrlTest>>(new Map());
  const testTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const selectionTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingSelectionRunRef = useRef<Map<string, number>>(new Map());
  const nextRunIdRef = useRef(0);
  const nextSelectionRunIdRef = useRef(0);
  const prevSnapshotRef = useRef<GroupsSnapshot | null>(null);
  const lastProcessedGroupsRef = useRef<Group[] | null>(null);
  const mountedRef = useRef(true);

  const groupItems = groups.data.groups;
  const groupItemsRef = useLatestRef(groupItems);
  const groupsPhaseRef = useLatestRef(groups.phase);
  const hasGroups = groupItems.length > 0;
  const urlTestDisabled = groups.phase !== "active";

  const groupsByTag = useMemo(
    () => new Map(groupItems.map((group) => [group.tag, group])),
    [groupItems],
  );

  const groupRowKeys = useMemo(() => {
    const seen = new Map<string, number>();
    return groupItems.map((group) => {
      const count = seen.get(group.tag) ?? 0;
      seen.set(group.tag, count + 1);
      return count === 0 ? group.tag : `${group.tag}#${count}`;
    });
  }, [groupItems]);

  const syncTestingTags = useCallback(() => {
    const next = new Set(pendingTestsRef.current.keys());
    setTestingTags((prev) => (setsEqual(prev, next) ? prev : next));
  }, []);

  const clearTestTimer = useCallback((tag: string) => {
    const timer = testTimersRef.current.get(tag);
    if (timer !== undefined) {
      clearTimeout(timer);
      testTimersRef.current.delete(tag);
    }
  }, []);

  const clearSelectionTimer = useCallback((tag: string) => {
    const timer = selectionTimersRef.current.get(tag);
    if (timer !== undefined) {
      clearTimeout(timer);
      selectionTimersRef.current.delete(tag);
    }
  }, []);

  const clearAllPendingSelections = useCallback(() => {
    for (const timer of selectionTimersRef.current.values()) {
      clearTimeout(timer);
    }
    selectionTimersRef.current.clear();
    pendingSelectionRunRef.current.clear();
    setPendingSelection((prev) => (Object.keys(prev).length === 0 ? prev : {}));
  }, []);

  const clearAllPendingTests = useCallback(() => {
    for (const timer of testTimersRef.current.values()) {
      clearTimeout(timer);
    }
    testTimersRef.current.clear();
    if (pendingTestsRef.current.size > 0) {
      pendingTestsRef.current = new Map();
      setTestingTags((prev) => (prev.size === 0 ? prev : new Set()));
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const testTimers = testTimersRef.current;
    const selectionTimers = selectionTimersRef.current;
    const selectionRuns = pendingSelectionRunRef.current;
    return () => {
      mountedRef.current = false;
      for (const timer of testTimers.values()) {
        clearTimeout(timer);
      }
      testTimers.clear();
      for (const timer of selectionTimers.values()) {
        clearTimeout(timer);
      }
      selectionTimers.clear();
      selectionRuns.clear();
    };
  }, []);

  useEffect(() => {
    setOpenGroup(null);
    clearAllPendingSelections();
    clearAllPendingTests();
    setFailedTags((prev) => (prev.size === 0 ? prev : new Set()));
    prevSnapshotRef.current = null;
    lastProcessedGroupsRef.current = null;
  }, [api, clearAllPendingSelections, clearAllPendingTests]);

  // Clear stale openGroup if the stream disconnects, the group disappears,
  // or becomes empty so it never spontaneously re-opens later.
  useEffect(() => {
    if (openGroup === null) {
      return;
    }
    if (groups.phase !== "active") {
      setOpenGroup(null);
      return;
    }
    const current = groupsByTag.get(openGroup);
    if (current === undefined || current.items.length === 0) {
      setOpenGroup(null);
    }
  }, [groups.phase, groupsByTag, openGroup]);

  useEffect(() => {
    if (groups.phase !== "active") {
      clearAllPendingSelections();
      return;
    }
    setPendingSelection((prev) => prunePendingSelection(prev, groupsByTag));
  }, [groups.phase, groupsByTag, clearAllPendingSelections]);

  useEffect(() => {
    for (const [tag, timer] of selectionTimersRef.current) {
      if (pendingSelection[tag] === undefined) {
        clearTimeout(timer);
        selectionTimersRef.current.delete(tag);
      }
    }
    for (const tag of pendingSelectionRunRef.current.keys()) {
      if (pendingSelection[tag] === undefined) {
        pendingSelectionRunRef.current.delete(tag);
      }
    }
  }, [pendingSelection]);

  useEffect(() => {
    if (groups.phase !== "active") {
      clearAllPendingTests();
      prevSnapshotRef.current = null;
      lastProcessedGroupsRef.current = null;
      return;
    }
    if (!groups.data.loaded || lastProcessedGroupsRef.current === groupItems) {
      return;
    }
    lastProcessedGroupsRef.current = groupItems;

    const nextSnapshot = buildGroupsSnapshot(groupItems);
    const prevSnapshot = prevSnapshotRef.current;
    prevSnapshotRef.current = nextSnapshot;

    const { nextPending, completed, confirmedFailed } = reconcilePendingUrlTests(
      pendingTestsRef.current,
      prevSnapshot,
      nextSnapshot,
    );
    for (const completedTag of completed) {
      clearTestTimer(completedTag);
    }
    pendingTestsRef.current = nextPending;
    syncTestingTags();

    setFailedTags((prev) => {
      const pruned = pruneFailedTags(prev, nextSnapshot);
      if (confirmedFailed.length === 0) {
        return pruned;
      }
      const next = new Set(pruned);
      let added = false;
      for (const failedTag of confirmedFailed) {
        if (!next.has(failedTag)) {
          next.add(failedTag);
          added = true;
        }
      }
      return added ? next : pruned;
    });
  }, [
    groups.phase,
    groups.data.loaded,
    groupItems,
    clearAllPendingTests,
    clearTestTimer,
    syncTestingTags,
  ]);

  const runURLTest = useCallback(
    (tag: string) => {
      if (groupsPhaseRef.current !== "active" || pendingTestsRef.current.has(tag)) {
        return;
      }

      const snapshot = buildGroupsSnapshot(groupItemsRef.current);
      const runId = ++nextRunIdRef.current;
      const entry = createPendingUrlTest(tag, snapshot, runId);

      setFailedTags((prev) => {
        if (prev.size === 0) {
          return prev;
        }
        let changed = false;
        const next = new Set(prev);
        if (next.delete(tag)) {
          changed = true;
        }
        if (entry.isGroup) {
          for (const watchedTag of entry.watchedTags) {
            if (next.delete(watchedTag)) {
              changed = true;
            }
          }
        }
        return changed ? next : prev;
      });

      const nextPending = new Map(pendingTestsRef.current);
      nextPending.set(tag, entry);
      pendingTestsRef.current = nextPending;
      syncTestingTags();

      clearTestTimer(tag);
      const timer = setTimeout(() => {
        if (!mountedRef.current || pendingTestsRef.current.get(tag)?.runId !== runId) {
          return;
        }
        testTimersRef.current.delete(tag);
        const updated = new Map(pendingTestsRef.current);
        updated.delete(tag);
        pendingTestsRef.current = updated;
        syncTestingTags();
      }, entry.timeoutMs);
      testTimersRef.current.set(tag, timer);

      api.urlTest(tag).then(
        () => {
          if (!mountedRef.current || pendingTestsRef.current.get(tag)?.runId !== runId) {
            return;
          }
          const {
            nextPending: settledPending,
            completed,
            confirmedFailed,
          } = settlePendingUrlTestRpc(pendingTestsRef.current, tag);
          pendingTestsRef.current = settledPending;
          if (completed) {
            clearTestTimer(tag);
            syncTestingTags();
            if (confirmedFailed) {
              setFailedTags((prev) => {
                const next = new Set(prev);
                next.add(tag);
                const latestSnapshot = prevSnapshotRef.current;
                const reconciled =
                  latestSnapshot !== null ? pruneFailedTags(next, latestSnapshot) : next;
                return setsEqual(prev, reconciled) ? prev : reconciled;
              });
            }
          }
        },
        (error: unknown) => {
          if (!mountedRef.current || pendingTestsRef.current.get(tag)?.runId !== runId) {
            return;
          }
          clearTestTimer(tag);
          const updated = new Map(pendingTestsRef.current);
          updated.delete(tag);
          pendingTestsRef.current = updated;
          syncTestingTags();
          showError(error);
        },
      );
    },
    [api, clearTestTimer, groupItemsRef, groupsPhaseRef, syncTestingTags],
  );

  const handleSelectItem = useCallback(
    (group: Group, item: GroupItem) => {
      if (!group.selectable) {
        return;
      }
      const current = pendingSelection[group.tag]?.target ?? group.selected;
      setOpenGroup((prev) => (prev === group.tag ? null : prev));
      if (item.tag === current) {
        return;
      }
      const runId = ++nextSelectionRunIdRef.current;
      const baseline = group.selected;
      clearSelectionTimer(group.tag);
      pendingSelectionRunRef.current.set(group.tag, runId);
      setPendingSelection((prev) => ({
        ...prev,
        [group.tag]: { target: item.tag, baseline, runId },
      }));
      api.selectOutbound(group.tag, item.tag).then(
        () => {
          if (!mountedRef.current || pendingSelectionRunRef.current.get(group.tag) !== runId) {
            return;
          }
          const latest = groupItemsRef.current.find((entry) => entry.tag === group.tag);
          if (
            latest === undefined ||
            latest.selected === item.tag ||
            latest.selected !== baseline
          ) {
            clearSelectionTimer(group.tag);
            pendingSelectionRunRef.current.delete(group.tag);
            setPendingSelection((prev) => clearPendingSelectionEntry(prev, group.tag, runId));
            return;
          }
          // Fallback cleanup in case the server accepts the RPC without emitting
          // a subsequent stream change for this group.
          clearSelectionTimer(group.tag);
          const timer = setTimeout(() => {
            if (!mountedRef.current || pendingSelectionRunRef.current.get(group.tag) !== runId) {
              return;
            }
            selectionTimersRef.current.delete(group.tag);
            pendingSelectionRunRef.current.delete(group.tag);
            setPendingSelection((prev) => clearPendingSelectionEntry(prev, group.tag, runId));
          }, PENDING_SELECTION_SETTLE_MS);
          selectionTimersRef.current.set(group.tag, timer);
        },
        (error: unknown) => {
          if (!mountedRef.current || pendingSelectionRunRef.current.get(group.tag) !== runId) {
            return;
          }
          clearSelectionTimer(group.tag);
          pendingSelectionRunRef.current.delete(group.tag);
          setPendingSelection((prev) => clearPendingSelectionEntry(prev, group.tag, runId));
          showError(error);
        },
      );
    },
    [api, clearSelectionTimer, groupItemsRef, pendingSelection],
  );

  return (
    <PageLayout
      title={t("Groups")}
      bodyClassName="gap-(--page-gap)"
    >
      <StreamStates
        snapshot={groups}
        loaded={groups.data.loaded}
        empty={!hasGroups}
        emptyIcon={Folder}
        emptyMessage={t("Empty groups")}
      />

      {hasGroups && (
        <div className="@container/groups w-full">
          <div
            role="list"
            aria-label={t("Groups")}
            className={GROUPS_GRID_CLASS}
          >
            {groupItems.map((group, index) => {
              const selectedTag = pendingSelection[group.tag]?.target ?? group.selected;
              const isSelectionPending = pendingSelection[group.tag] !== undefined;
              const isOpen =
                openGroup === group.tag && groups.phase === "active" && group.items.length > 0;
              const isGroupTesting = testingTags.has(group.tag);

              return (
                <GroupCard
                  key={groupRowKeys[index]}
                  group={group}
                  selectedTag={selectedTag}
                  isSelectionPending={isSelectionPending}
                  isOpen={isOpen}
                  isGroupTesting={isGroupTesting}
                  urlTestDisabled={urlTestDisabled}
                  testingTags={testingTags}
                  failedTags={failedTags}
                  onOpenChange={(open) =>
                    setOpenGroup((prev) =>
                      open
                        ? groups.phase === "active"
                          ? group.tag
                          : null
                        : prev === group.tag
                          ? null
                          : prev,
                    )
                  }
                  onTestAll={() => runURLTest(group.tag)}
                  onTestTag={(tag) => runURLTest(tag)}
                  onSelectItem={(item) => handleSelectItem(group, item)}
                />
              );
            })}
          </div>
        </div>
      )}
    </PageLayout>
  );
}
