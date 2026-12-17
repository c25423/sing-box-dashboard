import { afterEach, describe, expect, it, vi } from "vitest";

import { copyText } from "./clipboard";

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalHTMLElement = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");

function restoreGlobals() {
  if (originalNavigator) {
    Object.defineProperty(globalThis, "navigator", originalNavigator);
  }
  if (originalDocument) {
    Object.defineProperty(globalThis, "document", originalDocument);
  } else {
    Reflect.deleteProperty(globalThis, "document");
  }
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
  if (originalHTMLElement) {
    Object.defineProperty(globalThis, "HTMLElement", originalHTMLElement);
  } else {
    Reflect.deleteProperty(globalThis, "HTMLElement");
  }
}

function createMockTextarea() {
  return {
    value: "",
    readOnly: false,
    style: {} as Record<string, string>,
    setAttribute: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
    remove: vi.fn(),
  };
}

describe("copyText", () => {
  afterEach(() => {
    restoreGlobals();
    vi.restoreAllMocks();
  });

  it("uses navigator.clipboard.writeText when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText } },
    });

    await expect(copyText("hello")).resolves.toBeUndefined();
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("falls back to hidden textarea execCommand when navigator.clipboard fails", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("NotAllowedError"));
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText } },
    });

    const textarea = createMockTextarea();
    const readOnlyStates: Record<string, boolean> = {};
    textarea.focus.mockImplementation(() => {
      readOnlyStates.focus = textarea.readOnly;
    });
    textarea.select.mockImplementation(() => {
      readOnlyStates.select = textarea.readOnly;
    });
    textarea.setSelectionRange.mockImplementation(() => {
      readOnlyStates.setSelectionRange = textarea.readOnly;
    });
    const appendChild = vi.fn();
    const execCommand = vi.fn().mockImplementation(() => {
      readOnlyStates.execCommand = textarea.readOnly;
      return true;
    });

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement: null,
        createElement: vi.fn().mockReturnValue(textarea),
        body: { appendChild },
        execCommand,
      },
    });

    await expect(copyText("fallback-value")).resolves.toBeUndefined();
    expect(textarea.value).toBe("fallback-value");
    expect(textarea.readOnly).toBe(true);
    expect(textarea.setAttribute).toHaveBeenCalledWith("readonly", "");
    expect(readOnlyStates).toEqual({
      focus: true,
      select: false,
      setSelectionRange: false,
      execCommand: true,
    });
    expect(textarea.style.fontSize).toBe("16px");
    expect(textarea.style.left).toBe("0");
    expect(textarea.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(textarea.setSelectionRange).toHaveBeenCalledWith(0, "fallback-value".length);
    expect(appendChild).toHaveBeenCalledWith(textarea);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(textarea.remove).toHaveBeenCalledOnce();
  });

  it("mounts fallback textarea inside an active dialog container and restores focus without scrolling", async () => {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {},
    });

    class FakeHTMLElement {
      focus = vi.fn();
      closest = vi.fn();
    }
    Object.defineProperty(globalThis, "HTMLElement", {
      configurable: true,
      value: FakeHTMLElement,
    });

    const dialogAppendChild = vi.fn();
    const bodyAppendChild = vi.fn();
    const activeButton = new FakeHTMLElement();
    activeButton.closest.mockReturnValue({ appendChild: dialogAppendChild });

    const textarea = createMockTextarea();

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement: activeButton,
        createElement: vi.fn().mockReturnValue(textarea),
        body: { appendChild: bodyAppendChild },
        execCommand: vi.fn().mockReturnValue(true),
      },
    });

    await expect(copyText("inside-dialog")).resolves.toBeUndefined();
    expect(dialogAppendChild).toHaveBeenCalledWith(textarea);
    expect(bodyAppendChild).not.toHaveBeenCalled();
    expect(textarea.select).toHaveBeenCalledOnce();
    expect(textarea.setSelectionRange).toHaveBeenCalledWith(0, "inside-dialog".length);
    expect(textarea.readOnly).toBe(true);
    expect(textarea.remove).toHaveBeenCalledOnce();
    expect(activeButton.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("mounts fallback textarea inside the topmost open dialog when document.activeElement is document.body", async () => {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {},
    });

    class FakeHTMLElement {
      focus = vi.fn();
      closest = vi.fn().mockReturnValue(null);
      appendChild = vi.fn();
    }
    Object.defineProperty(globalThis, "HTMLElement", {
      configurable: true,
      value: FakeHTMLElement,
    });

    const body = new FakeHTMLElement();
    const outerDialog = new FakeHTMLElement();
    const topDialog = new FakeHTMLElement();
    const textarea = createMockTextarea();
    const querySelectorAll = vi.fn().mockReturnValue([outerDialog, topDialog]);

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement: body,
        createElement: vi.fn().mockReturnValue(textarea),
        querySelectorAll,
        body,
        execCommand: vi.fn().mockReturnValue(true),
      },
    });

    await expect(copyText("ios-dialog-copy")).resolves.toBeUndefined();
    expect(querySelectorAll).toHaveBeenCalledWith(
      [
        '[role="dialog"]',
        '[role="alertdialog"]',
        '[data-slot="dialog-content"]',
        '[data-slot="drawer-content"]',
      ]
        .map((selector) => `${selector}:not([data-closed]):not([hidden]):not([inert])`)
        .join(", "),
    );
    expect(topDialog.appendChild).toHaveBeenCalledWith(textarea);
    expect(outerDialog.appendChild).not.toHaveBeenCalled();
    expect(body.appendChild).not.toHaveBeenCalled();
    expect(textarea.remove).toHaveBeenCalledOnce();
  });

  it("skips closing, hidden, and inert dialogs in favor of an open dialog or document.body", async () => {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {},
    });

    class FakeHTMLElement {
      attributes: Record<string, string>;
      focus = vi.fn();
      appendChild = vi.fn();
      closest = vi.fn().mockReturnValue(null);

      constructor(attributes: Record<string, string> = {}) {
        this.attributes = attributes;
      }
    }
    Object.defineProperty(globalThis, "HTMLElement", {
      configurable: true,
      value: FakeHTMLElement,
    });

    const matchesDialogSelector = (element: FakeHTMLElement, selector: string) =>
      selector.split(",").some((part) => {
        const trimmed = part.trim();
        if (!trimmed.startsWith('[role="dialog"]') || element.attributes.role !== "dialog") {
          return false;
        }
        const excludedAttributes = [...trimmed.matchAll(/:not\(\[([^\]]+)\]\)/g)].map(
          (match) => match[1],
        );
        return excludedAttributes.every((attribute) => !(attribute in element.attributes));
      });

    const body = new FakeHTMLElement();
    const openDialog = new FakeHTMLElement({ role: "dialog" });
    const closingDialog = new FakeHTMLElement({ role: "dialog", "data-closed": "" });
    const hiddenDialog = new FakeHTMLElement({ role: "dialog", hidden: "" });
    const inertDialog = new FakeHTMLElement({ role: "dialog", inert: "" });
    let dialogs = [openDialog, closingDialog, hiddenDialog, inertDialog];

    const textarea = createMockTextarea();
    const querySelectorAll = vi.fn((selector: string) =>
      dialogs.filter((dialog) => matchesDialogSelector(dialog, selector)),
    );

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement: body,
        createElement: vi.fn().mockReturnValue(textarea),
        querySelectorAll,
        body,
        execCommand: vi.fn().mockReturnValue(true),
      },
    });

    await expect(copyText("open-dialog-copy")).resolves.toBeUndefined();
    expect(openDialog.appendChild).toHaveBeenCalledWith(textarea);
    expect(closingDialog.appendChild).not.toHaveBeenCalled();
    expect(hiddenDialog.appendChild).not.toHaveBeenCalled();
    expect(inertDialog.appendChild).not.toHaveBeenCalled();
    expect(body.appendChild).not.toHaveBeenCalled();

    dialogs = [closingDialog, hiddenDialog, inertDialog];
    await expect(copyText("body-fallback-copy")).resolves.toBeUndefined();
    expect(body.appendChild).toHaveBeenCalledWith(textarea);
  });

  it("cleans up the textarea and restores focus when selection throws", async () => {
    const clipboardError = new Error("NotAllowedError");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText: vi.fn().mockRejectedValue(clipboardError) } },
    });

    class FakeHTMLElement {
      focus = vi.fn();
      closest = vi.fn().mockReturnValue(null);
    }
    Object.defineProperty(globalThis, "HTMLElement", {
      configurable: true,
      value: FakeHTMLElement,
    });

    const activeElement = new FakeHTMLElement();
    const textarea = createMockTextarea();
    textarea.select.mockImplementation(() => {
      throw new Error("selection failed");
    });

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement,
        createElement: vi.fn().mockReturnValue(textarea),
        body: { appendChild: vi.fn() },
        execCommand: vi.fn().mockReturnValue(true),
      },
    });

    await expect(copyText("throws-on-select")).rejects.toThrow("NotAllowedError");
    expect(textarea.remove).toHaveBeenCalledOnce();
    expect(activeElement.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("handles empty string cleanly on the fallback path", async () => {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {},
    });

    const createElement = vi.fn();
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement: null,
        createElement,
        body: { appendChild: vi.fn() },
        execCommand: vi.fn().mockReturnValue(false),
      },
    });

    await expect(copyText("")).resolves.toBeUndefined();
    expect(createElement).not.toHaveBeenCalled();
  });

  it("bails out when document.body is absent", async () => {
    const permissionError = new Error("Clipboard denied");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText: vi.fn().mockRejectedValue(permissionError) } },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        activeElement: null,
        createElement: vi.fn(),
        body: null,
        execCommand: vi.fn().mockReturnValue(true),
      },
    });

    await expect(copyText("no-body")).rejects.toThrow("Clipboard denied");
  });

  it("rethrows clipboard error when fallback also fails", async () => {
    const permissionError = new Error("Clipboard denied");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText: vi.fn().mockRejectedValue(permissionError) } },
    });
    Reflect.deleteProperty(globalThis, "document");

    await expect(copyText("blocked")).rejects.toThrow("Clipboard denied");
  });
});
