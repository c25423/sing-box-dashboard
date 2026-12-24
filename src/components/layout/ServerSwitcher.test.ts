import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ServersState } from "@/api/config";
import { I18nProvider } from "@/app/i18n";
import { TRANSLATIONS, type TranslatedLanguage } from "@/app/translations";
import { ServerSwitcher } from "./ServerSwitcher";

const TRANSLATED_LANGUAGES: readonly TranslatedLanguage[] = ["zh-Hans", "zh-Hant", "fa", "ru"];

const SAMPLE_SERVERS: ServersState = {
  activeId: "s1",
  servers: [
    { id: "s1", name: "Home Router", url: "http://192.168.1.1:9090", secret: "" },
    { id: "s2", name: "", url: "https://edge.example.com:8443", secret: "tok" },
  ],
};

function renderSwitcher(state: ServersState): string {
  return renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ServerSwitcher, {
        serversState: state,
        onServersChange: () => {},
      }),
    ),
  );
}

describe("ServerSwitcher SSR markup", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { languages: ["en-US"], language: "en-US" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns empty markup when activeId is null or does not match any server", () => {
    expect(renderSwitcher({ ...SAMPLE_SERVERS, activeId: null })).toBe("");
    expect(renderSwitcher({ ...SAMPLE_SERVERS, activeId: "missing" })).toBe("");
  });

  it("renders a borderless px-2.5 pt-2.5 container with Option A pill trigger and bdi truncation", () => {
    const html = renderSwitcher(SAMPLE_SERVERS);

    expect(html.startsWith('<div class="px-2.5 pt-2.5">')).toBe(true);
    expect(html).not.toMatch(/\bborder-t(?![\w-])/);
    expect(html).not.toContain("border-sidebar-border");

    expect(html).toMatch(/<button[^>]*type="button"[^>]*data-slot="dropdown-menu-trigger"/);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-label="Server: Home Router"');
    expect(html).toContain('title="Home Router"');

    const classMatch = html.match(/data-slot="dropdown-menu-trigger"[^>]*class="([^"]+)"/);
    const triggerClasses = classMatch ? classMatch[1].split(/\s+/) : [];
    for (const cls of [
      "h-9",
      "w-full",
      "min-w-0",
      "rounded-full",
      "bg-input/50",
      "px-3.5",
      "py-1.5",
      "data-popup-open:bg-input/80",
      "dark:bg-input/80",
    ]) {
      expect(triggerClasses).toContain(cls);
    }

    expect(html).toContain(
      '<bdi class="block min-w-0 flex-auto truncate text-left rtl:text-right">Home Router</bdi>',
    );
    expect(html).toMatch(/<svg[^>]*class="[^"]*size-4 text-muted-foreground[^"]*"[^>]*aria-hidden="true"/);

    expect(html).not.toContain("bg-status-good");
    expect(html).not.toContain("Connected");
    expect(html).not.toContain("Reconnecting...");
    expect(html).not.toContain("Uptime");
  });

  it("falls back to server host when name is empty", () => {
    const html = renderSwitcher({ ...SAMPLE_SERVERS, activeId: "s2" });

    expect(html).toContain('aria-label="Server: edge.example.com:8443"');
    expect(html).toContain('title="edge.example.com:8443"');
    expect(html).toContain(
      '<bdi class="block min-w-0 flex-auto truncate text-left rtl:text-right">edge.example.com:8443</bdi>',
    );
  });

  it("localizes aria-label in Persian (fa)", () => {
    vi.stubGlobal("navigator", { languages: ["fa-IR"], language: "fa-IR" });

    const html = renderSwitcher(SAMPLE_SERVERS);

    expect(html).toContain('aria-label="سرور: Home Router"');
    expect(html).toContain('title="Home Router"');
    expect(html).toContain(
      '<bdi class="block min-w-0 flex-auto truncate text-left rtl:text-right">Home Router</bdi>',
    );
  });

  it("defines Manage across all translated locales and removes stale keys", () => {
    const manageEntry = TRANSLATIONS["Manage"];
    expect(manageEntry).toBeDefined();
    for (const lang of TRANSLATED_LANGUAGES) {
      expect(manageEntry[lang].trim().length).toBeGreaterThan(0);
    }
    expect("Manage servers..." in TRANSLATIONS).toBe(false);
    expect("Uptime" in TRANSLATIONS).toBe(false);
  });
});
