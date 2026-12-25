import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { buildEmojiUnicodeRange, transformEmojiFontCss } from "./vite.config";

const WOFF2_SIGNATURE = 0x774f4632; // "wOF2"
const WOFF2_HEADER_SIZE = 48;

// WOFF2 §5.1 known table tags (index 0..62; 63 means arbitrary 4-byte tag follows)
const WOFF2_KNOWN_TAGS = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post",
  "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT",
  "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea",
  "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH",
  "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar",
  "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar",
  "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop",
  "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill",
] as const;

interface Woff2TableEntry {
  tag: string;
  transformLength: number;
  offset: number;
}

function readUIntBase128(bytes: Uint8Array, state: { offset: number }): number {
  let accum = 0;
  for (let i = 0; i < 5; i++) {
    const byte = bytes[state.offset++];
    if (i === 0 && byte === 0x80) {
      throw new Error("Invalid UIntBase128: leading zero");
    }
    if ((accum & 0xfe000000) !== 0) {
      throw new Error("Invalid UIntBase128: overflow");
    }
    accum = (accum << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      return accum >>> 0;
    }
  }
  throw new Error("Invalid UIntBase128: exceeds 5 bytes");
}

function parseWoff2(bytes: Uint8Array): {
  tables: Map<string, Woff2TableEntry>;
  decompressed: Uint8Array;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== WOFF2_SIGNATURE) {
    throw new Error("Not a WOFF2 file");
  }
  const numTables = view.getUint16(12);
  const totalCompressedSize = view.getUint32(20);

  const state = { offset: WOFF2_HEADER_SIZE };
  const tables = new Map<string, Woff2TableEntry>();
  let streamOffset = 0;

  for (let i = 0; i < numTables; i++) {
    const flags = bytes[state.offset++];
    const tagIndex = flags & 0x3f;
    const transformVersion = (flags >> 6) & 0x03;

    let tag: string;
    if (tagIndex === 63) {
      tag = String.fromCharCode(
        bytes[state.offset++],
        bytes[state.offset++],
        bytes[state.offset++],
        bytes[state.offset++],
      );
    } else {
      tag = WOFF2_KNOWN_TAGS[tagIndex];
    }

    const origLength = readUIntBase128(bytes, state);
    // WOFF2 §5.1: glyf (10) and loca (11) store transformLength when transformVersion === 0;
    // all other tables store transformLength when transformVersion !== 0.
    const isGlyfOrLoca = tagIndex === 10 || tagIndex === 11;
    const hasTransformLength = isGlyfOrLoca ? transformVersion === 0 : transformVersion !== 0;
    const transformLength = hasTransformLength ? readUIntBase128(bytes, state) : origLength;

    tables.set(tag, { tag, transformLength, offset: streamOffset });
    streamOffset += transformLength;
  }

  const compressedPayload = bytes.subarray(state.offset, state.offset + totalCompressedSize);
  const decompressed = new Uint8Array(brotliDecompressSync(compressedPayload));

  return { tables, decompressed };
}

function parseUnicodeRangeToSet(unicodeRange: string): Set<number> {
  const result = new Set<number>();
  for (const token of unicodeRange.split(",")) {
    const match = /^U\+([0-9A-F]+)(?:-([0-9A-F]+))?$/.exec(token.trim());
    if (!match) {
      throw new Error(`Unexpected token in output unicode-range: ${token}`);
    }
    const start = Number.parseInt(match[1], 16);
    const end = match[2] ? Number.parseInt(match[2], 16) : start;
    for (let cp = start; cp <= end; cp++) {
      result.add(cp);
    }
  }
  return result;
}

