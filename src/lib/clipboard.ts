const DIALOG_CONTAINER_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-slot="dialog-content"]',
  '[data-slot="drawer-content"]',
]
  .map((selector) => `${selector}:not([data-closed]):not([hidden]):not([inert])`)
  .join(", ");

function resolveMountContainer(previousFocus: HTMLElement | null): Element {
  const focusedDialog =
    typeof previousFocus?.closest === "function"
      ? previousFocus.closest(DIALOG_CONTAINER_SELECTOR)
      : null;
  if (focusedDialog) {
    return focusedDialog;
  }
  if (typeof document.querySelectorAll === "function") {
    const dialogs = document.querySelectorAll(DIALOG_CONTAINER_SELECTOR);
    if (dialogs.length > 0) {
      return dialogs[dialogs.length - 1];
    }
  }
  return document.body;
}

function selectTextarea(textarea: HTMLTextAreaElement, length: number): void {
  textarea.focus({ preventScroll: true });
  textarea.readOnly = false;
  try {
    textarea.select();
    if (typeof textarea.setSelectionRange === "function") {
      textarea.setSelectionRange(0, length);
    }
  } finally {
    textarea.readOnly = true;
  }
}

function fallbackCopyText(text: string): boolean {
  if (
    typeof document === "undefined" ||
    typeof document.createElement !== "function" ||
    !document.body ||
    typeof document.execCommand !== "function"
  ) {
    return false;
  }
  if (text === "") {
    return true;
  }

  const previousFocus =
    typeof HTMLElement !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const container = resolveMountContainer(previousFocus);

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.width = "1px";
  textarea.style.height = "1px";
  textarea.style.padding = "0";
  textarea.style.border = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  // Match mobile input font-size threshold so iOS Safari does not auto-zoom on selection.
  textarea.style.fontSize = "16px";

  try {
    container.appendChild(textarea);
    selectTextarea(textarea, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

/** Copies text via Clipboard API with a hidden-textarea fallback for restricted iOS/non-HTTPS contexts. */
export async function copyText(text: string): Promise<void> {
  let clipboardError: unknown = null;
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      clipboardError = error;
    }
  }

  if (fallbackCopyText(text)) {
    return;
  }

  throw clipboardError instanceof Error
    ? clipboardError
    : new Error("Failed to copy text to clipboard");
}
