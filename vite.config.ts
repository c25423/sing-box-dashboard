import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/**
 * Strip legacy `.woff` fallbacks from `@fontsource/noto-color-emoji` so Vite
 * only emits modern `.woff2` emoji subsets (~7.3 MB smaller build output).
 */
function stripLegacyEmojiWoff(): Plugin {
  return {
    name: "strip-legacy-emoji-woff",
    enforce: "pre",
    transform(code, id) {
      if (!id.split("?")[0].endsWith(".css") || !code.includes("noto-color-emoji")) {
        return null;
      }
      const next = code.replace(
        /,\s*url\([^)]*noto-color-emoji[^)]*\.woff['"]?\)\s*format\(['"]woff['"]\)/g,
        "",
      );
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
    stripLegacyEmojiWoff(),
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
                maxEntries: 20,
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
