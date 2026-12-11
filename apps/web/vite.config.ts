import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

import { agents } from "./agents.ts";
import { budgets } from "./budgets.ts";
import { crawlers } from "./crawlers.ts";
import { firstView } from "./first-view.ts";
import { assetsOnFirstUse, browserOnly, precacheShellOnly, pwaOutDir } from "./pwa.ts";

export default defineConfig({
  server: {
    port: 3001,
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    tailwindcss(),
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    react(),
    pwaOutDir(),
    ...VitePWA({
      registerType: "autoUpdate",
      // Registers the service worker after the page is parsed: the default script in <head> held up the first paint.
      injectRegister: "script-defer",
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,ico}"],
        manifestTransforms: [precacheShellOnly],
        runtimeCaching: [assetsOnFirstUse],
        // Files for crawlers and agents are real files: the app's HTML must not answer for them.
        navigateFallbackDenylist: [/^\/\.well-known\//, /\.(txt|md|json|xml)$/],
      },
      manifest: {
        name: "Ofry.ro",
        short_name: "Ofry",
        description: "Anunțuri gratuite din toată România",
        theme_color: "#ffffff",
      },
      pwaAssets: { disabled: false, config: true },
      devOptions: { enabled: true },
    }).map((plugin) => browserOnly(plugin)),
    agents(),
    crawlers(),
    firstView(),
    budgets(),
  ],
});
