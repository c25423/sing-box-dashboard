import { describe, expect, it } from "vitest";

import {
  armModifier,
  consumeArmed,
  encodeSpecial,
  encodeText,
  hasActiveModifier,
  type Modifiers,
} from "./terminalKeys";

const OFF: Modifiers = { ctrl: "off", alt: "off" };

describe("terminalKeys", () => {
  it("encodes control and alt text sequences", () => {
    expect(encodeText("c", OFF)).toBe("c");
    expect(encodeText("c", { ctrl: "armed", alt: "off" })).toBe("\x03");
    expect(encodeText(" ", { ctrl: "armed", alt: "off" })).toBe("\x00");
    expect(encodeText("x", { ctrl: "off", alt: "armed" })).toBe("\x1bx");
    expect(encodeText("c", { ctrl: "locked", alt: "locked" })).toBe("\x1b\x03");
  });

  it("encodes special navigation and escape keys with modifiers", () => {
    expect(encodeSpecial("esc", OFF)).toBe("\x1b");
    expect(encodeSpecial("esc", { ctrl: "off", alt: "armed" })).toBe("\x1b\x1b");
    expect(encodeSpecial("tab", OFF)).toBe("\t");
    expect(encodeSpecial("up", OFF)).toBe("\x1b[A");
    expect(encodeSpecial("right", { ctrl: "armed", alt: "off" })).toBe("\x1b[1;5C");
    expect(encodeSpecial("left", { ctrl: "armed", alt: "locked" })).toBe("\x1b[1;7D");
  });

  it("transitions modifier states cleanly across arm, lock, and consumeArmed", () => {
    let mods = armModifier(OFF, "ctrl", false);
    expect(mods).toEqual({ ctrl: "armed", alt: "off" });
    expect(hasActiveModifier(mods)).toBe(true);

    mods = armModifier(mods, "ctrl", true);
    expect(mods).toEqual({ ctrl: "locked", alt: "off" });

    mods = armModifier(mods, "alt", false);
    expect(mods).toEqual({ ctrl: "locked", alt: "armed" });

    mods = consumeArmed(mods);
    expect(mods).toEqual({ ctrl: "locked", alt: "off" });

    mods = armModifier(mods, "ctrl", false);
    expect(mods).toEqual(OFF);
    expect(hasActiveModifier(mods)).toBe(false);
  });
});
