import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TRANSLATIONS, type TranslatedLanguage } from "@/app/translations";
import { ToneBadge, ToolDeviceRow } from "./ToolsView";

const TRANSLATED_LANGUAGES: readonly TranslatedLanguage[] = ["zh-Hans", "zh-Hant", "fa", "ru"];

describe("ToolDeviceRow SSR markup", () => {
  it("renders a button with active press feedback and chevron when interactive", () => {
    const html = renderToStaticMarkup(
      createElement(ToolDeviceRow, {
        statusTone: "good",
        title: "peer-1",
        onClick: () => {},
        chevron: true,
      }),
    );

    expect(html).toMatch(/^<div class="flex items-center transition-colors"><button type="button"/);
    expect(html).toContain("active:bg-muted/70");
    expect(html).toContain("bg-status-good");
    expect(html).toMatch(/<svg[^>]*lucide-chevron-right[^>]*rtl:rotate-180/);
  });

  it("renders a static div without chevron by default", () => {
    const html = renderToStaticMarkup(
      createElement(ToolDeviceRow, {
        statusTone: "neutral",
        title: "usb-device",
      }),
    );

    expect(html).not.toContain("<button");
    expect(html).not.toContain("lucide-chevron-right");
    expect(html).toContain(
      '<div class="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start">',
    );
  });

  it("places bdi on title with inline badges and bdi dir=ltr inside subtitle block", () => {
    const html = renderToStaticMarkup(
      createElement(ToolDeviceRow, {
        statusTone: "info",
        title: "my-node",
        badges: createElement(ToneBadge, { tone: "good", children: "SSH" }),
        subtitle: "100.64.0.1",
      }),
    );

    expect(html).toContain(
      '<div class="flex flex-wrap items-center gap-x-2 gap-y-1"><bdi class="min-w-0 truncate text-sm font-semibold text-foreground">my-node</bdi><span',
    );
    expect(html).toContain(">SSH</span></div>");
    expect(html).toContain(
      '<div class="mt-0.5 truncate text-xs text-muted-foreground tabular-mono"><bdi dir="ltr">100.64.0.1</bdi></div>',
    );
    expect(html).not.toMatch(/<div[^>]*dir="ltr"/);
  });

  it("renders optional error, action slot classes, and passthrough div props", () => {
    const html = renderToStaticMarkup(
      createElement(ToolDeviceRow, {
        statusTone: "bad",
        title: "broken-device",
        error: "Permission denied",
        action: createElement("button", { type: "button" }, "Detach"),
        className: "bg-primary/10",
        id: "device-row",
        "aria-label": "Broken device",
      }),
    );

    expect(html).toMatch(
      /^<div class="flex items-center transition-colors gap-1 pe-2 bg-primary\/10" id="device-row" aria-label="Broken device">/,
    );
    expect(html).toContain(
      '<div class="mt-1 text-xs break-words text-destructive">Permission denied</div>',
    );
    expect(html).toContain('<button type="button">Detach</button></div>');
  });

  it("defines the updated SSH prompt key across all translated locales and removes the stale key", () => {
    const newKey = "If enabled, Connect will open the session directly without asking again.";
    const oldKey =
      "If enabled, Connect will open the session directly without asking again. This also applies to the shortcut menu on this peer's entry in the peer list.";

    const entry = TRANSLATIONS[newKey];
    expect(entry).toBeDefined();
    for (const lang of TRANSLATED_LANGUAGES) {
      expect(entry[lang].trim().length).toBeGreaterThan(0);
    }
    expect(oldKey in TRANSLATIONS).toBe(false);
  });
});
