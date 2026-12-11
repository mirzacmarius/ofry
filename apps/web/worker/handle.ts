/*
 * The Worker beside the site's files (index.ts is its entry). Cloudflare serves a file whenever
 * the address names one, and the app's HTML to a browser opening any other address (a request
 * marked `Sec-Fetch-Mode: navigate`), both without running this. What is left comes here:
 * search engines and link previews asking for a page, and requests for files that do not exist.
 *
 * Search engines and link previews (a link pasted in WhatsApp, Facebook, Slack) do not run the
 * app's script, so for them a listing's, a seller's or a search page's <head> is filled in by
 * Convex (packages/backend/convex/seo.ts): title, price, description and photo, and a real 404
 * once a listing is gone. Also here: /sitemap.xml, and a 404 in place of the app's HTML for a
 * file that does not exist.
 *
 * Whatever goes wrong, the answer is the app's HTML as it is: this never stands between a
 * visitor and the site. Requests that reach it count towards the Workers plan's daily
 * allowance; people's visits do not, which is why no address is routed here first.
 */

export type Env = {
  /** The site's files, with the single-page fallback (Cloudflare's assets binding). */
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Address of the Convex deployment's HTTP actions (the same value the app is built with). */
  VITE_CONVEX_SITE_URL?: string;
};

type Ask = (url: string, init?: RequestInit) => Promise<Response>;

/** Search engines, link previews and other programs that read the HTML without running it. */
const CRAWLER =
  /bot|crawl|spider|slurp|facebookexternalhit|facebot|meta-external|whatsapp|viber|preview|embedly|iframely|vkshare|mastodon|ia_archiver|google-inspectiontool|googleother/i;
/** Send this header to see what crawlers get: `curl -H "x-crawler-view: 1" https://…/listing/…`. */
export const CRAWLER_VIEW = "x-crawler-view";
/** Pages with something of their own to say: search, a listing, a seller. The home page is a file. */
const DESCRIBED = /^\/(?:search|listing\/[^/]+|seller\/[^/]+)$/;
/** A path that names a file. */
const FILE = /\.[a-z0-9]{1,10}$/i;
/** The part of index.html's <head> that describes the page (the default title and description). */
const HEAD = /<!--head-->[\s\S]*?<!--\/head-->/;
/** Convex gets this long to answer before the page goes out as it is. */
const PATIENCE_MS = 4000;

const text = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...headers } });

/** /sitemap.xml: written by Convex, with every address on the origin the request came to. */
async function sitemap(url: URL, env: Env, ask: Ask) {
  const later = () => text("The sitemap is not available right now.\n", 503, { "Retry-After": "600" });
  if (!env.VITE_CONVEX_SITE_URL) return later();
  try {
    const answer = await ask(`${env.VITE_CONVEX_SITE_URL}/seo/sitemap?origin=${encodeURIComponent(url.origin)}`);
    if (!answer.ok) return later();
    return new Response(answer.body, {
      headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
    });
  } catch {
    return later();
  }
}

/** A file: itself, or 404 when the single-page fallback answered for a file that is not there. */
async function file(request: Request, url: URL, env: Env) {
  const response = await env.ASSETS.fetch(request);
  const fallback =
    response.ok &&
    (response.headers.get("Content-Type") ?? "").includes("text/html") &&
    !/\.html?$/i.test(url.pathname);
  return fallback ? text("Not found\n", 404, { "Cache-Control": "no-store" }) : response;
}

/** The page with its <head> from Convex; the page as it is when Convex has nothing or does not answer. */
async function described(request: Request, url: URL, env: Env, ask: Ask) {
  if (!env.VITE_CONVEX_SITE_URL) return env.ASSETS.fetch(request);
  try {
    const query = new URLSearchParams({ path: url.pathname, search: url.search, origin: url.origin });
    const [shell, answer] = await Promise.all([
      // The app's HTML, asked for afresh so that a "not modified" answer cannot come back empty.
      env.ASSETS.fetch(new Request(new URL("/", url).href)),
      ask(`${env.VITE_CONVEX_SITE_URL}/seo/head?${query.toString()}`, { signal: AbortSignal.timeout(PATIENCE_MS) }),
    ]);
    if (!shell.ok || !answer.ok) return await env.ASSETS.fetch(request);
    const page = (await answer.json()) as { status: number; head: string } | null;
    const html = await shell.text();
    if (!page || !HEAD.test(html)) return await env.ASSETS.fetch(request);
    // A function, so that "$" in a listing's text is not read as a replacement pattern.
    return new Response(
      html.replace(HEAD, () => page.head),
      {
        status: page.status === 404 ? 404 : 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Vary: "User-Agent" },
      },
    );
  } catch {
    return env.ASSETS.fetch(request);
  }
}

export function handle(request: Request, env: Env, ask: Ask = (url, init) => fetch(url, init)): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return env.ASSETS.fetch(request);
  const url = new URL(request.url);
  if (url.pathname === "/sitemap.xml") return sitemap(url, env, ask);
  if (FILE.test(url.pathname)) return file(request, url, env);
  const crawler = request.headers.has(CRAWLER_VIEW) || CRAWLER.test(request.headers.get("User-Agent") ?? "");
  if (!crawler || !DESCRIBED.test(url.pathname)) return env.ASSETS.fetch(request);
  return described(request, url, env, ask);
}
