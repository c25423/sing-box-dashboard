import * as React from "react";

function assignRef<T>(
  ref: React.Ref<T> | undefined,
  value: T | null,
): (() => void) | void {
  if (typeof ref === "function") {
    return ref(value);
  }
  if (ref && typeof ref === "object") {
    ref.current = value;
  }
}

/**
 * Merges an internal popup ref with an optional forwarded ref (supporting React 19
 * ref cleanup callbacks) so touch-safe initialFocus can target the popup container.
 */
export function useMergedPopupRef<T extends HTMLElement>(
  forwardedRef: React.Ref<T> | undefined,
): {
  popupRef: React.RefObject<T | null>;
  mergedRef: React.RefCallback<T>;
} {
  const popupRef = React.useRef<T | null>(null);
  const mergedRef = React.useCallback(
    (node: T | null) => {
      popupRef.current = node;
      const cleanup = assignRef(forwardedRef, node);
      if (typeof cleanup === "function") {
        return () => {
          popupRef.current = null;
          cleanup();
        };
      }
    },
    [forwardedRef],
  );
  return { popupRef, mergedRef };
}

/**
 * Returns whether the primary input pointer is coarse (touch devices, including tablets).
 */
export function isCoarsePointer(): boolean {
  return (
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches)
  );
}

/**
 * Focuses the modal popup container (tabIndex=-1, outline-none) on touch or
 * coarse-pointer opens — including programmatic opens where `openType === ""` —
 * to avoid auto-opening mobile keyboards while keeping focus inside the modal.
 */
export function createTouchSafeInitialFocus(
  popupRef: React.RefObject<HTMLElement | null>,
): (openType: string) => HTMLElement | boolean | null {
  return (openType) => {
    if (openType === "touch" || isCoarsePointer()) {
      return popupRef.current;
    }
    return true;
  };
}
