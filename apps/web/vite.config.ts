import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

import { agents } from "./agents.ts";
import { budgets } from "./budgets.ts";
import { crawlers } from "./crawlers.ts";
import { firstView } from "./first-view.ts";
import {
  assetsOnFirstUse,
  browserOnly,
  precacheShellOnly,
  PUSH_WORKER,
  pushWorkerFile,
  pwaOutDir,
  workerTakesOver,
} from "./pwa.ts";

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
        // A new build's service worker takes over at once. The plugin sets these two only for its
        // own way of registering, not for "script-defer": without them the previous worker kept
        // serving the previous shell until every tab was closed, and that shell asks for route
        // files the deploy has removed.
        skipWaiting: true,
        clientsClaim: true,
        // Shows the notifications the server sends (web push): push-worker.ts, written out by pushWorkerFile.
        importScripts: [PUSH_WORKER],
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
    workerTakesOver(),
    pushWorkerFile(),
    agents(),
    crawlers(),
    firstView(),
    budgets(),
  ],
});
