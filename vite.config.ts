import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const EMOJI_FAMILY_FALLBACK_CODEPOINT = 0x1f46a;
const ASCII_SPACE_CODEPOINT = 0x20;
const UNICODE_RANGE_TOKEN_RE = /^U\+([0-9a-f]+)(?:-([0-9a-f]+))?$/i;

function formatHexCodepoint(codepoint: number): string {
  return codepoint.toString(16).toUpperCase().padStart(4, "0");
}

function loadDefaultEmojiUnicodeMap(): Record<string, string> {
  const require = createRequire(import.meta.url);
  const unicodeMapPath = require.resolve("@fontsource/noto-color-emoji/unicode.json");
  return JSON.parse(readFileSync(unicodeMapPath, "utf8")) as Record<string, string>;
}

/**
 * Build a coalesced CSS `unicode-range` descriptor from `@fontsource/noto-color-emoji`
 * subset ranges, ensuring `U+1F46A` is included and ASCII space (`U+0020`) is excluded.
 */
export function buildEmojiUnicodeRange(unicodeMap?: Record<string, string>): string {
  const source = unicodeMap ?? loadDefaultEmojiUnicodeMap();
  const codepoints = new Set<number>();

  for (const [subset, rangeList] of Object.entries(source)) {
    for (const rawToken of rangeList.split(",")) {
      const token = rawToken.trim();
      const match = UNICODE_RANGE_TOKEN_RE.exec(token);
      if (!match) {
        throw new Error(
          `Invalid Unicode range token ${JSON.stringify(token)} in subset ${subset}`,
        );
      }
      const start = Number.parseInt(match[1], 16);
      const end = match[2] ? Number.parseInt(match[2], 16) : start;
      if (start > end || end > 0x10ffff) {
        throw new Error(
          `Invalid Unicode range bounds ${JSON.stringify(token)} in subset ${subset}`,
        );
      }
      for (let cp = start; cp <= end; cp++) {
        codepoints.add(cp);
      }
    }
  }

  // `U+1F46A` (👪) is present in the full font cmap but omitted from unicode.json.
  codepoints.add(EMOJI_FAMILY_FALLBACK_CODEPOINT);
  // `U+0020` is mapped in the full font cmap with emoji-width advance and is
  // probed by `document.fonts.load` default sample `" "`.
  codepoints.delete(ASCII_SPACE_CODEPOINT);

  const sorted = Array.from(codepoints).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return "";
  }

  const ranges: string[] = [];
  const pushRange = (start: number, end: number) => {
    ranges.push(
      start === end
        ? `U+${formatHexCodepoint(start)}`
        : `U+${formatHexCodepoint(start)}-${formatHexCodepoint(end)}`,
    );
  };

  let rangeStart = sorted[0];
  let rangeEnd = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const cp = sorted[i];
    if (cp === rangeEnd + 1) {
      rangeEnd = cp;
      continue;
    }
    pushRange(rangeStart, rangeEnd);
    rangeStart = cp;
    rangeEnd = cp;
  }
  pushRange(rangeStart, rangeEnd);

  return ranges.join(",");
}

/**
 * Strip legacy `.woff` fallbacks and inject `unicode-range` into matching
 * `noto-color-emoji` `@font-face` blocks that do not already declare one.
 */
export function transformEmojiFontCss(code: string, unicodeRange: string): string {
  const withoutLegacyWoff = code.replace(
    /,\s*url\([^)]*noto-color-emoji[^)]*\.woff['"]?\)\s*format\(['"]woff['"]\)/g,
    "",
  );
  return withoutLegacyWoff.replace(
    /@font-face\s*\{([^}]*)\}/gi,
    (block, body: string) => {
      if (!body.includes("noto-color-emoji") || /\bunicode-range\s*:/i.test(body)) {
        return block;
      }
      const trimmed = body.trimEnd();
      const separator = trimmed.length > 0 && !trimmed.endsWith(";") ? ";" : "";
      return `@font-face {${trimmed}${separator}\n  unicode-range: ${unicodeRange};\n}`;
    },
  );
}

/**
 * Strip legacy `.woff` fallbacks from `@fontsource/noto-color-emoji` and
 * inject a strict `unicode-range` so emoji-free views avoid downloading the
 * 5.5 MB `.woff2` font.
 */
function optimizeEmojiFont(): Plugin {
  let cachedUnicodeRange: string | undefined;

  return {
    name: "optimize-emoji-font",
    enforce: "pre",
    transform(code, id) {
      if (!id.split("?")[0].endsWith(".css") || !code.includes("noto-color-emoji")) {
        return null;
      }
      cachedUnicodeRange ??= buildEmojiUnicodeRange();
      const next = transformEmojiFontCss(code, cachedUnicodeRange);
      return next === code ? null : { code: next, map: null };
    },
  };
}

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    optimizeEmojiFont(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "script-defer",
      pwaAssets: {
        config: true,
        injectThemeColor: false,
      },
      manifest: {
        name: "sing-box dashboard",
        short_name: "sing-box",
        description: "Web dashboard for sing-box.",
        id: "./",
        start_url: "./",
        scope: "./",
        display: "standalone",
        theme_color: "#0a0a0a",
        background_color: "#0a0a0a",
        lang: "en",
        dir: "ltr",
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico}"],
        navigateFallback: "index.html",
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.origin === self.location.origin &&
              /noto-color-emoji.*\.woff2$/i.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "emoji-fonts",
              expiration: {
                maxEntries: 2,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: ({ request, url }) =>
              url.origin === self.location.origin &&
              (request.destination === "font" || url.pathname.endsWith(".woff2")),
            handler: "CacheFirst",
            options: {
              cacheName: "ui-fonts",
              expiration: {
                maxEntries: 1500,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  server: {
    port: 5173,
  },
});
