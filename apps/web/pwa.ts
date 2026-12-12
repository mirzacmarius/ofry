import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";

import type { Plugin } from "vite";
import type { VitePWAOptions } from "vite-plugin-pwa";

import { pushWorker, type WorkerScope } from "./push-worker.ts";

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

/**
 * Fails the build when the service worker it wrote would wait for every tab to close before it
 * replaces the previous one: until then the previous shell is served, and the route files it asks
 * for are gone after a deploy ("Something went wrong" on any page not opened before).
 */
export function workerTakesOver(): Plugin {
  return {
    name: "ofry-pwa-worker-takes-over",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    closeBundle: {
      // After the PWA plugin, which writes sw.js in its own closeBundle.
      sequential: true,
      order: "post",
      handler() {
        const { root, build } = this.environment.config;
        const file = resolve(root, build.outDir, "sw.js");
        const worker = existsSync(file) ? readFileSync(file, "utf8") : "";
        if (
          !worker.includes("self.skipWaiting()") ||
          !worker.includes("clientsClaim()") ||
          worker.includes("SKIP_WAITING")
        ) {
          this.error(
            `${file} must call skipWaiting() and clientsClaim() on its own: set workbox.skipWaiting and workbox.clientsClaim in vite.config.ts.`,
          );
        }
      },
    },
  };
}

/** The file with the service worker's part of web push (push-worker.ts), loaded by sw.js. */
export const PUSH_WORKER = "push-sw.js";

const pushWorkerSource = `(${pushWorker.toString()})(self);\n`;

type Shown = { title: string; options: Record<string, unknown> };

/**
 * Runs the text of push-sw.js as a browser would, in a scope of our own, and answers what a
 * push showed and what a press on that notification opened.
 */
async function tryPushWorker(source: string, pushed: unknown, hasWindow = false) {
  const work: Promise<unknown>[] = [];
  const listeners = new Map<string, (event: object) => void>();
  const shown: Shown[] = [];
  const opened: string[] = [];
  const window = {
    focus: () => Promise.resolve(),
    navigate(url: string) {
      opened.push(`the open window: ${url}`);
      return Promise.resolve();
    },
  };
  const self = {
    location: { origin: "https://ofry.test" },
    registration: {
      showNotification(title: string, options: Record<string, unknown>) {
        shown.push({ title, options });
        return Promise.resolve();
      },
    },
    clients: {
      matchAll: () => Promise.resolve(hasWindow ? [window] : []),
      openWindow(url: string) {
        opened.push(`a new window: ${url}`);
        return Promise.resolve();
      },
    },
    addEventListener: (type: string, listener: (event: object) => void) => listeners.set(type, listener),
  } satisfies Record<keyof WorkerScope, unknown>;
  const waitUntil = (promise: Promise<unknown>) => work.push(promise);
  runInNewContext(source, { self, URL });
  listeners.get("push")?.({ data: { json: () => pushed }, waitUntil });
  await Promise.all(work);
  listeners.get("notificationclick")?.({
    notification: { close() {}, data: shown.at(0)?.options.data },
    waitUntil,
  });
  await Promise.all(work);
  return { shown, opened };
}

/**
 * Writes push-sw.js, and fails the build when the service worker would not show the
 * notifications the server sends: the browser then shows its own "this site was updated in the
 * background" for each, and Safari withdraws the permission after a few of those.
 */
export function pushWorkerFile(): Plugin {
  return {
    name: "ofry-pwa-push-worker",
    applyToEnvironment: (environment) => environment.name === "client",
    // The dev server's service worker loads the file too.
    configureServer(server) {
      server.middlewares.use(`/${PUSH_WORKER}`, (_request, response) => {
        response.setHeader("Content-Type", "text/javascript");
        response.end(pushWorkerSource);
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: PUSH_WORKER, source: pushWorkerSource });
    },
    closeBundle: {
      // After the PWA plugin, which writes sw.js in its own closeBundle.
      sequential: true,
      order: "post",
      async handler() {
        if (this.environment.config.command !== "build") return;
        const { root, build } = this.environment.config;
        const file = (name: string) => resolve(root, build.outDir, name);
        const read = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), "utf8") : "");
        if (!read("sw.js").includes(`importScripts("${PUSH_WORKER}")`)) {
          this.error(`sw.js must load ${PUSH_WORKER}: set workbox.importScripts in vite.config.ts.`);
        }
        const source = read(PUSH_WORKER);
        const message = { title: "Ana", body: "Salut", path: "/messages/1", tag: "chat:1" };
        const ours = await tryPushWorker(source, message);
        const withWindow = await tryPushWorker(source, message, true);
        const theirs = await tryPushWorker(source, { path: "https://example.com/x" });
        const told = ours.shown.at(0);
        if (
          told?.title !== "Ana" ||
          told.options.body !== "Salut" ||
          told.options.tag !== "chat:1" ||
          ours.opened.join("") !== "a new window: https://ofry.test/messages/1" ||
          withWindow.opened.join("") !== "the open window: https://ofry.test/messages/1" ||
          theirs.shown.at(0)?.title !== "Ofry" ||
          theirs.opened.join("") !== "a new window: https://ofry.test/"
        ) {
          this.error(
            `${PUSH_WORKER} must show each push as a notification and open only pages of this site (push-worker.ts): ${JSON.stringify({ ours, withWindow, theirs })}`,
          );
        }
        for (const name of [told.options.icon, told.options.badge]) {
          if (typeof name !== "string" || !existsSync(file(name.slice(1)))) {
            this.error(`${PUSH_WORKER} names the picture ${String(name)}, which the build did not write.`);
          }
        }
      },
    },
  };
}
