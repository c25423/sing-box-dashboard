import { create } from "@bufbuild/protobuf";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/app/i18n";
import { GroupItemSchema, GroupSchema } from "@/gen/daemon/started_service_pb";
import { GroupCard, GROUPS_GRID_CLASS, type GroupCardProps } from "./GroupsView";

function renderGroupCard(overrides: Partial<GroupCardProps> = {}): string {
  const defaultGroup = create(GroupSchema, {
    tag: "Proxy",
    type: "selector",
    selectable: true,
    selected: "US-01",
    items: [create(GroupItemSchema, { tag: "US-01", type: "vless", urlTestDelay: 42 })],
  });

  const props: GroupCardProps = {
    group: defaultGroup,
    selectedTag: defaultGroup.selected,
    isSelectionPending: false,
    isOpen: false,
    isGroupTesting: false,
    urlTestDisabled: false,
    testingTags: new Set<string>(),
    failedTags: new Set<string>(),
    onOpenChange: () => {},
    onTestAll: () => {},
    onTestTag: () => {},
    onSelectItem: () => {},
    ...overrides,
  };

  return renderToStaticMarkup(createElement(I18nProvider, null, createElement(GroupCard, props)));
}

function extractClassTokens(html: string, pattern: RegExp): string[] {
  const match = html.match(pattern);
  return match
    ? match[1]
        .replace(/&#x27;|&#39;|&apos;/g, "'")
        .split(/\s+/)
        .filter(Boolean)
    : [];
}

describe("GroupsView card-grid & GroupCard SSR markup", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { languages: ["en-US"], language: "en-US" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defines GROUPS_GRID_CLASS with 1-to-2 responsive container grid and no subgrid overrides", () => {
    const tokens = GROUPS_GRID_CLASS.split(/\s+/).filter(Boolean);
    expect(tokens).toContain("grid");
    expect(tokens).toContain("grid-cols-1");
    expect(tokens).toContain("gap-(--page-gap)");
    expect(tokens).toContain("@[38rem]/groups:grid-cols-2");
    expect(GROUPS_GRID_CLASS).not.toContain("@lg/groups:grid-cols-[minmax(0,1fr)_auto_auto]");
  });

  it("renders unified card layout with header row before OutboundSelect and no sizer or @lg/groups overrides", () => {
    const html = renderGroupCard();

    expect(html.startsWith('<div role="listitem"')).toBe(true);

    const cardTokens = extractClassTokens(html, /^<div role="listitem" class="([^"]+)"/);
    for (const cls of [
      "flex",
      "min-w-0",
      "flex-col",
      "gap-2.5",
      "rounded-3xl",
      "border",
      "border-border",
      "bg-card",
      "px-3.5",
      "py-3",
      "text-card-foreground",
    ]) {
      expect(cardTokens).toContain(cls);
    }

    expect(html).not.toContain("@lg/groups");
    expect(html).not.toContain("grid-cols-subgrid");
    expect(html).not.toContain("9999ms");

    const testAllIdx = html.indexOf('data-slot="group-test-all-btn"');
    const selectIdx = html.indexOf('data-slot="outbound-select"');
    expect(testAllIdx).toBeGreaterThan(-1);
    expect(selectIdx).toBeGreaterThan(testAllIdx);
  });

  it("keeps <span dir='auto'> inside a flex-1 wrapper rather than carrying flex-1 directly", () => {
    const html = renderGroupCard();

    expect(html).toContain(
      '<div class="flex min-w-0 flex-1 items-center"><span class="min-w-0 truncate text-sm leading-5 font-normal text-foreground" dir="auto" title="Proxy">Proxy</span></div>',
    );
    const titleMatch = html.match(/<span class="([^"]+)" dir="auto"/);
    expect(titleMatch).not.toBeNull();
    const titleTokens = titleMatch![1].split(/\s+/).filter(Boolean);
    expect(titleTokens).not.toContain("flex-1");
  });

  it("renders test-all button with coarse-only hit expansion and without unconditional after:-inset-1.5", () => {
    const html = renderGroupCard();

    const btnTokens = extractClassTokens(
      html,
      /data-slot="group-test-all-btn"[^>]*class="([^"]+)"/,
    );
    for (const cls of [
      "relative",
      "size-8",
      "coarse:after:absolute",
      "coarse:after:-inset-1.5",
      "coarse:after:content-['']",
    ]) {
      expect(btnTokens).toContain(cls);
    }
    expect(btnTokens).not.toContain("after:-inset-1.5");
    expect(html).toContain('aria-label="Test all: Proxy"');
    expect(html).toContain('title="Test all"');
    expect(html).not.toContain('aria-busy="true"');
  });

  it("renders disabled/empty, urlTestDisabled, and testing states accurately", () => {
    const emptyGroup = create(GroupSchema, {
      tag: "Empty",
      type: "selector",
      selectable: true,
      selected: "",
      items: [],
    });
    const emptyHtml = renderGroupCard({ group: emptyGroup, selectedTag: "" });
    const emptyBtnTokens = extractClassTokens(
      emptyHtml,
      /data-slot="group-test-all-btn"[^>]*class="([^"]+)"/,
    );
    expect(emptyHtml).toMatch(/data-slot="group-test-all-btn"[^>]*disabled=""/);
    expect(emptyBtnTokens).toContain("opacity-50");
    expect(emptyHtml).not.toContain('aria-busy="true"');

    const streamDisabledHtml = renderGroupCard({ urlTestDisabled: true });
    const streamDisabledBtnTokens = extractClassTokens(
      streamDisabledHtml,
      /data-slot="group-test-all-btn"[^>]*class="([^"]+)"/,
    );
    expect(streamDisabledHtml).toMatch(/data-slot="group-test-all-btn"[^>]*disabled=""/);
    expect(streamDisabledBtnTokens).toContain("opacity-50");

    const testingHtml = renderGroupCard({ isGroupTesting: true });
    const testingBtnTokens = extractClassTokens(
      testingHtml,
      /data-slot="group-test-all-btn"[^>]*class="([^"]+)"/,
    );
    expect(testingHtml).toMatch(/data-slot="group-test-all-btn"[^>]*disabled=""/);
    expect(testingHtml).toContain('aria-busy="true"');
    expect(testingBtnTokens).not.toContain("opacity-50");
    expect(testingHtml).toContain("animate-spin");
  });

  it("localizes test-all button aria-label and title in Persian (fa)", () => {
    vi.stubGlobal("navigator", { languages: ["fa-IR"], language: "fa-IR" });

    const html = renderGroupCard();

    expect(html).toContain('aria-label="تست همه: Proxy"');
    expect(html).toContain('title="تست همه"');
  });
});
