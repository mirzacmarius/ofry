import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Plugin } from "vite";
import type { VitePWAOptions } from "vite-plugin-pwa";

type Workbox = NonNullable<VitePWAOptions["workbox"]>;
type ManifestTransform = NonNullable<Workbox["manifestTransforms"]>[number];
type RuntimeCaching = NonNullable<Workbox["runtimeCaching"]>[number];

/*
 * The service worker precaches the shell, the files index.html loads on every page, and not the
 * chunks of every route: a first visit then skips downloading pages it may never open (about
 * 89 kB Brotli today). A route's chunks are cached the first time it is opened.
 */

let outDir = "dist";

/** Records where the build writes, so the precache filter below can read index.html. */
export function pwaOutDir(): Plugin {
  return {
    name: "ofry-pwa-out-dir",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
  };
}

/**
 * Keeps a plugin to the browser's files. A deploy also builds the Worker beside them
 * (worker/index.ts), and the service worker and the manifest have no place in it.
 */
export const browserOnly = (plugin: Plugin): Plugin => ({
  ...plugin,
  applyToEnvironment: (environment) => environment.name === "client",
});

/** Keeps the files outside /assets/ and the assets index.html names; drops the other route chunks. */
export const precacheShellOnly: ManifestTransform = async (entries) => {
  const html = join(outDir, "index.html");
  // Without index.html, precache everything as before rather than guess.
  if (!existsSync(html)) return { manifest: entries, warnings: [] };
  const shell = new Set([...readFileSync(html, "utf8").matchAll(/(?:src|href)="\/([^"]+)"/g)].map((m) => m[1]));
  return { manifest: entries.filter((e) => !e.url.startsWith("assets/") || shell.has(e.url)), warnings: [] };
};

/** Hashed files never change, so a cached copy is always right. */
export const assetsOnFirstUse: RuntimeCaching = {
  urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith("/assets/"),
  handler: "CacheFirst",
  options: {
    cacheName: "ofry-assets",
    expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
  },
};