describe("buildEmojiUnicodeRange", () => {
  it("coalesces overlapping and adjacent ranges and deduplicates codepoints", () => {
    const range = buildEmojiUnicodeRange({
      "[0]": "U+1f600-1f602,U+1f601-1f604",
      "[1]": "U+1f605,U+1f607",
    });
    expect(range).toBe("U+1F46A,U+1F600-1F605,U+1F607");
  });

  it("throws descriptive errors on malformed, wildcard, or reversed ranges", () => {
    expect(() => buildEmojiUnicodeRange({ "[0]": "not-a-range" })).toThrow(
      /Invalid Unicode range token/,
    );
    expect(() => buildEmojiUnicodeRange({ "[0]": "U+1F60?" })).toThrow(
      /Invalid Unicode range token/,
    );
    expect(() => buildEmojiUnicodeRange({ "[0]": "" })).toThrow(
      /Invalid Unicode range token/,
    );
    expect(() => buildEmojiUnicodeRange({ "[0]": "U+1F605-1F600" })).toThrow(
      /Invalid Unicode range bounds/,
    );
    expect(() => buildEmojiUnicodeRange({ "[0]": "U+110000" })).toThrow(
      /Invalid Unicode range bounds/,
    );
  });

  it("always includes U+1F46A and excludes U+0020 even inside a contiguous range", () => {
    const range = buildEmojiUnicodeRange({
      "[0]": "U+1f-25",
    });
    expect(range).toBe("U+001F,U+0021-0025,U+1F46A");
  });

  it("covers expected emoji ranges and excludes U+0020 for the installed package", () => {
    const range = buildEmojiUnicodeRange();
    const covered = parseUnicodeRangeToSet(range);

    for (let cp = 0x1f1e6; cp <= 0x1f1ff; cp++) {
      expect(covered.has(cp)).toBe(true);
    }
    expect(covered.has(0x1f46a)).toBe(true);
    expect(covered.has(0xfe0f)).toBe(true);
    expect(covered.has(0x200d)).toBe(true);
    expect(covered.has(0x20)).toBe(false);
    expect(range).toContain("U+1F1E6-1F1FF");
  });
});

describe("transformEmojiFontCss", () => {
  it("strips legacy .woff fallbacks and injects unicode-range into emoji.css-shaped input", () => {
    const input = `/* noto-color-emoji-emoji-400-normal */
@font-face {
  font-family: 'Noto Color Emoji';
  font-style: normal;
  font-display: swap;
  font-weight: 400;
  src: url(./files/noto-color-emoji-emoji-400-normal.woff2) format('woff2'), url(./files/noto-color-emoji-emoji-400-normal.woff) format('woff');
}`;
    const output = transformEmojiFontCss(input, "U+1F600");

    expect(output).not.toContain(".woff)");
    expect(output).not.toContain("format('woff')");
    expect(output).toContain("url(./files/noto-color-emoji-emoji-400-normal.woff2) format('woff2');");
    expect(output).toContain("unicode-range: U+1F600;");
  });

  it("adds a missing semicolon before injecting unicode-range", () => {
    const input = `@font-face{font-family:'Noto Color Emoji';src:url(./noto-color-emoji-emoji-400-normal.woff2) format('woff2')}`;
    const output = transformEmojiFontCss(input, "U+1F600");

    expect(output).toContain("format('woff2');\n  unicode-range: U+1F600;\n}");
  });

  it("does not duplicate unicode-range when already present", () => {
    const input = `@font-face {
  font-family: 'Noto Color Emoji';
  src: url(./noto-color-emoji-emoji-400-normal.woff2) format('woff2'), url(./noto-color-emoji-emoji-400-normal.woff) format('woff');
  unicode-range: U+1F1E6-1F1FF;
}`;
    const output = transformEmojiFontCss(input, "U+1F600");

    expect(output).not.toContain("format('woff')");
    expect(output.match(/unicode-range:/g)).toHaveLength(1);
    expect(output).toContain("unicode-range: U+1F1E6-1F1FF;");
  });

  it("leaves unrelated @font-face blocks untouched", () => {
    const input = `@font-face {
  font-family: 'Sarasa Mono SC';
  src: url(./sarasa.woff2) format('woff2');
}
@font-face {
  font-family: 'Noto Color Emoji';
  src: url(./noto-color-emoji-emoji-400-normal.woff2) format('woff2');
}`;
    const output = transformEmojiFontCss(input, "U+1F600");

    expect(output).toContain(
      `@font-face {\n  font-family: 'Sarasa Mono SC';\n  src: url(./sarasa.woff2) format('woff2');\n}`,
    );
    expect(output.match(/unicode-range:/g)).toHaveLength(1);
  });
});

