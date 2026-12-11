/**
 * What search engines and link previews get: a page's <head> and the sitemap (convex/seo.ts,
 * lib/seo.ts), and the web app's Worker that serves them (apps/web/worker). Each test names
 * the bug it catches.
 */
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";

import { CRAWLER_VIEW, handle } from "../../../apps/web/worker/handle";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

type Identity = { subject: string; name?: string };
type AuthCtx = { auth: { getUserIdentity(): Promise<Identity | null> } };

void mock.module("../convex/auth", () => ({
  authComponent: {
    async safeGetAuthUser(ctx: AuthCtx) {
      const identity = await ctx.auth.getUserIdentity();
      return identity
        ? { _id: identity.subject, name: identity.name ?? "", email: `${identity.subject}@ofry.test` }
        : null;
    },
    // http.ts adds Better Auth's routes; these tests only call the others.
    registerRoutes() {},
  },
  createAuth() {},
}));

const convexDir = new URL("../convex/", import.meta.url);
const modules = Object.fromEntries(
  readdirSync(convexDir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|js)$/.test(file) && !file.endsWith(".d.ts"))
    .map((file) => [`../convex/${file}`, () => import(new URL(file, convexDir).href)]),
);

const ORIGIN = "https://ofry.test";
const CONVEX = "https://ofry.convex.test";
const CAR = {
  title: "Toyota Corolla hibrid",
  description: "Mașină îngrijită, ținută în garaj.",
  price: 99500,
  negotiable: true,
  category: "auto",
  subcategory: "autoturisme",
  condition: "used" as const,
  county: "Iași",
  city: "Iași",
  images: [] as Id<"_storage">[],
};

function setup() {
  const t = convexTest(schema, modules);
  return { t, ana: t.withIdentity({ subject: "user-ana", name: "Ana" }) };
}
type T = ReturnType<typeof setup>["t"];

const head = async (t: T, path: string, search = "") =>
  await t.query(internal.seo.page, { path, search, origin: ORIGIN });

afterEach(() => {
  Reflect.deleteProperty(process.env, "SITE_URL");
});

