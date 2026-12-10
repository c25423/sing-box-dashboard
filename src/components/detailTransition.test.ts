import { describe, expect, it } from "vitest";

import {
  beginDetailEnter,
  canDismissSheetOnEscape,
  detailDataState,
  initialDetailPhase,
  nextDetailPhase,
  settleDetailPhase,
  shouldRestoreSheetFocus,
  type DetailPhase,
} from "./detailTransition";

describe("detail transition phase state machine", () => {
  it("starts settled without animating on mount", () => {
    expect(initialDetailPhase(false)).toBe("closed");
    expect(initialDetailPhase(true)).toBe("open");
  });

  it("advances cleanly through open and close lifecycles", () => {
    let phase: DetailPhase = initialDetailPhase(false);
    phase = nextDetailPhase(phase, true, false);
    expect(phase).toBe("entering");

    phase = beginDetailEnter(phase);
    expect(phase).toBe("opening");

    phase = settleDetailPhase(phase);
    expect(phase).toBe("open");

    phase = nextDetailPhase(phase, false, false);
    expect(phase).toBe("closing");

    phase = settleDetailPhase(phase);
    expect(phase).toBe("closed");
  });

  it("handles mid-animation reversals smoothly", () => {
    // Reopening mid-close reverses immediately without jumping back to entering.
    expect(nextDetailPhase("closing", true, false)).toBe("opening");

    // Closing while still opening reverses into closing.
    expect(nextDetailPhase("opening", false, false)).toBe("closing");

    // Closing before the first paint frame skips exit animation.
    expect(nextDetailPhase("entering", false, false)).toBe("closed");
  });

  it("is idempotent when open state does not change", () => {
    expect(nextDetailPhase("closed", false, false)).toBe("closed");
    expect(nextDetailPhase("closing", false, false)).toBe("closing");
    expect(nextDetailPhase("entering", true, false)).toBe("entering");
    expect(nextDetailPhase("opening", true, false)).toBe("opening");
    expect(nextDetailPhase("open", true, false)).toBe("open");
  });

  it("skips intermediate phases when reduced motion is preferred", () => {
    const phases: DetailPhase[] = ["closed", "entering", "opening", "open", "closing"];
    for (const phase of phases) {
      expect(nextDetailPhase(phase, true, true)).toBe("open");
      expect(nextDetailPhase(phase, false, true)).toBe("closed");
    }
  });

  it("only advances entering and settles active transitions", () => {
    expect(beginDetailEnter("closed")).toBe("closed");
    expect(beginDetailEnter("opening")).toBe("opening");
    expect(beginDetailEnter("open")).toBe("open");
    expect(beginDetailEnter("closing")).toBe("closing");

    expect(settleDetailPhase("closed")).toBe("closed");
    expect(settleDetailPhase("entering")).toBe("entering");
    expect(settleDetailPhase("open")).toBe("open");
  });

  it("maps rendered phases to CSS data-state values", () => {
    expect(detailDataState("entering")).toBe("entering");
    expect(detailDataState("opening")).toBe("open");
    expect(detailDataState("open")).toBe("open");
    expect(detailDataState("closing")).toBe("closing");
  });

  it("allows mobile sheet Escape dismissal only when no dialog or modal overlay is active", () => {
    expect(canDismissSheetOnEscape({ openDialogCount: 0, openOverlayCount: 0 })).toBe(true);
    expect(canDismissSheetOnEscape({ openDialogCount: 1, openOverlayCount: 0 })).toBe(false);
    expect(canDismissSheetOnEscape({ openDialogCount: 0, openOverlayCount: 1 })).toBe(false);
  });

  it("restores sheet focus only when opener is connected and focus did not move elsewhere", () => {
    expect(
      shouldRestoreSheetFocus({
        previousConnected: true,
        activeIsNullOrBody: true,
        activeInsideSheet: false,
      }),
    ).toBe(true);
    expect(
      shouldRestoreSheetFocus({
        previousConnected: true,
        activeIsNullOrBody: false,
        activeInsideSheet: true,
      }),
    ).toBe(true);
    expect(
      shouldRestoreSheetFocus({
        previousConnected: true,
        activeIsNullOrBody: false,
        activeInsideSheet: false,
      }),
    ).toBe(false);
    expect(
      shouldRestoreSheetFocus({
        previousConnected: false,
        activeIsNullOrBody: true,
        activeInsideSheet: false,
      }),
    ).toBe(false);
  });
});
