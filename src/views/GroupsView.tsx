import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import {
  AlertTriangle,
  ChevronDown,
  CornerDownRight,
  Folder,
  Loader2,
  Search,
  Zap,
} from "lucide-react";

import { proxyDisplayType } from "@/api/format";
import { useStream } from "@/api/stream";
import { useApi } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useI18n } from "@/app/i18n";
import { useLatestRef } from "@/app/useLatest";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageToolbar } from "@/components/layout/PageToolbar";
import { SearchInput } from "@/components/shared/SearchInput";
import { StreamStates } from "@/components/shared/StreamBanner";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Group, GroupItem } from "@/gen/daemon/started_service_pb";
import { useViewport } from "@/hooks/useViewport";
import { cn } from "@/lib/utils";
import {
  delayToneTextClass,
  GroupPickerContent,
  OutboundTypeBadge,
} from "./groups/GroupPicker";
import { filterGroupsByTag } from "./groups/groupPickerModel";
import {
  buildGroupsSnapshot,
  createPendingUrlTest,
  itemDelayDisplay,
  pruneFailedTags,
  reconcilePendingUrlTests,
  settlePendingUrlTestRpc,
  type GroupsSnapshot,
  type PendingUrlTest,
} from "./groups/groupUrlTest";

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
  const { isMobile, isLandscapePhone } = useViewport();
  const groups = useStream(api.groups);

  const [search, setSearch] = useState("");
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

  const query = search.trim().toLowerCase();
  const visibleGroups = useMemo(
    () => filterGroupsByTag(groupItems, query),
    [groupItems, query],
  );

  const hasVisibleGroups = visibleGroups.length > 0;

  const groupsByTag = useMemo(
    () => new Map(groupItems.map((group) => [group.tag, group])),
    [groupItems],
  );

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
    <div
      className={cn(
        "flex w-full flex-col",
        isLandscapePhone ? "gap-2.5" : "gap-3",
      )}
    >
      <PageHeader title={t("Groups")} />

      {hasGroups && (
        <PageToolbar
          start={
            <SearchInput
              value={search}
              onChange={setSearch}
              className="w-full"
            />
          }
        />
      )}

      <StreamStates
        snapshot={groups}
        loaded={groups.data.loaded}
        empty={!hasVisibleGroups}
        emptyIcon={hasGroups && query !== "" ? Search : Folder}
        emptyMessage={t(hasGroups && query !== "" ? "No matching groups" : "Empty groups")}
      />

      {hasVisibleGroups && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-3">
          {visibleGroups.map((group) => {
            const selectedTag = pendingSelection[group.tag]?.target ?? group.selected;
            const isSelectionPending = pendingSelection[group.tag] !== undefined;
            const isOpen = openGroup === group.tag && group.items.length > 0;
            const isGroupTesting = testingTags.has(group.tag);

            if (group.items.length === 0) {
              return (
                <GroupCardShell
                  key={group.tag}
                  group={group}
                  selectedTag={selectedTag}
                  isSelectionPending={isSelectionPending}
                  isOpen={false}
                  testingGroup={isGroupTesting}
                  urlTestDisabled={urlTestDisabled}
                  testingTags={testingTags}
                  failedTags={failedTags}
                />
              );
            }

            return (
              <PopoverGroupCard
                key={group.tag}
                group={group}
                selectedTag={selectedTag}
                isSelectionPending={isSelectionPending}
                isOpen={isOpen}
                testingGroup={isGroupTesting}
                urlTestDisabled={urlTestDisabled}
                testingTags={testingTags}
                failedTags={failedTags}
                groupsByTag={groupsByTag}
                mobile={isMobile}
                onOpenChange={(open) =>
                  setOpenGroup((prev) =>
                    open ? group.tag : prev === group.tag ? null : prev,
                  )
                }
                onTestGroup={() => runURLTest(group.tag)}
                onTestTag={(tag) => runURLTest(tag)}
                onSelectItem={(item) => handleSelectItem(group, item)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

interface PopoverGroupCardProps {
  group: Group;
  selectedTag: string;
  isSelectionPending: boolean;
  isOpen: boolean;
  testingGroup: boolean;
  urlTestDisabled: boolean;
  testingTags: ReadonlySet<string>;
  failedTags: ReadonlySet<string>;
  groupsByTag: ReadonlyMap<string, Group>;
  mobile: boolean;
  onOpenChange: (open: boolean) => void;
  onTestGroup: () => void;
  onTestTag: (tag: string) => void;
  onSelectItem: (item: GroupItem) => void;
}

function PopoverGroupCard({
  group,
  selectedTag,
  isSelectionPending,
  isOpen,
  testingGroup,
  urlTestDisabled,
  testingTags,
  failedTags,
  groupsByTag,
  mobile,
  onOpenChange,
  onTestGroup,
  onTestTag,
  onSelectItem,
}: PopoverGroupCardProps) {
  const { t } = useI18n();
  const cardRef = useRef<HTMLDivElement>(null);
  const escapeHandlerRef = useRef<(() => boolean) | null>(null);

  const isOwnDelayControl = useCallback((target: EventTarget | null): boolean => {
    return (
      target instanceof Element &&
      cardRef.current !== null &&
      cardRef.current.contains(target) &&
      target.closest('[data-slot="group-delay-slot"], [data-slot="group-delay-btn"]') !== null
    );
  }, []);

  const handleOpenChange = useCallback(
    (
      nextOpen: boolean,
      eventDetails: {
        reason: string;
        event?: Event;
        cancel: () => void;
      },
    ) => {
      if (!nextOpen) {
        if (
          !mobile &&
          eventDetails.reason === "outside-press" &&
          isOwnDelayControl(eventDetails.event?.target ?? null)
        ) {
          eventDetails.cancel();
          return;
        }
        if (eventDetails.reason === "escape-key") {
          const evt = eventDetails.event as KeyboardEvent | undefined;
          if (evt && (evt.isComposing || evt.keyCode === 229)) {
            eventDetails.cancel();
            return;
          }
          if (escapeHandlerRef.current?.()) {
            eventDetails.cancel();
            return;
          }
        }
      }
      onOpenChange(nextOpen);
    },
    [isOwnDelayControl, mobile, onOpenChange],
  );

  const pickerContent = (
    <GroupPickerContent
      key={group.tag}
      group={group}
      selected={selectedTag}
      isSelectionPending={isSelectionPending}
      testingGroup={testingGroup}
      urlTestDisabled={urlTestDisabled}
      testingTags={testingTags}
      failedTags={failedTags}
      groupsByTag={groupsByTag}
      escapeHandlerRef={escapeHandlerRef}
      onTestGroup={onTestGroup}
      onTestTag={onTestTag}
      onSelectItem={onSelectItem}
      mobile={mobile}
    />
  );

  if (mobile) {
    return (
      <Drawer open={isOpen} onOpenChange={handleOpenChange}>
        <GroupCardShell
          ref={cardRef}
          group={group}
          selectedTag={selectedTag}
          isSelectionPending={isSelectionPending}
          isOpen={isOpen}
          testingGroup={testingGroup}
          urlTestDisabled={urlTestDisabled}
          testingTags={testingTags}
          failedTags={failedTags}
          onTestSelected={selectedTag !== "" ? () => onTestTag(selectedTag) : undefined}
          triggerMode="drawer"
        />
        <DrawerContent className="flex flex-col gap-0 overflow-hidden p-0">
          <DrawerHeader className="sr-only">
            <DrawerTitle>{group.tag}</DrawerTitle>
            <DrawerDescription>{group.tag}</DrawerDescription>
          </DrawerHeader>
          {pickerContent}
          <DrawerFooter>
            <DrawerClose render={<Button type="button" variant="outline" />}>
              {t("Close")}
            </DrawerClose>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Popover open={isOpen} modal={false} onOpenChange={handleOpenChange}>
      <GroupCardShell
        ref={cardRef}
        group={group}
        selectedTag={selectedTag}
        isSelectionPending={isSelectionPending}
        isOpen={isOpen}
        testingGroup={testingGroup}
        urlTestDisabled={urlTestDisabled}
        testingTags={testingTags}
        failedTags={failedTags}
        onTestSelected={selectedTag !== "" ? () => onTestTag(selectedTag) : undefined}
        triggerMode="popover"
      />
      <PopoverContent
        anchor={cardRef}
        align="start"
        sideOffset={6}
        collisionPadding={12}
        initialFocus={false}
        className="@container flex max-h-[min(var(--available-height),480px)] w-(--anchor-width) max-w-[calc(100vw-24px)] flex-col gap-0 overflow-hidden rounded-3xl p-0"
      >
        {pickerContent}
      </PopoverContent>
    </Popover>
  );
}

interface GroupCardShellProps {
  ref?: Ref<HTMLDivElement>;
  group: Group;
  selectedTag: string;
  isSelectionPending: boolean;
  isOpen: boolean;
  testingGroup: boolean;
  urlTestDisabled: boolean;
  testingTags: ReadonlySet<string>;
  failedTags: ReadonlySet<string>;
  onTestSelected?: () => void;
  triggerMode?: "popover" | "drawer" | "static";
}

function GroupCardShell({
  ref,
  group,
  selectedTag,
  isSelectionPending,
  isOpen,
  testingGroup,
  urlTestDisabled,
  testingTags,
  failedTags,
  onTestSelected,
  triggerMode = "static",
  ...rest
}: GroupCardShellProps) {
  const { t } = useI18n();
  const interactive = group.items.length > 0 && triggerMode !== "static";

  const selectedItem = useMemo(
    () => group.items.find((item) => item.tag === selectedTag),
    [group.items, selectedTag],
  );
  const groupDisplayType = proxyDisplayType(group.type);
  const selectedDisplayType =
    selectedItem !== undefined ? proxyDisplayType(selectedItem.type) : "";
  const delayInfo = selectedItem !== undefined ? itemDelayDisplay(selectedItem) : null;
  const selectedTesting = selectedTag !== "" && testingTags.has(selectedTag);
  const selectedFailed =
    selectedTag !== "" && !selectedTesting && delayInfo === null && failedTags.has(selectedTag);
  const selectedTestDisabled =
    selectedTesting || urlTestDisabled || selectedItem === undefined;

  const cardTriggerTitle =
    selectedTag !== "" ? `${group.tag} · ${selectedTag}` : group.tag;
  const cardTriggerAriaLabel = `${group.tag}${groupDisplayType !== "" ? `, ${groupDisplayType}` : ""}${selectedTag !== "" ? `, ${selectedTag}` : ""}`;
  const selectedTestTitle = selectedFailed ? t("Test failed") : t("Latency test");
  const selectedTestAriaLabel =
    delayInfo !== null
      ? `${t("Latency test")}: ${selectedTag} (${delayInfo.label})`
      : selectedFailed
        ? `${t("Latency test")}: ${selectedTag} (${t("Test failed")})`
        : `${t("Latency test")}: ${selectedTag}`;

  const topRowContent = (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className="min-w-0 truncate text-base leading-[22px] font-semibold tracking-[-0.01em] text-foreground"
          dir="auto"
          title={!interactive ? group.tag : undefined}
        >
          {group.tag}
        </span>
        {groupDisplayType !== "" && (
          <OutboundTypeBadge responsive className="ms-auto">
            {groupDisplayType}
          </OutboundTypeBadge>
        )}
      </span>
      <span className="flex w-14 shrink-0 items-center justify-center" aria-hidden="true">
        {interactive && (
          <ChevronDown
            className={cn(
              "size-3.5 text-muted-foreground/70 transition-transform duration-150",
              isOpen && "rotate-180 text-foreground",
            )}
          />
        )}
      </span>
    </>
  );

  return (
    <div
      ref={ref}
      {...rest}
      className={cn(
        "@container relative flex flex-col rounded-3xl border bg-card text-card-foreground transition-colors",
        isOpen
          ? "border-primary/40 bg-accent/30 ring-1 ring-primary/20"
          : interactive
            ? "border-border hover:border-foreground/20 hover:bg-accent/25 has-[[data-slot=group-delay-slot]:hover]:border-border has-[[data-slot=group-delay-slot]:hover]:bg-card"
            : "border-border opacity-75",
      )}
    >
      <div className="flex flex-1 flex-col justify-between gap-2 pt-3.5 pb-2.5 ps-4 pe-2.5">
        {/* Top row: group tag + type badge + top-right chevron */}
        {interactive && triggerMode === "popover" ? (
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={cardTriggerAriaLabel}
                title={cardTriggerTitle}
                className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 text-start outline-none after:absolute after:inset-0 after:rounded-3xl after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring/50"
              />
            }
          >
            {topRowContent}
          </PopoverTrigger>
        ) : interactive && triggerMode === "drawer" ? (
          <DrawerTrigger
            render={
              <button
                type="button"
                aria-label={cardTriggerAriaLabel}
                title={cardTriggerTitle}
                className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 text-start outline-none after:absolute after:inset-0 after:rounded-3xl after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring/50"
              />
            }
          >
            {topRowContent}
          </DrawerTrigger>
        ) : (
          <div className="flex w-full min-w-0 items-center gap-2.5">{topRowContent}</div>
        )}

        {/* Bottom row: arrow indicator + selected outbound name + type badge + selected outbound latency test button */}
        <div className="flex min-h-7 min-w-0 items-center gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                className="flex size-3.5 shrink-0 items-center justify-center"
                aria-hidden="true"
              >
                {isSelectionPending ? (
                  <Loader2 className="size-3 animate-spin text-primary" />
                ) : (
                  <CornerDownRight
                    className={cn(
                      "size-[13px] -translate-y-px rtl:-scale-x-100",
                      selectedTag ? "text-muted-foreground/70" : "text-muted-foreground/45",
                    )}
                  />
                )}
              </span>
              <span
                className={cn(
                  "min-w-0 truncate text-xs leading-tight font-normal",
                  selectedTag ? "text-foreground" : "text-muted-foreground",
                )}
                dir="auto"
                title={!interactive && selectedTag ? selectedTag : undefined}
              >
                {selectedTag || "—"}
              </span>
            </span>
            {selectedDisplayType !== "" && (
              <OutboundTypeBadge responsive className="ms-auto">
                {selectedDisplayType}
              </OutboundTypeBadge>
            )}
          </div>

          {selectedItem !== undefined && onTestSelected !== undefined ? (
            <div data-slot="group-delay-slot" className="relative z-10 shrink-0">
              <button
                type="button"
                data-slot="group-delay-btn"
                disabled={selectedTestDisabled}
                aria-busy={selectedTesting || undefined}
                title={selectedTestTitle}
                aria-label={selectedTestAriaLabel}
                onClick={onTestSelected}
                className={cn(
                  "group/delay inline-flex h-7 w-14 shrink-0 cursor-pointer items-center justify-center rounded-full px-1.5 text-xs font-normal transition-colors outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50 dark:hover:bg-foreground/12 [&>*]:pointer-events-none",
                  !selectedTesting && delayInfo !== null
                    ? delayToneTextClass(delayInfo.tone)
                    : "text-muted-foreground",
                )}
              >
                {selectedTesting ? (
                  <Loader2
                    className="size-3.5 animate-spin text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : delayInfo !== null ? (
                  <span
                    className={cn("tabular-mono", testingGroup && "animate-pulse opacity-60")}
                    dir="ltr"
                  >
                    {delayInfo.label}
                  </span>
                ) : selectedFailed ? (
                  <AlertTriangle
                    className={cn(
                      "size-3.5 text-status-bad",
                      testingGroup && "animate-pulse opacity-60",
                    )}
                    aria-hidden="true"
                  />
                ) : testingGroup ? (
                  <span
                    className="tabular-mono animate-pulse text-xs text-muted-foreground/70"
                    aria-hidden="true"
                  >
                    ···
                  </span>
                ) : (
                  <Zap
                    className="size-3.5 text-muted-foreground/65 transition-colors group-hover/delay:text-foreground"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>
          ) : (
            <span className="w-14 shrink-0" aria-hidden="true" />
          )}
        </div>
      </div>
    </div>
  );
}
