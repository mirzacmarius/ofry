import type { Plugin, Rolldown } from "vite";

import { HOME_LATEST_LIMIT, SEARCH_PAGE_SIZE } from "./src/lib/first-view-queries.ts";

/*
 * The first view of the public pages starts with the HTML instead of after the app's script.
 * A small script in index.html, before the app's:
 * - preloads the current page's own chunks, which the app would only ask for once it runs, and
 *   Better Auth's for a visitor who may be signed in (src/lib/auth.tsx, same test);
 * - asks Convex over HTTP for the data the page shows first (src/lib/first-view-queries.ts), and
 *   preloads the photo that is the page's largest paint as soon as the answer names it.
 * The page shows that answer until its live query arrives (src/lib/first-view.ts). A signed-in
 * visitor's listing page waits for the live query, since it differs for its owner.
 */

const SPLIT = "?tsr-split=component";

/** Route file (under src/routes, no extension) of each page the script knows. */
const PAGES = { home: "index", search: "search", listing: "listing.$id", seller: "seller.$id" } as const;
/** Better Auth's provider, which only visitors who may be signed in load (src/lib/auth.tsx). */
const AUTH = "/src/lib/auth-provider.tsx";

/** The JavaScript files a route's chunk needs beyond what index.html already loads. */
function routeFiles(bundle: Rolldown.OutputBundle, html: string) {
  const shell = new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]));
  const closure = (file: string, into: Set<string>) => {
    if (into.has(file) || shell.has(file)) return;
    const chunk = bundle[file] as Rolldown.OutputBundle[string] | undefined;
    if (chunk?.type !== "chunk") return;
    into.add(file);
    for (const dep of chunk.imports) closure(dep, into);
  };
  const out: Record<string, string[]> = {};
  const ends = {
    ...Object.fromEntries(Object.entries(PAGES).map(([page, route]) => [page, `/src/routes/${route}.tsx${SPLIT}`])),
    auth: AUTH,
  };
  for (const [key, end] of Object.entries(ends)) {
    const chunk = Object.values(bundle).find((c) => c.type === "chunk" && (c.facadeModuleId ?? "").endsWith(end));
    if (!chunk) continue;
    const files = new Set<string>();
    closure(chunk.fileName, files);
    out[key] = [...files].map((f) => `/${f}`);
  }
  return out;
}

/** The script, as small as it can be read. `convex` is the deployment's address. */
export function firstViewScript(convex: string, files: Record<string, string[]>) {
  return `(function(){
var d=document,p=location.pathname,s=location.search,F=${JSON.stringify(files)};
function l(r,h,i){var e=d.createElement("link");e.rel=r;e.href=h;if(i){e.as="image";e.fetchPriority="high"}d.head.appendChild(e)}
var page=p==="/"?"home":p==="/search"?"search":/^\\/listing\\/[^/]+$/.test(p)?"listing":/^\\/seller\\/[^/]+$/.test(p)?"seller":"";
var signedIn=/[?&]ott=/.test(s);try{signedIn=signedIn||/session_token/.test(localStorage.getItem("better-auth_cookie")||"")}catch(e){}
(F[page]||[]).concat(signedIn?F.auth||[]:[]).forEach(function(f){l("modulepreload",f)});
var a=null,photo;
if(page==="home"){a=["listings:latest",{limit:${HOME_LATEST_LIMIT}}];photo=function(v){return v[0]&&v[0].imageUrl}}
else if(page==="search"&&!s){a=["listings:search",{paginationOpts:{numItems:${SEARCH_PAGE_SIZE},cursor:null}}];photo=function(v){return v.page[0]&&v.page[0].imageUrl}}
else if(page==="listing"&&!signedIn){a=["listings:get",{id:decodeURIComponent(p.slice(9))}];photo=function(v){return v&&v.images[0]&&v.images[0].url}}
if(!a)return;
var w=window.__ofryFirstView={page:page,path:p+s};
fetch(${JSON.stringify(convex)}+"/api/query",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({path:a[0],args:a[1],format:"json"})})
.then(function(r){return r.json()}).then(function(j){if(j.status!=="success")return;var u=photo(j.value);if(u)l("preload",u,1);w.value=j.value;dispatchEvent(new Event("ofry:first-view"))})
.catch(function(){});
})();`;
}

/** Adds the script and a connection hint for Convex to the built index.html. */
export function firstView(): Plugin {
  let convex = "";
  return {
    name: "ofry:first-view",
    apply: "build",
    configResolved(config) {
      convex = String(config.env.VITE_CONVEX_URL ?? "").replace(/\/+$/, "");
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (!ctx.bundle || !convex) return html;
        const script = firstViewScript(convex, routeFiles(ctx.bundle, html));
        // After <meta charset> and the viewport, which browsers want in the first 1024 bytes
        // (Lighthouse's charset audit), and before the stylesheet, which an inline script
        // after it would wait for.
        const anchor = /<meta name="viewport"[^>]*>/.exec(html);
        if (!anchor || /<link rel="stylesheet"/.test(html.slice(0, anchor.index))) {
          throw new Error("first-view: index.html needs its viewport <meta> before any stylesheet");
        }
        const end = anchor.index + anchor[0].length;
        const out = `${html.slice(0, end)}\n    <link rel="preconnect" href="${convex}">\n    <script>${script}</script>${html.slice(end)}`;
        if (!/<meta charset/i.test(out.slice(0, 1024)))
          throw new Error("first-view: <meta charset> must stay in index.html's first 1024 bytes");
        return out;
      },
    },
  };
}
