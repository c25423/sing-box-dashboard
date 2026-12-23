import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";
import {
  isBaseUIHandlerPrevented,
  isMenuNavigationKey,
  isSelectNavigationKey,
  isStationaryOpenMouseMove,
  shouldShowHighlightOnOpen,
} from "./selectModel";

describe("isBaseUIHandlerPrevented", () => {
  it("handles null, undefined, plain objects, and Base UI flag values safely", () => {
    expect(isBaseUIHandlerPrevented(null)).toBe(false);
    expect(isBaseUIHandlerPrevented(undefined)).toBe(false);
    expect(isBaseUIHandlerPrevented("event")).toBe(false);
    expect(isBaseUIHandlerPrevented({})).toBe(false);
    expect(isBaseUIHandlerPrevented({ baseUIHandlerPrevented: false })).toBe(false);
    expect(isBaseUIHandlerPrevented({ baseUIHandlerPrevented: true })).toBe(true);
  });
});

describe("shouldShowHighlightOnOpen", () => {
  it("returns true for keyboard-initiated opens", () => {
    expect(
      shouldShowHighlightOnOpen({
        reason: "list-navigation",
        isKeyboardEvent: false,
        openIntent: null,
      }),
    ).toBe(true);
    expect(
      shouldShowHighlightOnOpen({
        reason: "trigger-press",
        isKeyboardEvent: true,
        openIntent: null,
      }),
    ).toBe(true);
    expect(
      shouldShowHighlightOnOpen({
        reason: "trigger-press",
        isKeyboardEvent: false,
        openIntent: "keyboard",
      }),
    ).toBe(true);
  });

  it("returns false for pointer, touch, label-click, and programmatic opens", () => {
    expect(
      shouldShowHighlightOnOpen({
        reason: "trigger-press",
        isKeyboardEvent: false,
        openIntent: "pointer",
      }),
    ).toBe(false);
    expect(
      shouldShowHighlightOnOpen({
        reason: "trigger-press",
        isKeyboardEvent: false,
        openIntent: null,
      }),
    ).toBe(false);
    expect(
      shouldShowHighlightOnOpen({
        reason: "imperative-action",
        isKeyboardEvent: false,
        openIntent: null,
      }),
    ).toBe(false);
    expect(
      shouldShowHighlightOnOpen({
        reason: "none",
        isKeyboardEvent: false,
        openIntent: null,
      }),
    ).toBe(false);
  });

  it("applies default parameters cleanly", () => {
    expect(shouldShowHighlightOnOpen({ openIntent: "keyboard" })).toBe(true);
    expect(shouldShowHighlightOnOpen({ openIntent: "pointer" })).toBe(false);
    expect(shouldShowHighlightOnOpen({})).toBe(false);
  });

  it("prioritizes keyboard signals over openIntent pointer", () => {
    expect(
      shouldShowHighlightOnOpen({
        reason: "list-navigation",
        isKeyboardEvent: false,
        openIntent: "pointer",
      }),
    ).toBe(true);
    expect(
      shouldShowHighlightOnOpen({
        reason: "trigger-press",
        isKeyboardEvent: true,
        openIntent: "pointer",
      }),
    ).toBe(true);
  });
});

describe("isSelectNavigationKey", () => {
  const noMods = { ctrlKey: false, metaKey: false, altKey: false };

  it("matches list navigation keys and single-character typeahead keys", () => {
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
      expect(isSelectNavigationKey({ key, ...noMods })).toBe(true);
    }
    for (const key of ["a", "Z", "0", "-", "中"]) {
      expect(isSelectNavigationKey({ key, ...noMods })).toBe(true);
    }
  });

  it("ignores non-navigation keys, space, and modified shortcuts", () => {
    for (const key of [
      "PageUp",
      "PageDown",
      "ArrowLeft",
      "ArrowRight",
      "",
      "Escape",
      "Tab",
      "Enter",
      " ",
      "Shift",
      "Backspace",
    ]) {
      expect(isSelectNavigationKey({ key, ...noMods })).toBe(false);
    }
    expect(
      isSelectNavigationKey({ key: "ArrowDown", ctrlKey: true, metaKey: false, altKey: false }),
    ).toBe(false);
    expect(
      isSelectNavigationKey({ key: "a", ctrlKey: false, metaKey: true, altKey: false }),
    ).toBe(false);
    expect(
      isSelectNavigationKey({ key: "a", ctrlKey: false, metaKey: false, altKey: true }),
    ).toBe(false);
  });
});

