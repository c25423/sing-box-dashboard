import { loadStoredJson, removeStoredValue, saveStoredJson } from "../lib/storage";
import type { MessageKey } from "./translations";

export type DashboardCardId =
  | "uploadTraffic"
  | "downloadTraffic"
  | "status"
  | "connections"
  | "clashMode";

export type DashboardCardIcon = "upload" | "download" | "activity" | "cable" | "route";

export type DashboardCardPairGroup = "traffic" | "statistics";

export const DASHBOARD_CARDS: Record<
  DashboardCardId,
  {
    title: MessageKey;
    icon: DashboardCardIcon;
    pairGroup?: DashboardCardPairGroup;
  }
> = {
  uploadTraffic: { title: "Upload", icon: "upload", pairGroup: "traffic" },
  downloadTraffic: { title: "Download", icon: "download", pairGroup: "traffic" },
  status: { title: "Status", icon: "activity", pairGroup: "statistics" },
  connections: { title: "Connections", icon: "cable", pairGroup: "statistics" },
  clashMode: { title: "Clash Mode", icon: "route" },
};

const DEFAULT_CARD_ORDER: DashboardCardId[] = [
  "uploadTraffic",
  "downloadTraffic",
  "status",
  "connections",
  "clashMode",
];

export interface DashboardCardsConfig {
  enabled: string[];
  order: string[];
}

const STORAGE_KEY = "dashboard-cards";

export function isDashboardCardId(value: string): value is DashboardCardId {
  return value in DASHBOARD_CARDS;
}

export function dashboardCardIds(): DashboardCardId[] {
  return [...DEFAULT_CARD_ORDER];
}

function uniqueKnownCards(values: unknown, known: Set<string>): string[] {
  if (!Array.isArray(values)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const card of values) {
    if (typeof card === "string" && known.has(card) && !seen.has(card)) {
      seen.add(card);
      result.push(card);
    }
  }
  return result;
}

export function loadDashboardCardsConfig(): DashboardCardsConfig {
  const defaults = dashboardCardIds();
  const known = new Set<string>(defaults);
  const parsed = loadStoredJson(STORAGE_KEY) as Partial<DashboardCardsConfig> | null;
  if (parsed) {
    const enabled = uniqueKnownCards(parsed.enabled, known);
    const storedOrder = uniqueKnownCards(parsed.order, known);
    const ordered = new Set(storedOrder);
    const order = storedOrder.concat(defaults.filter((card) => !ordered.has(card)));
    return { enabled, order };
  }
  return { enabled: [...defaults], order: [...defaults] };
}

export function saveDashboardCardsConfig(config: DashboardCardsConfig): void {
  saveStoredJson(STORAGE_KEY, config);
}

export function resetDashboardCardsConfig(): DashboardCardsConfig {
  removeStoredValue(STORAGE_KEY);
  const defaults = dashboardCardIds();
  return { enabled: [...defaults], order: [...defaults] };
}

export function orderedEnabledCards(config: DashboardCardsConfig): string[] {
  const enabled = new Set(config.enabled);
  return config.order.filter((card) => enabled.has(card));
}

export function toggleCard(config: DashboardCardsConfig, card: string): DashboardCardsConfig {
  if (config.enabled.includes(card)) {
    return { ...config, enabled: config.enabled.filter((entry) => entry !== card) };
  }
  const enabled = orderedEnabledCards({ ...config, enabled: [...config.enabled, card] });
  return { ...config, enabled };
}

export function moveCard(
  config: DashboardCardsConfig,
  from: number,
  to: number,
): DashboardCardsConfig {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= config.order.length ||
    to < 0 ||
    to >= config.order.length ||
    from === to
  ) {
    return config;
  }
  const order = [...config.order];
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  return { ...config, order };
}

export function groupCardRows(cards: string[]): string[][] {
  const pairGroupOf = (card: string) =>
    isDashboardCardId(card) ? DASHBOARD_CARDS[card].pairGroup : undefined;
  const rows: string[][] = [];
  let index = 0;
  while (index < cards.length) {
    const card = cards[index];
    const pairGroup = pairGroupOf(card);
    const next = cards[index + 1];
    if (pairGroup !== undefined && next !== undefined && pairGroupOf(next) === pairGroup) {
      rows.push([card, next]);
      index += 2;
      continue;
    }
    rows.push([card]);
    index += 1;
  }
  return rows;
}
