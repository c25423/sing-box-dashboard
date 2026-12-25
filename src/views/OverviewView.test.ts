import { create } from "@bufbuild/protobuf";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StatusData } from "@/api/daemon";
import { dashboardCardIds, type DashboardCardsConfig } from "@/app/dashboardCards";
import { I18nProvider } from "@/app/i18n";
import { StatusSchema } from "@/gen/daemon/started_service_pb";
import {
  OVERVIEW_GRID_CLASS,
  OVERVIEW_WIDE_CARD_CLASS,
  OverviewCardsGrid,
  type OverviewCardsGridProps,
} from "./OverviewView";

function defaultConfig(): DashboardCardsConfig {
  const ids = dashboardCardIds();
  return { enabled: [...ids], order: [...ids] };
}

function createStatusData(): StatusData {
  return {
    current: create(StatusSchema, {
      memory: 64n * 1024n * 1024n,
      goroutines: 42,
      connectionsIn: 3,
      connectionsOut: 5,
      trafficAvailable: true,
      uplink: 1024n,
      downlink: 2048n,
      uplinkTotal: 10240n,
      downlinkTotal: 20480n,
    }),
    uplinkHistory: [100, 200, 300],
    downlinkHistory: [400, 500, 600],
  };
}

function renderOverviewGrid(overrides: Partial<OverviewCardsGridProps> = {}): string {
  const props: OverviewCardsGridProps = {
    config: defaultConfig(),
    statusData: createStatusData(),
    modeList: ["rule", "global", "direct"],
    currentMode: "rule",
    onModeChange: () => {},
    ...overrides,
  };

  return renderToStaticMarkup(
    createElement(I18nProvider, null, createElement(OverviewCardsGrid, props)),
  );
}

function splitClasses(classString: string): string[] {
  return classString
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .split(/\s+/)
    .filter(Boolean);
}

function extractCardClassTokens(html: string, title: string): string[] {
  if (title === "Connections") {
    const anchorMatch = html.match(/<a href="#\/connections" class="([^"]+)">/);
    expect(anchorMatch).not.toBeNull();
    return splitClasses(anchorMatch![1]);
  }

  const cardRegex = new RegExp(
    `<div data-slot="card" data-size="sm" class="([^"]+)">(?:(?!<div data-slot="card").)*?<span class="truncate">${title}</span>`,
  );
  const match = html.match(cardRegex);
  expect(match).not.toBeNull();
  return splitClasses(match![1]);
}

describe("OverviewView container-query card grid SSR markup", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { languages: ["en-US"], language: "en-US" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defines OVERVIEW_GRID_CLASS and OVERVIEW_WIDE_CARD_CLASS using @container/overview at 38rem", () => {
    const gridTokens = splitClasses(OVERVIEW_GRID_CLASS);
    expect(gridTokens).toContain("grid");
    expect(gridTokens).toContain("grid-cols-1");
    expect(gridTokens).toContain("gap-(--page-gap)");
    expect(gridTokens).toContain("@[38rem]/overview:grid-cols-2");
    expect(OVERVIEW_GRID_CLASS).not.toContain("sm:grid-cols-2");

    expect(OVERVIEW_WIDE_CARD_CLASS).toBe("@[38rem]/overview:col-span-2");
    expect(OVERVIEW_WIDE_CARD_CLASS).not.toContain("sm:col-span-2");
  });

  it("wraps the grid in @container/overview w-full and applies container-query classes across default cards", () => {
    const html = renderOverviewGrid();

    expect(html).toContain(`<div class="@container/overview w-full"><div class="${OVERVIEW_GRID_CLASS}">`);

    for (const pairedTitle of ["Upload", "Download", "Status", "Connections"]) {
      const tokens = extractCardClassTokens(html, pairedTitle);
      expect(tokens).not.toContain(OVERVIEW_WIDE_CARD_CLASS);
    }

    const clashModeTokens = extractCardClassTokens(html, "Clash Mode");
    expect(clashModeTokens).toContain(OVERVIEW_WIDE_CARD_CLASS);

    const connectionsTokens = extractCardClassTokens(html, "Connections");
    expect(connectionsTokens).toContain("min-w-0");

    const tabsListMatch = html.match(/data-slot="tabs-list"[^>]*class="([^"]+)"/);
    expect(tabsListMatch).not.toBeNull();
    const tabsListTokens = splitClasses(tabsListMatch![1]);
    expect(tabsListTokens).toContain("w-full");
    expect(tabsListTokens).toContain("@[38rem]/overview:w-fit");
    expect(tabsListTokens).not.toContain("sm:w-fit");

    expect(html).not.toContain("sm:grid-cols-2");
    expect(html).not.toContain("sm:col-span-2");
    expect(html).not.toContain("sm:w-fit");
  });

  it("promotes lone unpaired cards to OVERVIEW_WIDE_CARD_CLASS when their pair is disabled", () => {
    const config: DashboardCardsConfig = {
      enabled: ["uploadTraffic", "connections", "clashMode"],
      order: dashboardCardIds(),
    };
    const html = renderOverviewGrid({ config });

    const uploadTokens = extractCardClassTokens(html, "Upload");
    expect(uploadTokens).toContain(OVERVIEW_WIDE_CARD_CLASS);

    const connectionsTokens = extractCardClassTokens(html, "Connections");
    expect(connectionsTokens).toContain(OVERVIEW_WIDE_CARD_CLASS);
    expect(connectionsTokens).toContain("min-w-0");

    expect(html).not.toContain("sm:col-span-2");
  });

  it("omits the Clash Mode card when modeList has one or fewer modes", () => {
    const singleModeHtml = renderOverviewGrid({ modeList: ["rule"] });
    expect(singleModeHtml).not.toContain("Clash Mode");

    const emptyModeHtml = renderOverviewGrid({ modeList: [] });
    expect(emptyModeHtml).not.toContain("Clash Mode");
  });
});