describe("isMenuNavigationKey", () => {
  const noMods = { ctrlKey: false, metaKey: false, altKey: false };

  it("matches menu arrow navigation keys, Home/End, and single-character typeahead keys", () => {
    for (const key of ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"]) {
      expect(isMenuNavigationKey({ key, ...noMods })).toBe(true);
    }
    for (const key of ["a", "Z", "0", "-", "中"]) {
      expect(isMenuNavigationKey({ key, ...noMods })).toBe(true);
    }
  });

  it("ignores non-navigation keys, space, and modified shortcuts", () => {
    for (const key of [
      "PageUp",
      "PageDown",
      "",
      "Escape",
      "Tab",
      "Enter",
      " ",
      "Shift",
      "Backspace",
    ]) {
      expect(isMenuNavigationKey({ key, ...noMods })).toBe(false);
    }
    expect(
      isMenuNavigationKey({ key: "ArrowDown", ctrlKey: true, metaKey: false, altKey: false }),
    ).toBe(false);
    expect(
      isMenuNavigationKey({ key: "ArrowRight", ctrlKey: false, metaKey: true, altKey: false }),
    ).toBe(false);
    expect(
      isMenuNavigationKey({ key: "a", ctrlKey: false, metaKey: false, altKey: true }),
    ).toBe(false);
  });
});

describe("isStationaryOpenMouseMove", () => {
  it("returns true when coordinates are within sub-pixel tolerance of a non-zero open position", () => {
    expect(isStationaryOpenMouseMove({ x: 120, y: 240 }, { x: 120, y: 240 })).toBe(true);
    expect(isStationaryOpenMouseMove({ x: 120.4, y: 240.4 }, { x: 120, y: 240 })).toBe(true);
    expect(isStationaryOpenMouseMove({ x: 119.5, y: 239.5 }, { x: 120, y: 240 })).toBe(true);
    expect(isStationaryOpenMouseMove({ x: 121, y: 240 }, { x: 120, y: 240 })).toBe(false);
    expect(isStationaryOpenMouseMove({ x: 121.2, y: 240 }, { x: 120, y: 240 })).toBe(false);
    expect(isStationaryOpenMouseMove({ x: 120, y: 241.2 }, { x: 120, y: 240 })).toBe(false);
    expect(isStationaryOpenMouseMove({ x: 0, y: 100 }, { x: 0, y: 100 })).toBe(true);
    expect(isStationaryOpenMouseMove({ x: 120, y: 240 }, null)).toBe(false);
    expect(isStationaryOpenMouseMove({ x: 0, y: 0 }, { x: 0, y: 0 })).toBe(false);
    expect(isStationaryOpenMouseMove({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 })).toBe(false);
  });
});