describe("a page's head", () => {
  test("a listing is described by its title, price, place, photo and address", async () => {
    // Bug: every address answers with the same title and no description, so a shared listing shows as a bare link.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, CAR);
    const photo = await t.run(async (ctx) => {
      const image = await ctx.storage.store(new Blob(["photo"]));
      await ctx.db.patch(id, { images: [image] });
      return await ctx.storage.getUrl(image);
    });
    const page = await head(t, `/listing/${id}`);
    expect(page?.status).toBe(200);
    expect(page?.head).toContain("<title>Toyota Corolla hibrid · 99.500 lei · Iași | Ofry</title>");
    expect(page?.head).toContain('content="99.500 lei · Iași. Mașină îngrijită, ținută în garaj."');
    expect(page?.head).toContain(`<meta property="og:image" content="${photo}">`);
    expect(page?.head).toContain(`<link rel="canonical" href="${ORIGIN}/listing/${id}">`);
  });

  test("a listing tells search engines its price and that it is for sale", async () => {
    // Bug: without the product data, a search result cannot show the price next to the listing.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, CAR);
    const json = /<script type="application\/ld\+json">(.*)<\/script>/.exec(
      (await head(t, `/listing/${id}`))?.head ?? "",
    );
    expect(JSON.parse(json?.[1] ?? "null")).toMatchObject({
      "@type": "Product",
      name: CAR.title,
      offers: {
        price: 99500,
        priceCurrency: "RON",
        availability: "https://schema.org/InStock",
        itemCondition: "https://schema.org/UsedCondition",
        url: `${ORIGIN}/listing/${id}`,
      },
    });
  });

  test("a listing that is gone answers 404 and asks not to be listed", async () => {
    // Bug: a deleted or expired listing answers 200 with the app's shell, so search engines keep it for good.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, CAR);
    await ana.mutation(api.listings.setStatus, { id, status: "inactive" });
    const expired = await head(t, `/listing/${id}`);
    const unknown = await head(t, "/listing/not-a-listing");
    expect(expired?.status).toBe(404);
    expect(expired?.head).toContain('<meta name="robots" content="noindex">');
    expect(expired?.head).not.toContain("canonical");
    expect(expired?.head).not.toContain(CAR.title);
    expect(unknown?.status).toBe(404);
  });

  test("a sold listing still opens for whoever has the link, and leaves the search results", async () => {
    // Bug: sold cars stay in Google as if they were for sale.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, CAR);
    await ana.mutation(api.listings.setStatus, { id, status: "sold" });
    const page = await head(t, `/listing/${id}`);
    expect(page?.status).toBe(200);
    expect(page?.head).toContain('<meta name="robots" content="noindex">');
    expect(page?.head).toContain('content="Vândut. 99.500 lei');
    expect(page?.head).toContain("https://schema.org/SoldOut");
  });

  test("what a seller types cannot leave its tag", async () => {
    // Bug: a title holding "</title><script>" would run a script in the page served to crawlers and previews.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, {
      ...CAR,
      title: 'Canapea </title><script>alert("x")</script>',
      description: 'Stare bună </script><script>alert("y")</script> "ca nouă" & curată',
    });
    const page = await head(t, `/listing/${id}`);
    expect(page?.head).not.toContain("<script>alert");
    expect(page?.head).not.toContain("</title><script>");
    expect(page?.head.match(/<\/script>/g)).toHaveLength(1);
    expect(page?.head).toContain("&quot;ca nouă&quot; &amp; curată");
  });

  test("a category in a county is a page of its own; a typed search or a price filter is not", async () => {
    // Bug: every filter combination gets listed as a separate page, or none of the category pages do.
    const { t } = setup();
    const landing = await head(t, "/search", "?county=Ia%C8%99i&subcategory=autoturisme&category=auto");
    const typed = await head(t, "/search", "?q=corolla&category=auto");
    const filtered = await head(t, "/search", "?category=auto&maxPrice=5000");
    expect(landing?.head).toContain("<title>Autoturisme în Iași | Ofry</title>");
    expect(landing?.head).toContain(
      `<link rel="canonical" href="${ORIGIN}/search?category=auto&amp;subcategory=autoturisme&amp;county=Ia%C8%99i">`,
    );
    expect(landing?.head).not.toContain("noindex");
    expect(typed?.head).toContain("noindex");
    expect(filtered?.head).toContain("noindex");
  });

  test("a category or county that does not exist is not listed", async () => {
    // Bug: /search?category=anything becomes an endless supply of empty pages for search engines.
    const { t } = setup();
    const page = await head(t, "/search", "?category=nu-exista");
    expect(page?.head).toContain("noindex");
    expect(page?.head).toContain("<title>Toate anunțurile | Ofry</title>");
    expect(page?.head).toContain(`<link rel="canonical" href="${ORIGIN}/search">`);
  });

  test("a seller's page names them and counts their active listings", async () => {
    // Bug: a seller's page shared in a chat shows only the site's name.
    const { t, ana } = setup();
    await ana.mutation(api.listings.create, CAR);
    const sold = await ana.mutation(api.listings.create, { ...CAR, title: "Dacia Logan" });
    await ana.mutation(api.listings.setStatus, { id: sold, status: "sold" });
    const page = await head(t, "/seller/user-ana");
    expect(page?.head).toContain("<title>Ana: anunțuri pe Ofry</title>");
    expect(page?.head).toContain('content="Ana are un anunț activ pe Ofry."');
    expect(page?.head).toContain('<meta property="og:type" content="profile">');
    expect((await head(t, "/seller/nobody"))?.status).toBe(404);
  });

  test("pages with nothing of their own keep the app's head", async () => {
    // Bug: /account or /messages/… answered as if they were public pages, or as a 404.
    const { t } = setup();
    expect(await head(t, "/account")).toBeNull();
    expect(await head(t, "/listing/a/b")).toBeNull();
    expect(await head(t, "/")).toBeNull();
  });

  test("links use the site's own address once it is set, whatever address was visited", async () => {
    // Bug: after the move to its own domain, pages still name the workers.dev address as the one to keep.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, CAR);
    const ask = (origin: string) =>
      t
        .fetch(`/seo/head?path=/listing/${id}&origin=${encodeURIComponent(origin)}`)
        .then((r) => r.json() as Promise<{ head: string }>);
    expect((await ask("https://old.workers.test")).head).toContain(`href="https://old.workers.test/listing/${id}"`);
    process.env.SITE_URL = "https://ofry.ro/";
    expect((await ask("https://old.workers.test")).head).toContain(`href="https://ofry.ro/listing/${id}"`);
    expect((await ask("file:///etc/hosts")).head).toContain(`href="https://ofry.ro/listing/${id}"`);
  });
});

