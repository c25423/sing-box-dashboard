import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type TransitionEvent,
} from "react";

import { useStream } from "../api/stream";
import { useApi } from "../app/context";
import { showError } from "../app/errorStore";
import {
  GROUP_COLUMN_OPTIONS,
  loadGroupColumns,
  loadGroupItemColumns,
  saveGroupColumns,
  saveGroupItemColumns,
  type GroupColumns,
} from "../app/groupPreferences";
import { useI18n } from "../app/i18n";
import { useLatestRef } from "../app/useLatest";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/PageHeader";
import { StreamStates } from "../components/StreamBanner";
import {
  IconButton,
  MenuItem,
  OthersMenu,
  SearchInput,
  Spinner,
  SubMenu,
  useContextMenu,
} from "../components/ui";
import type { Group, GroupItem } from "../gen/daemon/started_service_pb";
import { cx } from "../lib/cx";
import { watchStoredValues } from "../lib/storage";
import styles from "./GroupsView.module.css";
import {
  COLLAPSE_FALLBACK_MS,
  EXPAND_FALLBACK_MS,
  FALLBACK_CARD_CHROME,
  FALLBACK_GROUP_GAP,
  FALLBACK_ITEM_GAP,
  FALLBACK_ITEM_MIN_WIDTH,
  computeGroupLayoutFit,
  initialExpandPhase,
  nextExpandPhase,
  settleExpandPhase,
  type ExpandPhase,
  type LayoutFit,
} from "./groupLayout";
import {
  buildGroupsSnapshot,
  createPendingUrlTest,
  itemDelayDisplay,
  pruneFailedTags,
  reconcilePendingUrlTests,
  settlePendingUrlTestRpc,
  type GroupsSnapshot,
  type PendingUrlTest,
} from "./groupUrlTest";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function useExpandTransition(open: boolean, hasContent: boolean) {
  const [phase, setPhase] = useState<ExpandPhase>(() => initialExpandPhase(open, hasContent));

  useLayoutEffect(() => {
    setPhase((prev) => nextExpandPhase(prev, open, hasContent, prefersReducedMotion()));
  }, [open, hasContent]);

  useLayoutEffect(() => {
    if (phase !== "entering") {
      return;
    }
    let frame1 = 0;
    let frame2 = 0;
    // Double-rAF guarantees frame 0 paints at 0fr before flipping to 1fr to trigger the transition.
    frame1 = window.requestAnimationFrame(() => {
      frame2 = window.requestAnimationFrame(() => {
        setPhase((prev) => (prev === "entering" ? "expanding" : prev));
      });
    });
    return () => {
      window.cancelAnimationFrame(frame1);
      window.cancelAnimationFrame(frame2);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== "expanding" && phase !== "collapsing") {
      return;
    }
    const timeoutMs = phase === "expanding" ? EXPAND_FALLBACK_MS : COLLAPSE_FALLBACK_MS;
    const timer = window.setTimeout(() => {
      setPhase(settleExpandPhase);
    }, timeoutMs);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const onTransitionEnd = useCallback((event: TransitionEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && event.propertyName === "grid-template-rows") {
      setPhase(settleExpandPhase);
    }
  }, []);

  return {
    rendered: phase !== "collapsed",
    open: phase === "expanding" || phase === "expanded",
    animating: phase === "entering" || phase === "expanding" || phase === "collapsing",
    onTransitionEnd,
  };
}

function prunePendingMap<T>(
  prev: Readonly<Record<string, T>>,
  groupsByTag: Map<string, Group>,
  getServerValue: (group: Group) => T,
): Readonly<Record<string, T>> {
  let changed = false;
  const next: Record<string, T> = {};
  for (const [tag, value] of Object.entries(prev)) {
    const group = groupsByTag.get(tag);
    if (group === undefined || getServerValue(group) === value) {
      changed = true;
    } else {
      next[tag] = value;
    }
  }
  return changed ? next : prev;
}

function clearPendingEntry<T>(
  prev: Readonly<Record<string, T>>,
  tag: string,
  expected: T,
): Readonly<Record<string, T>> {
  if (prev[tag] !== expected) {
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
  const [groupColumns, setGroupColumns] = useState<GroupColumns>(loadGroupColumns);
  const [itemColumns, setItemColumns] = useState<GroupColumns>(loadGroupItemColumns);
  const [search, setSearch] = useState("");
  const [testingTags, setTestingTags] = useState<ReadonlySet<string>>(() => new Set());
  const [failedTags, setFailedTags] = useState<ReadonlySet<string>>(() => new Set());
  const [pendingSelection, setPendingSelection] = useState<Readonly<Record<string, string>>>({});
  const layoutRef = useRef<HTMLDivElement>(null);
  const [layoutFit, setLayoutFit] = useState<LayoutFit | null>(null);

  const pendingTestsRef = useRef<Map<string, PendingUrlTest>>(new Map());
  const testTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const nextRunIdRef = useRef(0);
  const prevSnapshotRef = useRef<GroupsSnapshot | null>(null);
  const lastProcessedGroupsRef = useRef<Group[] | null>(null);
  const mountedRef = useRef(true);

  const groupItems = groups.data.groups;
  const groupItemsRef = useLatestRef(groupItems);
  const groupCount = groupItems.length;
  const hasGroups = groupCount > 0;
  const urlTestDisabled = groups.phase !== "active";
  const maxSteadyGroupColumns = Math.min(groupColumns, groupCount);

  const query = search.trim().toLowerCase();
  const visibleGroups = useMemo(
    () =>
      query === ""
        ? groupItems
        : groupItems.filter((group) => group.tag.toLowerCase().includes(query)),
    [groupItems, query],
  );
  const visibleCount = visibleGroups.length;
  const hasVisibleGroups = visibleCount > 0;
  const hasExpandedGroups = visibleGroups.some((group) => group.items.length > 0 && group.isExpand);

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
    const timers = testTimersRef.current;
    return () => {
      mountedRef.current = false;
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    clearAllPendingTests();
    setFailedTags((prev) => (prev.size === 0 ? prev : new Set()));
    prevSnapshotRef.current = null;
    lastProcessedGroupsRef.current = null;
  }, [api, clearAllPendingTests]);

  useEffect(
    () =>
      watchStoredValues(() => {
        setGroupColumns(loadGroupColumns());
        setItemColumns(loadGroupItemColumns());
      }),
    [],
  );

  useEffect(() => {
    const byTag = new Map(groupItems.map((group) => [group.tag, group]));
    setPendingSelection((prev) => prunePendingMap(prev, byTag, (group) => group.selected));
  }, [groupItems]);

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

  useLayoutEffect(() => {
    if (maxSteadyGroupColumns === 0) {
      setLayoutFit(null);
      return;
    }
    const element = layoutRef.current;
    if (!element) {
      return;
    }
    const update = () => {
      const layoutComputed = getComputedStyle(element);
      const groupGap =
        Number.parseFloat(layoutComputed.getPropertyValue("--group-gap")) || FALLBACK_GROUP_GAP;
      const itemGap =
        Number.parseFloat(layoutComputed.getPropertyValue("--item-gap")) || FALLBACK_ITEM_GAP;
      const itemMinWidth =
        Number.parseFloat(layoutComputed.getPropertyValue("--item-min-width")) ||
        FALLBACK_ITEM_MIN_WIDTH;
      const firstCard = element.querySelector<HTMLElement>(".card");
      let cardChrome = FALLBACK_CARD_CHROME;
      if (firstCard) {
        const cardComputed = getComputedStyle(firstCard);
        cardChrome =
          (Number.parseFloat(cardComputed.paddingLeft) || 0) +
          (Number.parseFloat(cardComputed.paddingRight) || 0) +
          (Number.parseFloat(cardComputed.borderLeftWidth) || 0) +
          (Number.parseFloat(cardComputed.borderRightWidth) || 0);
      }
      const nextFit = computeGroupLayoutFit({
        layoutWidth: element.clientWidth,
        maxSteadyGroupColumns,
        groupGap,
        itemGap,
        itemMinWidth,
        cardChrome,
      });
      setLayoutFit((prev) =>
        prev !== null && prev.groups === nextFit.groups && prev.items === nextFit.items
          ? prev
          : nextFit,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [maxSteadyGroupColumns]);

  const effectiveColumns =
    groupColumns <= 1 || visibleCount <= 1 || layoutFit === null
      ? 1
      : Math.min(groupColumns, visibleCount, layoutFit.groups);

  const columns = useMemo(() => {
    const buckets: Group[][] = Array.from({ length: effectiveColumns }, () => []);
    for (let index = 0; index < visibleGroups.length; index += 1) {
      buckets[index % effectiveColumns].push(visibleGroups[index]);
    }
    return buckets;
  }, [visibleGroups, effectiveColumns]);

  const toggleExpand = (group: Group) => {
    if (group.items.length === 0) {
      return;
    }
    api.setGroupExpand(group.tag, !group.isExpand).catch(showError);
  };

  const collapseAllGroups = () => {
    const expandedGroups = visibleGroups.filter(
      (group) => group.items.length > 0 && group.isExpand,
    );
    if (expandedGroups.length === 0) {
      return;
    }
    void Promise.allSettled(
      expandedGroups.map((group) => api.setGroupExpand(group.tag, false)),
    ).then((results) => {
      const firstFailure = results.find(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      if (firstFailure !== undefined) {
        showError(firstFailure.reason);
      }
    });
  };

  const runURLTest = (tag: string) => {
    if (groups.phase !== "active" || pendingTestsRef.current.has(tag)) {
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
  };

  const selectItem = (group: Group, item: GroupItem) => {
    const current = pendingSelection[group.tag] ?? group.selected;
    if (!group.selectable || item.tag === current) {
      return;
    }
    setPendingSelection((prev) => ({ ...prev, [group.tag]: item.tag }));
    api.selectOutbound(group.tag, item.tag).then(
      () => {
        const latest = groupItemsRef.current.find((entry) => entry.tag === group.tag);
        if (latest === undefined || latest.selected === item.tag) {
          setPendingSelection((prev) => clearPendingEntry(prev, group.tag, item.tag));
        }
      },
      (error: unknown) => {
        setPendingSelection((prev) => clearPendingEntry(prev, group.tag, item.tag));
        showError(error);
      },
    );
  };

  const listStyle = {
    "--group-item-columns": itemColumns,
  } as CSSProperties;

  return (
    <div className="page">
      <PageHeader
        title={t("Groups")}
        actions={
          <>
            {hasExpandedGroups && (
              <IconButton
                title={t("Collapse All")}
                aria-label={t("Collapse All")}
                onClick={collapseAllGroups}
              >
                <Icon name="unfold_less" />
              </IconButton>
            )}
            <OthersMenu>
              <SubMenu label={t("Groups per row")} icon="view_column" compact>
                {GROUP_COLUMN_OPTIONS.map((option) => {
                  const maxFit = layoutFit?.groups ?? null;
                  const clamped = maxFit !== null && option > maxFit;
                  return (
                    <MenuItem
                      key={option}
                      checked={groupColumns === option}
                      title={clamped ? t("Max {count}", { count: maxFit }) : undefined}
                      onSelect={() => {
                        setGroupColumns(option);
                        saveGroupColumns(option);
                      }}
                    >
                      <span>{option}</span>
                      {clamped && option === groupColumns && (
                        <span className={styles.clampedHint}>
                          {t("Max {count}", { count: maxFit })}
                        </span>
                      )}
                    </MenuItem>
                  );
                })}
              </SubMenu>
              <SubMenu label={t("Outbounds per row")} icon="grid_view" compact>
                {GROUP_COLUMN_OPTIONS.map((option) => {
                  const maxFit = layoutFit?.items ?? null;
                  const clamped = maxFit !== null && option > maxFit;
                  return (
                    <MenuItem
                      key={option}
                      checked={itemColumns === option}
                      title={clamped ? t("Max {count}", { count: maxFit }) : undefined}
                      onSelect={() => {
                        setItemColumns(option);
                        saveGroupItemColumns(option);
                      }}
                    >
                      <span>{option}</span>
                      {clamped && option === itemColumns && (
                        <span className={styles.clampedHint}>
                          {t("Max {count}", { count: maxFit })}
                        </span>
                      )}
                    </MenuItem>
                  );
                })}
              </SubMenu>
            </OthersMenu>
          </>
        }
      />
      <div className="field">
        <SearchInput value={search} onChange={setSearch} />
      </div>
      <div className={styles.groupLayout} ref={layoutRef}>
        <StreamStates
          snapshot={groups}
          loaded={groups.data.loaded}
          empty={!hasVisibleGroups}
          emptyIcon="folder"
          emptyMessage={t(hasGroups && query !== "" ? "No matching groups" : "Empty groups")}
        />
        {hasVisibleGroups && (
          <div className={styles.groupList} style={listStyle}>
            {columns.map((column, columnIndex) => (
              <div key={columnIndex} className={styles.groupColumn}>
                {column.map((group) => (
                  <GroupCard
                    key={group.tag}
                    group={group}
                    testing={testingTags.has(group.tag)}
                    urlTestDisabled={urlTestDisabled}
                    testingTags={testingTags}
                    failedTags={failedTags}
                    selected={pendingSelection[group.tag] ?? group.selected}
                    onToggleExpand={() => toggleExpand(group)}
                    onRunURLTest={() => runURLTest(group.tag)}
                    onRunItemURLTest={runURLTest}
                    onSelectItem={(item) => selectItem(group, item)}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function GroupCard(props: {
  group: Group;
  testing: boolean;
  urlTestDisabled: boolean;
  testingTags: ReadonlySet<string>;
  failedTags: ReadonlySet<string>;
  selected: string;
  onToggleExpand: () => void;
  onRunURLTest: () => void;
  onRunItemURLTest: (tag: string) => void;
  onSelectItem: (item: GroupItem) => void;
}) {
  const { t } = useI18n();
  const group = props.group;
  const hasItems = group.items.length > 0;
  const showItems = group.isExpand && hasItems;
  const body = useExpandTransition(group.isExpand, hasItems);

  return (
    <div
      className={cx(
        styles.groupCard,
        body.rendered && styles.expanded,
        hasItems && styles.expandable,
      )}
    >
      <div className={cx("card", styles.groupCardBox)}>
        <div className={cx(styles.groupHeader, !body.rendered && styles.groupHeaderOnly)}>
          <div className={styles.groupTitle}>
            {hasItems ? (
              <button
                type="button"
                className={styles.groupToggle}
                aria-expanded={showItems}
                title={props.selected !== "" ? `${group.tag} · ${props.selected}` : group.tag}
                onClick={props.onToggleExpand}
              >
                <span className={styles.groupTag} dir="auto">
                  {group.tag}
                </span>
                {props.selected !== "" && (
                  <span className={styles.groupSelected} dir="auto">
                    {props.selected}
                  </span>
                )}
              </button>
            ) : (
              <>
                <span className={styles.groupTag} dir="auto" title={group.tag}>
                  {group.tag}
                </span>
                {props.selected !== "" && (
                  <span className={styles.groupSelected} dir="auto" title={props.selected}>
                    {props.selected}
                  </span>
                )}
              </>
            )}
          </div>
          <button
            type="button"
            className={cx(styles.delayButton, props.testing ? styles.testing : styles.idle)}
            disabled={props.testing || props.urlTestDisabled}
            aria-busy={props.testing || undefined}
            title={t("URL test")}
            aria-label={`${t("URL test")}: ${group.tag}`}
            onClick={(event) => {
              event.stopPropagation();
              props.onRunURLTest();
            }}
          >
            {props.testing ? (
              <Spinner className={styles.delaySpinner} />
            ) : (
              <Icon name="speed" size={13} />
            )}
          </button>
        </div>
        {body.rendered && (
          <div
            className={cx(
              styles.groupBody,
              body.open && styles.groupBodyOpen,
              body.animating && styles.groupBodyAnimating,
            )}
            inert={!showItems}
            onTransitionEnd={body.onTransitionEnd}
          >
            <div className={styles.groupBodyInner}>
              <div className={styles.groupItems}>
                {group.items.map((item) => (
                  <GroupItemCard
                    key={item.tag}
                    item={item}
                    selectable={group.selectable}
                    selected={item.tag === props.selected}
                    testing={props.testingTags.has(item.tag)}
                    urlTestDisabled={props.urlTestDisabled}
                    failed={props.failedTags.has(item.tag)}
                    onSelect={() => props.onSelectItem(item)}
                    onRunURLTest={() => props.onRunItemURLTest(item.tag)}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function GroupItemCard(props: {
  item: GroupItem;
  selectable: boolean;
  selected: boolean;
  testing: boolean;
  urlTestDisabled: boolean;
  failed: boolean;
  onSelect: () => void;
  onRunURLTest: () => void;
}) {
  const { t } = useI18n();
  const item = props.item;
  const delayInfo = itemDelayDisplay(item);
  const showFailed = !props.testing && delayInfo === null && props.failed;
  const testLabel = t("URL test");
  const delayButtonTitle = showFailed ? `${t("Unavailable")} · ${testLabel}` : testLabel;
  const delayButtonAriaLabel =
    delayInfo !== null
      ? `${testLabel}: ${item.tag} (${delayInfo.label})`
      : showFailed
        ? `${testLabel}: ${item.tag} (${t("Unavailable")})`
        : `${testLabel}: ${item.tag}`;
  const isDisabled = props.testing || props.urlTestDisabled;
  const menu = useContextMenu(
    <MenuItem icon="speed" disabled={isDisabled} onSelect={props.onRunURLTest}>
      {testLabel}
    </MenuItem>,
  );

  const delayToneClass = props.testing
    ? styles.testing
    : delayInfo !== null
      ? styles[delayInfo.tone]
      : showFailed
        ? styles.failed
        : styles.idle;

  return (
    <>
      <div
        className={cx(
          styles.groupItem,
          props.selectable && styles.selectable,
          props.selected && styles.selected,
        )}
        {...menu.triggerProps}
      >
        <div className={styles.itemMain}>
          {props.selectable ? (
            <button
              type="button"
              className={styles.itemSelect}
              title={item.tag}
              aria-pressed={props.selected}
              onClick={props.onSelect}
            >
              <span className={styles.itemTag} dir="auto">
                {item.tag}
              </span>
            </button>
          ) : (
            <span className={styles.itemTag} dir="auto" title={item.tag}>
              {item.tag}
            </span>
          )}
        </div>
        <button
          type="button"
          className={cx(styles.delayButton, delayToneClass)}
          disabled={isDisabled}
          aria-busy={props.testing || undefined}
          title={delayButtonTitle}
          aria-label={delayButtonAriaLabel}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            props.onRunURLTest();
          }}
        >
          {props.testing ? (
            <Spinner className={styles.delaySpinner} />
          ) : delayInfo !== null ? (
            delayInfo.label
          ) : showFailed ? (
            <Icon name="warning_amber" size={13} />
          ) : (
            <Icon name="speed" size={13} />
          )}
        </button>
      </div>
      {menu.element}
    </>
  );
}
