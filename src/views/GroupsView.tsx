import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { urlTestDelayTone } from "../api/format";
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
  FALLBACK_CARD_CHROME,
  FALLBACK_GROUP_GAP,
  FALLBACK_ITEM_GAP,
  FALLBACK_ITEM_MIN_WIDTH,
  computeGroupLayoutFit,
  type LayoutFit,
} from "./groupLayout";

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

export function GroupsView() {
  const api = useApi();
  const { t } = useI18n();
  const groups = useStream(api.groups);
  const [groupColumns, setGroupColumns] = useState<GroupColumns>(loadGroupColumns);
  const [itemColumns, setItemColumns] = useState<GroupColumns>(loadGroupItemColumns);
  const [search, setSearch] = useState("");
  const [testingTags, setTestingTags] = useState<ReadonlySet<string>>(() => new Set());
  const [pendingSelection, setPendingSelection] = useState<Readonly<Record<string, string>>>({});
  const layoutRef = useRef<HTMLDivElement>(null);
  const [layoutFit, setLayoutFit] = useState<LayoutFit | null>(null);

  const groupItems = groups.data.groups;
  const groupItemsRef = useLatestRef(groupItems);
  const groupCount = groupItems.length;
  const hasGroups = groupCount > 0;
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
    setTestingTags((prev) => {
      if (prev.has(tag)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(tag);
      return next;
    });
    api
      .urlTest(tag)
      .catch(showError)
      .finally(() => {
        setTestingTags((prev) => {
          if (!prev.has(tag)) {
            return prev;
          }
          const next = new Set(prev);
          next.delete(tag);
          return next;
        });
      });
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
                    selected={pendingSelection[group.tag] ?? group.selected}
                    onToggleExpand={() => toggleExpand(group)}
                    onRunURLTest={() => runURLTest(group.tag)}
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
  selected: string;
  onToggleExpand: () => void;
  onRunURLTest: () => void;
  onSelectItem: (item: GroupItem) => void;
}) {
  const { t } = useI18n();
  const group = props.group;
  const hasItems = group.items.length > 0;
  const showItems = group.isExpand && hasItems;

  return (
    <div
      className={cx(
        styles.groupCard,
        showItems && styles.expanded,
        hasItems && styles.expandable,
      )}
    >
      <div className={cx("card", styles.groupCardBox)}>
        <div className={cx(styles.groupHeader, !showItems && styles.groupHeaderOnly)}>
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
            disabled={props.testing}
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
        {showItems && (
          <div className={styles.groupItems}>
            {group.items.map((item) => (
              <GroupItemCard
                key={item.tag}
                item={item}
                selectable={group.selectable}
                selected={item.tag === props.selected}
                onSelect={() => props.onSelectItem(item)}
              />
            ))}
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
  onSelect: () => void;
}) {
  const api = useApi();
  const { t } = useI18n();
  const item = props.item;
  const menu = useContextMenu(
    <MenuItem icon="speed" onSelect={() => api.urlTest(item.tag).catch(showError)}>
      {t("URL test")}
    </MenuItem>,
  );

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
        {item.urlTestDelay > 0 && (
          <span className={cx(styles.delayText, styles[urlTestDelayTone(item.urlTestDelay)])}>
            {item.urlTestDelay}ms
          </span>
        )}
      </div>
      {menu.element}
    </>
  );
}
