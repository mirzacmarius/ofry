// Page byte budgets, checked at the end of every `vite build` (locally, in CI and in the deploy build).
//
// For each page it sums the Brotli size of what a cold first visit downloads: the shell that
// index.html loads, plus the page's split route chunk, its parent layouts and their static imports.
// A change in a budget is Marius's decision, recorded with its reason, in its own pull request.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

import type { Plugin } from "vite";

/** Brotli kB (1 kB = 1,000 bytes). Set on 9 December 2026 at that day's sizes, to stop growth. */
export const BUDGETS = {
  /** Script for a cold first visit to a page: shell + the page's own code. Largest today: 238.2 (/design). */
  coldScript: 240,
  /** Script a page adds beyond the shell, layouts included. Largest today: 34.8 (/design). */
  pageScript: 35,
  /** Stylesheets a first visit downloads. Today: 18.3, one sheet for every page. */
  firstViewCss: 19,
};

const SPLIT = "?tsr-split=component";

type Chunk = { fileName: string; imports: string[]; css: string[] };
export type PageSize = { page: string; coldScript: number; pageScript: number; firstViewCss: number };

const kB = (bytes: number) => Math.round(bytes / 100) / 10;

/** Route file (relative to src/routes, no extension) to the address it serves. */
export function pageOf(route: string) {
  const parts = route
    .split("/")
    .flatMap((p) => p.split("."))
    .filter((p) => p !== "index" && p !== "route" && !p.startsWith("_"));
  return "/" + parts.join("/");
}

/** Layout route files that wrap a route file, e.g. `_auth/messages.$id` → `_auth/route`, `_auth/messages`. */
export function layoutsOf(route: string, known: Set<string>) {
  const dirs = route.split("/");
  const name = dirs.pop() ?? "";
  const out: string[] = [];
  for (let i = 1; i <= dirs.length; i++) out.push([...dirs.slice(0, i), "route"].join("/"));
  const segments = name.split(".");
  for (let i = 1; i < segments.length; i++) out.push([...dirs, segments.slice(0, i).join(".")].join("/"));
  return out.filter((r) => r !== route && known.has(r));
}

export function measure(
  outDir: string,
  chunks: Map<string, Chunk>,
  routes: Map<string, string>,
): { shell: number; pages: PageSize[] } {
  const sizes = new Map<string, number>();
  const brotli = (file: string) => {
    let size = sizes.get(file);
    if (size === undefined) {
      const body = fs.readFileSync(path.join(outDir, file));
      size = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
      sizes.set(file, size);
    }
    return size;
  };
  const closure = (file: string, into: Set<string>) => {
    if (into.has(file)) return;
    into.add(file);
    const chunk = chunks.get(file);
    if (!chunk) return;
    for (const css of chunk.css) into.add(css);
    for (const dep of chunk.imports) closure(dep, into);
  };
  const sum = (files: Set<string>, ext: string) =>
    [...files].filter((f) => f.endsWith(ext)).reduce((n, f) => n + brotli(f), 0);

  // The shell is exactly what index.html asks for.
  const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
  const shellFiles = new Set<string>();
  for (const [, href] of html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g))
    if (href) closure(href, shellFiles);
  const shellScript = sum(shellFiles, ".js");
  const shellCss = sum(shellFiles, ".css");

  const known = new Set(routes.keys());
  const pages: PageSize[] = [];
  for (const [route, file] of routes) {
    if (route.endsWith("/route") || [...known].some((r) => layoutsOf(r, known).includes(route))) continue; // layouts are counted with their pages
    const files = new Set(shellFiles);
    for (const layout of layoutsOf(route, known)) closure(routes.get(layout) ?? "", files);
    closure(file, files);
    const coldScript = sum(files, ".js");
    pages.push({
      page: pageOf(route),
      coldScript: kB(coldScript),
      pageScript: kB(coldScript - shellScript),
      firstViewCss: kB(sum(files, ".css")),
    });
  }
  pages.sort((a, b) => b.coldScript - a.coldScript);
  return { shell: kB(shellScript + shellCss), pages };
}

export function overBudget(pages: PageSize[]) {
  const why = {
    coldScript: "every byte here is downloaded and parsed before the page shows anything on a phone",
    pageScript: "a page's own code should stay small; heavy parts load when the visitor reaches for them",
    firstViewCss: "all of it blocks the first paint",
  } as const;
  const lines: string[] = [];
  for (const p of pages)
    for (const key of ["coldScript", "pageScript", "firstViewCss"] as const)
      if (p[key] > BUDGETS[key])
        lines.push(`${p.page}: ${key} ${p[key]} kB is over the ${BUDGETS[key]} kB budget (${why[key]}).`);
  return lines;
}

/** Fails the build, naming the page, when a page goes over a budget. */
export function budgets(): Plugin {
  const chunks = new Map<string, Chunk>();
  const routes = new Map<string, string>();
  let outDir: string | undefined;
  return {
    name: "ofry:budgets",
    apply: "build",
    enforce: "post",
    writeBundle(options, bundle) {
      // Only the browser build writes index.html; any other build (a worker, the service worker) is skipped.
      if (!options.dir || !("index.html" in bundle)) return;
      outDir = options.dir;
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk") continue;
        chunks.set(item.fileName, {
          fileName: item.fileName,
          imports: item.imports,
          css: [...(item.viteMetadata?.importedCss ?? [])],
        });
        const id = item.facadeModuleId ?? "";
        const at = id.indexOf("/src/routes/");
        if (at >= 0 && id.endsWith(SPLIT))
          routes.set(id.slice(at + "/src/routes/".length, -SPLIT.length).replace(/\.tsx?$/, ""), item.fileName);
      }
    },
    closeBundle() {
      if (!outDir || routes.size === 0) return;
      const { shell, pages } = measure(outDir, chunks, routes);
      if (pages.length === 0) return;
      const first = pages[0];
      const top = pages.reduce((a, b) => (b.pageScript > a.pageScript ? b : a));
      console.log(
        `budgets (Brotli kB): shell ${shell}; cold script max ${first.coldScript} (${first.page}) of ${BUDGETS.coldScript}; ` +
          `page script max ${top.pageScript} (${top.page}) of ${BUDGETS.pageScript}; first-view CSS ${first.firstViewCss} of ${BUDGETS.firstViewCss}`,
      );
      if (process.env.BUDGETS_TABLE)
        for (const p of pages) console.log(`  ${p.page}\t${p.coldScript}\t${p.pageScript}\t${p.firstViewCss}`);
      const over = overBudget(pages);
      if (over.length)
        throw new Error(
          `Page budget exceeded:\n${over.join("\n")}\n` +
            "Load what the first paint does not show on intent (hover, focus, press), or move it out of the shell. " +
            "Raising a budget is Marius's decision: ask, record the reason in apps/web/budgets.ts, and change it in its own pull request.",
        );
    },
  };
}