describe("installed Noto Color Emoji WOFF2 binary invariants", () => {
  it("contains COLRv1 + CPAL + SVG tables and has every cmap glyph covered by buildEmojiUnicodeRange", () => {
    const require = createRequire(import.meta.url);
    const fontPath = require.resolve(
      "@fontsource/noto-color-emoji/files/noto-color-emoji-emoji-400-normal.woff2",
    );
    const fontBytes = new Uint8Array(readFileSync(fontPath));
    const { tables, decompressed } = parseWoff2(fontBytes);

    expect(tables.has("COLR")).toBe(true);
    expect(tables.has("CPAL")).toBe(true);
    expect(tables.has("SVG ")).toBe(true);

    const colrEntry = tables.get("COLR")!;
    const colrView = new DataView(
      decompressed.buffer,
      decompressed.byteOffset + colrEntry.offset,
      colrEntry.transformLength,
    );
    const colrVersion = colrView.getUint16(0);
    const baseGlyphListOffset = colrView.getUint32(14);
    const numBaseGlyphPaintRecords = colrView.getUint32(baseGlyphListOffset);

    expect(colrVersion).toBeGreaterThanOrEqual(1);
    expect(baseGlyphListOffset).toBeGreaterThan(0);
    expect(numBaseGlyphPaintRecords).toBeGreaterThan(0);

    const cmapEntry = tables.get("cmap")!;
    const cmapView = new DataView(
      decompressed.buffer,
      decompressed.byteOffset + cmapEntry.offset,
      cmapEntry.transformLength,
    );
    const numSubtables = cmapView.getUint16(2);
    const fontCodepoints = new Set<number>();
    const uvsSelectors = new Set<number>();

    for (let i = 0; i < numSubtables; i++) {
      const subtableOffset = cmapView.getUint32(4 + i * 8 + 4);
      const format = cmapView.getUint16(subtableOffset);

      if (format === 4) {
        const segCount = cmapView.getUint16(subtableOffset + 6) / 2;
        const endCodesOffset = subtableOffset + 14;
        const startCodesOffset = endCodesOffset + segCount * 2 + 2;
        for (let s = 0; s < segCount; s++) {
          const endCode = cmapView.getUint16(endCodesOffset + s * 2);
          const startCode = cmapView.getUint16(startCodesOffset + s * 2);
          if (startCode === 0xffff && endCode === 0xffff) {
            continue;
          }
          for (let cp = startCode; cp <= endCode; cp++) {
            fontCodepoints.add(cp);
          }
        }
      } else if (format === 12) {
        const numGroups = cmapView.getUint32(subtableOffset + 12);
        for (let g = 0; g < numGroups; g++) {
          const groupOffset = subtableOffset + 16 + g * 12;
          const startCharCode = cmapView.getUint32(groupOffset);
          const endCharCode = cmapView.getUint32(groupOffset + 4);
          for (let cp = startCharCode; cp <= endCharCode; cp++) {
            fontCodepoints.add(cp);
          }
        }
      } else if (format === 14) {
        const numVarSelectorRecords = cmapView.getUint32(subtableOffset + 6);
        for (let v = 0; v < numVarSelectorRecords; v++) {
          const recordOffset = subtableOffset + 10 + v * 11;
          const varSelector =
            (cmapView.getUint8(recordOffset) << 16) |
            (cmapView.getUint8(recordOffset + 1) << 8) |
            cmapView.getUint8(recordOffset + 2);
          uvsSelectors.add(varSelector);
        }
      }
    }

    expect(fontCodepoints.has(0x20)).toBe(true);
    expect(uvsSelectors.has(0xfe0f)).toBe(true);

    const unicodeRangeSet = parseUnicodeRangeToSet(buildEmojiUnicodeRange());
    expect(unicodeRangeSet.has(0x20)).toBe(false);
    const missingCodepoints: string[] = [];
    for (const cp of fontCodepoints) {
      if (cp !== 0x20 && !unicodeRangeSet.has(cp)) {
        missingCodepoints.push(`U+${cp.toString(16).toUpperCase().padStart(4, "0")}`);
      }
    }
    expect(missingCodepoints).toEqual([]);
    expect(unicodeRangeSet.has(0xfe0f)).toBe(true);
  });
});