describe("Select SSR markup", () => {
  function renderSelect(width?: "fit" | "full") {
    return renderToStaticMarkup(
      React.createElement(
        Select,
        {
          width,
          value: "light",
          items: {
            auto: "System",
            light: "Light",
            dark: "Dark Mode Option",
          },
        },
        React.createElement(
          SelectTrigger,
          { "aria-label": "Appearance" },
          React.createElement(SelectValue, null),
        ),
        React.createElement(
          SelectContent,
          null,
          React.createElement(SelectItem, { value: "auto" }, "System"),
          React.createElement(SelectItem, { value: "light" }, "Light"),
          React.createElement(SelectItem, { value: "dark" }, "Dark Mode Option"),
        ),
      ),
    );
  }

  function extractSlotClasses(html: string, slot: string): string[] {
    const match = html.match(new RegExp(`data-slot="${slot}"[^>]*class="([^"]+)"`));
    return match ? match[1].split(/\s+/) : [];
  }

  it("renders snug w-fit trigger without hidden sizers or leaked option labels by default", () => {
    const html = renderSelect();
    const triggerClasses = extractSlotClasses(html, "select-trigger");
    const valueClasses = extractSlotClasses(html, "select-value");

    expect(triggerClasses).toContain("w-fit");
    expect(triggerClasses).toContain("max-w-full");
    expect(triggerClasses).toContain("min-w-0");
    expect(triggerClasses).not.toContain("w-full");

    expect(valueClasses).toContain("flex-auto");
    expect(valueClasses).toContain("text-left");
    expect(valueClasses).toContain("rtl:text-right");

    expect(html).not.toContain('data-slot="select-value-sizer"');
    expect(html).toContain("Light");
    expect(html).not.toContain("System");
    expect(html).not.toContain("Dark Mode Option");
  });

  it("renders w-full min-w-0 without w-fit for full-width selects", () => {
    const html = renderSelect("full");
    const triggerClasses = extractSlotClasses(html, "select-trigger");

    expect(triggerClasses).toContain("w-full");
    expect(triggerClasses).toContain("min-w-0");
    expect(triggerClasses).not.toContain("w-fit");
    expect(html).not.toContain('data-slot="select-value-sizer"');
    expect(html).toContain("Light");
    expect(html).not.toContain("Dark Mode Option");
  });

  it("populates rich JSX children like <bdi> inside SelectValue via collectSelectItems when items is omitted", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Select,
        { value: "Source Code Pro" },
        React.createElement(
          SelectTrigger,
          { "aria-label": "Font family" },
          React.createElement(SelectValue, null),
        ),
        React.createElement(
          SelectContent,
          null,
          React.createElement(
            SelectItem,
            { value: "Menlo" },
            React.createElement("bdi", { className: "block truncate" }, "Menlo"),
          ),
          React.createElement(
            SelectItem,
            { value: "Source Code Pro" },
            React.createElement("bdi", { className: "block truncate" }, "Source Code Pro"),
          ),
        ),
      ),
    );

    expect(html).toContain('<bdi class="block truncate">Source Code Pro</bdi>');
    expect(html).not.toContain("Menlo");
    expect(html).not.toContain('data-slot="select-value-sizer"');
  });

  it("collects selected label from nested SelectGroup children without leaking unselected labels", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Select,
        { value: "g1" },
        React.createElement(
          SelectTrigger,
          { "aria-label": "Grouped" },
          React.createElement(SelectValue, null),
        ),
        React.createElement(
          SelectContent,
          null,
          React.createElement(
            SelectGroup,
            null,
            React.createElement(SelectItem, { value: "g1" }, "Group One Item"),
            React.createElement(SelectItem, { value: "g2" }, "Group Two Longer Item"),
          ),
        ),
      ),
    );

    expect(html).toContain("Group One Item");
    expect(html).not.toContain("Group Two Longer Item");
    expect(html).not.toContain('data-slot="select-value-sizer"');
  });

  it("handles prototype-property option values safely via Object.create(null)", () => {
    for (const [value, label] of [
      ["toString", "To String Label"],
      ["constructor", "Constructor Label"],
      ["__proto__", "Proto Label"],
    ] as const) {
      const html = renderToStaticMarkup(
        React.createElement(
          Select,
          { value },
          React.createElement(
            SelectTrigger,
            { "aria-label": "Proto" },
            React.createElement(SelectValue, null),
          ),
          React.createElement(
            SelectContent,
            null,
            React.createElement(SelectItem, { value: "toString" }, "To String Label"),
            React.createElement(SelectItem, { value: "constructor" }, "Constructor Label"),
            React.createElement(SelectItem, { value: "__proto__" }, "Proto Label"),
          ),
        ),
      );
      expect(html).toContain(label);
    }
  });

  it("collects composite multi-span JSX children into SelectValue", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Select,
        { width: "full", value: "tag:US-West (01)" },
        React.createElement(
          SelectTrigger,
          { "aria-label": "Outbound" },
          React.createElement(SelectValue, null),
        ),
        React.createElement(
          SelectContent,
          null,
          React.createElement(
            SelectItem,
            { value: "tag:US-West (01)" },
            React.createElement(
              "span",
              { className: "flex min-w-0 items-center gap-1.5" },
              React.createElement(
                "bdi",
                { className: "block min-w-0 truncate" },
                "US-West (01)",
              ),
              React.createElement(
                "span",
                { dir: "ltr", className: "shrink-0 text-xs text-muted-foreground tabular-mono" },
                "VLESS · 42ms",
              ),
            ),
          ),
          React.createElement(SelectItem, { value: "tag:JP-East" }, "JP-East"),
        ),
      ),
    );

    expect(html).toContain('<bdi class="block min-w-0 truncate">US-West (01)</bdi>');
    expect(html).toContain('<span dir="ltr" class="shrink-0 text-xs text-muted-foreground tabular-mono">VLESS · 42ms</span>');
    expect(html).not.toContain("JP-East");
  });

  it("merges caller max-w-[60%] on SelectTrigger while preserving w-fit and min-w-0", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Select,
        { value: "auto" },
        React.createElement(
          SelectTrigger,
          { "aria-label": "Language", className: "max-w-[60%]" },
          React.createElement(SelectValue, null),
        ),
        React.createElement(
          SelectContent,
          null,
          React.createElement(SelectItem, { value: "auto" }, "System"),
        ),
      ),
    );

    const triggerClasses = extractSlotClasses(html, "select-trigger");
    expect(triggerClasses).toContain("max-w-[60%]");
    expect(triggerClasses).not.toContain("max-w-full");
    expect(triggerClasses).toContain("w-fit");
    expect(triggerClasses).toContain("min-w-0");
  });

  it("prefers explicit items prop over collected children and renders empty SelectContent cleanly", () => {
    const explicitHtml = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          value: "a",
          items: { a: "Explicit Label", b: "Other Label" },
        },
        React.createElement(
          SelectTrigger,
          { "aria-label": "Explicit" },
          React.createElement(SelectValue, null),
        ),
        React.createElement(
          SelectContent,
          null,
          React.createElement(SelectItem, { value: "a" }, "Child Label"),
          React.createElement(SelectItem, { value: "b" }, "Other Child"),
        ),
      ),
    );
    expect(explicitHtml).toContain("Explicit Label");
    expect(explicitHtml).not.toContain("Child Label");

    const emptyHtml = renderToStaticMarkup(
      React.createElement(
        Select,
        { value: null },
        React.createElement(
          SelectTrigger,
          { "aria-label": "Empty" },
          React.createElement(SelectValue, { placeholder: "Select..." }),
        ),
        React.createElement(SelectContent, null),
      ),
    );
    expect(emptyHtml).toContain('data-slot="select-trigger"');
    expect(emptyHtml).toContain("Select...");
  });

  it("collects items wrapped in React.Fragment", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Select,
        { value: "f2" },
        React.createElement(
          SelectTrigger,
          { "aria-label": "Fragment" },
          React.createElement(SelectValue, null),
        ),
        React.createElement(
          SelectContent,
          null,
          React.createElement(
            React.Fragment,
            null,
            React.createElement(SelectItem, { value: "f1" }, "Fragment One"),
            React.createElement(SelectItem, { value: "f2" }, "Fragment Two"),
          ),
        ),
      ),
    );
    expect(html).toContain("Fragment Two");
    expect(html).not.toContain("Fragment One");
  });
});

describe("DropdownMenu SSR markup", () => {
  it("renders trigger cleanly with all menu item primitives", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        DropdownMenu,
        null,
        React.createElement(DropdownMenuTrigger, { "aria-label": "Actions" }, "Actions"),
        React.createElement(
          DropdownMenuContent,
          null,
          React.createElement(DropdownMenuItem, null, "Open"),
          React.createElement(DropdownMenuCheckboxItem, { checked: true }, "Auto refresh"),
          React.createElement(
            DropdownMenuRadioGroup,
            { value: "asc" },
            React.createElement(DropdownMenuRadioItem, { value: "asc" }, "Ascending"),
          ),
          React.createElement(
            DropdownMenuSub,
            null,
            React.createElement(DropdownMenuSubTrigger, null, "More"),
            React.createElement(
              DropdownMenuSubContent,
              null,
              React.createElement(DropdownMenuItem, null, "Sub Item"),
            ),
          ),
        ),
      ),
    );
    expect(html).toContain('data-slot="dropdown-menu-trigger"');
    expect(html).toContain("Actions");
  });
});