describe("the sitemap", () => {
  test("lists the active listings and the category pages, on the site's address", async () => {
    // Bug: /sitemap.xml answers with the app's HTML, so search engines find listings only by following links.
    const { t, ana } = setup();
    const active = await ana.mutation(api.listings.create, CAR);
    const sold = await ana.mutation(api.listings.create, { ...CAR, title: "Dacia Logan" });
    await ana.mutation(api.listings.setStatus, { id: sold, status: "sold" });
    const response = await t.fetch(`/seo/sitemap?origin=${encodeURIComponent(ORIGIN)}`);
    const xml = await response.text();
    expect(response.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    expect(xml).toMatch(new RegExp(`<loc>${ORIGIN}/listing/${active}</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`));
    expect(xml).not.toContain(sold);
    expect(xml).toContain(`<loc>${ORIGIN}/search?category=auto&amp;subcategory=autoturisme</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/</loc>`);
  });

  test("refuses to guess the site's address", async () => {
    // Bug: a sitemap of addresses without a host, which search engines reject whole.
    const { t } = setup();
    expect((await t.fetch("/seo/sitemap")).status).toBe(400);
  });
});

/** The site's files as Cloudflare serves them: a file, or the app's HTML for any other path. */
async function site(t?: T) {
  const shell = await Bun.file(new URL("../../../apps/web/index.html", import.meta.url)).text();
  const files = new Map([["/logo.png", { body: "png", type: "image/png" }]]);
  const served: string[] = [];
  const asked: string[] = [];
  const env = {
    ASSETS: {
      fetch(request: Request) {
        const { pathname } = new URL(request.url);
        served.push(pathname);
        const file = files.get(pathname);
        return Promise.resolve(
          new Response(file?.body ?? shell, {
            headers: { "Content-Type": file?.type ?? "text/html; charset=utf-8" },
          }),
        );
      },
    },
    VITE_CONVEX_SITE_URL: CONVEX,
  };
  /** Convex's HTTP actions, or nothing listening there. */
  const ask = (url: string) => {
    asked.push(url);
    return t ? t.fetch(url.slice(CONVEX.length)) : Promise.reject(new Error("Convex is down"));
  };
  const get = (path: string, headers: Record<string, string> = {}) =>
    handle(new Request(`${ORIGIN}${path}`, { headers }), env, ask);
  return { shell, served, asked, get };
}

const GOOGLE = { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" };
const WHATSAPP = { "User-Agent": "WhatsApp/2.23.20.0" };
const PHONE = {
  "User-Agent":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};

describe("the Worker in front of the site", () => {
  test("a search engine and a link preview get the listing's own head in the app's HTML", async () => {
    // Bug: crawlers do not run the app, so they see the default title on every listing.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, CAR);
    const { get } = await site(t);
    const google = await get(`/listing/${id}`, GOOGLE);
    const html = await google.text();
    expect(google.status).toBe(200);
    expect(html).toContain("<title>Toyota Corolla hibrid · 99.500 lei · Iași | Ofry</title>");
    expect(html).not.toContain("<title>Ofry: anunțuri gratuite din toată România</title>");
    expect(html).toContain('<div id="app"></div>');
    expect(await (await get(`/listing/${id}`, WHATSAPP)).text()).toContain(`${ORIGIN}/listing/${id}`);
  });

  test("a listing that is gone is a 404 for a search engine", async () => {
    // Bug: the app's shell answers 200 for any address, so nothing ever leaves the index.
    const { t } = setup();
    const { get } = await site(t);
    const response = await get("/listing/not-a-listing", GOOGLE);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('<meta name="robots" content="noindex">');
  });

  test("a person gets the file as it is, without waiting for Convex", async () => {
    // Bug: every visit to a listing waits for a second request before the page starts to load.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, CAR);
    const { get, shell, asked, served } = await site(t);
    const response = await get(`/listing/${id}`, PHONE);
    expect(await response.text()).toBe(shell);
    expect(asked).toEqual([]);
    expect(served).toEqual([`/listing/${id}`]);
  });

  test("the header shows a person what crawlers get", async () => {
    // Bug: no way to check a page's preview without pretending to be a crawler.
    const { t } = setup();
    const { get } = await site(t);
    const html = await (await get("/search?category=auto", { ...PHONE, [CRAWLER_VIEW]: "1" })).text();
    expect(html).toContain("<title>Auto, moto și ambarcațiuni | Ofry</title>");
  });

  test("when Convex does not answer, a crawler still gets the page", async () => {
    // Bug: an outage of the backend turns every crawled page into an error, and listings drop out of search.
    const { get, shell, asked } = await site();
    const response = await get("/listing/abc", GOOGLE);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(shell);
    expect(asked).toHaveLength(1);
  });

  test("pages with nothing of their own are not asked about", async () => {
    // Bug: a crawler on /help or the home page costs a request to Convex that can only answer "nothing".
    const { get, shell, asked } = await site();
    expect(await (await get("/help", GOOGLE)).text()).toBe(shell);
    expect(await (await get("/", GOOGLE)).text()).toBe(shell);
    expect(asked).toEqual([]);
  });

  test("the sitemap is Convex's, with addresses on the site that was asked", async () => {
    // Bug: /sitemap.xml answers with the app's HTML.
    const { t } = setup();
    const { get } = await site(t);
    const sitemap = await get("/sitemap.xml");
    expect(sitemap.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    expect(await sitemap.text()).toContain(`<loc>${ORIGIN}/search?category=auto</loc>`);
  });

  test("the sitemap asks to be tried again later when Convex is down", async () => {
    // Bug: an empty or HTML sitemap during an outage tells search engines the site has no pages.
    const { get } = await site();
    const response = await get("/sitemap.xml");
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("600");
  });

  test("a file that does not exist is a 404, not the app's HTML", async () => {
    // Bug: a script from an old version of the site answers 200 with HTML, which a browser then caches as the script.
    const { get } = await site();
    const missing = await get("/assets/old-chunk-abc123.js");
    const image = await get("/logo.png");
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("Not found\n");
    expect(image.status).toBe(200);
    expect(await image.text()).toBe("png");
  });

  test("anything but reading goes to the files untouched", async () => {
    // Bug: a POST to a listing's address answered with a crawler's page.
    const { served } = await site();
    const { get: _get, ...rest } = await site();
    const response = await handle(
      new Request(`${ORIGIN}/listing/abc`, { method: "POST", headers: GOOGLE }),
      {
        ASSETS: {
          fetch() {
            rest.served.push("post");
            return Promise.resolve(new Response(null, { status: 405 }));
          },
        },
      },
      () => Promise.reject(new Error("No request expected.")),
    );
    expect(response.status).toBe(405);
    expect(rest.served).toEqual(["post"]);
    expect(served).toEqual([]);
  });
});
