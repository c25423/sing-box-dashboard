import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TRANSLATIONS, type TranslatedLanguage } from "@/app/translations";
import { AlertDialog, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ActionTooltip } from "./ActionTooltip";

const TRANSLATED_LANGUAGES: readonly TranslatedLanguage[] = ["zh-Hans", "zh-Hant", "fa", "ru"];

describe("ActionTooltip SSR markup", () => {
  it("wraps a disabled round icon button in a non-focusable span trigger without nested buttons", () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(ActionTooltip, {
          label: "Clear All",
          children: createElement(Button, {
            type: "button",
            variant: "destructive",
            size: "icon",
            disabled: true,
            "aria-label": "Clear All",
          }),
        }),
      ),
    );

    expect(html).toMatch(/^<span[^>]*data-slot="tooltip-trigger"[^>]*><button/);
    expect(html).toContain('class="inline-flex shrink-0"');
    expect(html).not.toMatch(/<span[^>]*role="button"/);
    expect(html).not.toMatch(/<span[^>]*tabindex=/);
    expect(html).toContain('aria-label="Clear All"');
    expect(html).toContain("disabled");
    expect(html).not.toContain("title=");
  });

  it("composes cleanly inside DropdownMenu around DropdownMenuTrigger without nested buttons", () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(
          DropdownMenu,
          { open: true },
          createElement(ActionTooltip, {
            label: "Share",
            disabled: true,
            children: createElement(DropdownMenuTrigger, {
              render: createElement(Button, {
                type: "button",
                variant: "outline",
                size: "icon",
                "aria-label": "Share",
              }),
            }),
          }),
        ),
      ),
    );

    expect(html).toMatch(/<span[^>]*data-slot="tooltip-trigger"[^>]*><button/);
    expect(html.match(/<button\b/g)?.length).toBe(1);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-label="Share"');
    expect(html).not.toContain("title=");
  });

  it("composes cleanly inside AlertDialog around AlertDialogTrigger without nested buttons", () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(
          AlertDialog,
          null,
          createElement(ActionTooltip, {
            label: "Close All",
            children: createElement(AlertDialogTrigger, {
              disabled: true,
              render: createElement(Button, {
                type: "button",
                variant: "destructive",
                size: "icon",
                disabled: true,
                "aria-label": "Close All",
              }),
            }),
          }),
        ),
      ),
    );

    expect(html).toMatch(/^<span[^>]*data-slot="tooltip-trigger"[^>]*><button/);
    expect(html.match(/<button\b/g)?.length).toBe(1);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Close All"');
    expect(html).toContain("disabled");
    expect(html).not.toContain("title=");
  });

  it("defines action and share menu labels across all translated locales and removes stale scrolling keys", () => {
    for (const key of [
      "Share",
      "To Clipboard",
      "To File",
      "Pause",
      "Resume",
      "Clear All",
      "Close All",
    ] as const) {
      const entry = TRANSLATIONS[key];
      expect(entry).toBeDefined();
      for (const lang of TRANSLATED_LANGUAGES) {
        expect(entry[lang].trim().length).toBeGreaterThan(0);
      }
    }
    expect("Pause scrolling" in TRANSLATIONS).toBe(false);
    expect("Resume scrolling" in TRANSLATIONS).toBe(false);
  });
});
