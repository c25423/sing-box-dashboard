export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toUpperCase();
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    target.contentEditable === "true" ||
    target.contentEditable === "plaintext-only"
  );
}

let activeTintCleanup: (() => void) | null = null;

/**
 * Re-inserts `#statusbar-tint` (plus a short-lived duplicate removed after two
 * frames) so iOS/iPadOS 26 WebKit re-samples the probe for status-bar tinting
 * and top scroll-pocket blur suppression (WebKit bug 300965).
 */
export function refreshStatusBarTint(): () => void {
  activeTintCleanup?.();

  if (typeof document === "undefined") {
    return () => {};
  }
  const tint = document.getElementById("statusbar-tint");
  if (!tint) {
    return () => {};
  }
  const fresh = tint.cloneNode(true) as HTMLElement;
  tint.replaceWith(fresh);
  if (!document.body) {
    return () => {};
  }
  const flash = fresh.cloneNode(true) as HTMLElement;
  flash.removeAttribute("id");
  document.body.appendChild(flash);

  let raf1: number | null = null;
  let raf2: number | null = null;
  let disposed = false;

  const cleanup = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (activeTintCleanup === cleanup) {
      activeTintCleanup = null;
    }
    if (raf1 !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(raf1);
      }
      raf1 = null;
    }
    if (raf2 !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(raf2);
      }
      raf2 = null;
    }
    flash.remove();
  };

  activeTintCleanup = cleanup;

  if (typeof requestAnimationFrame !== "function") {
    cleanup();
    return cleanup;
  }

  raf1 = requestAnimationFrame(() => {
    raf1 = null;
    if (disposed) {
      return;
    }
    raf2 = requestAnimationFrame(() => {
      raf2 = null;
      cleanup();
    });
  });

  return cleanup;
}
