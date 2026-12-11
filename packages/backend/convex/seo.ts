// Answers the web app's Worker (apps/web/worker), which serves search engines and link
// previews: what goes in a page's <head>, and the sitemap. Only what anyone can already see on
// the site leaves here. The wording is in lib/seo.ts.
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { QueryCtx } from "./_generated/server";
import { httpAction, internalQuery } from "./_generated/server";
import { publicProfile } from "./lib/profile";
import type { Page, SitemapEntry } from "./lib/seo";
import {
  headHtml,
  listingPage,
  missingPage,
  searchPage,
  sellerPage,
  sitemapPages,
  sitemapXml,
  siteOrigin,
} from "./lib/seo";

/** Listings read per query for the sitemap, and how many such pages one sitemap holds (50,000 addresses at most). */
const SITEMAP_PAGE = 500;
const SITEMAP_MAX_PAGES = 90;
/** Photos named in a listing's data for search engines. */
const MAX_PHOTOS = 5;

async function listing(ctx: QueryCtx, raw: string): Promise<Page> {
  const id = ctx.db.normalizeId("listings", raw);
  const found = id ? await ctx.db.get(id) : null;
  // Switched off or expired: as on the site, only its owner still sees it.
  if (!found || found.status === "inactive") return missingPage("Anunțul nu mai este disponibil");
  const photos = await Promise.all(found.images.slice(0, MAX_PHOTOS).map((image) => ctx.storage.getUrl(image)));
  return listingPage(
    found,
    photos.filter((url) => url !== null),
  );
}

async function seller(ctx: QueryCtx, id: string): Promise<Page> {
  const listings = await ctx.db
    .query("listings")
    .withIndex("by_seller", (i) => i.eq("sellerId", id))
    .order("desc")
    .take(100);
  const latest = listings.length > 0 ? listings[0] : null;
  if (!latest) return missingPage("Vânzătorul nu a fost găsit");
  const profile = await publicProfile(ctx, id);
  return sellerPage({
    id,
    name: latest.sellerName,
    active: listings.filter((l) => l.status === "active").length,
    city: profile.city,
    bio: profile.bio,
    avatarUrl: profile.avatarUrl,
  });
}

/**
 * The page at a path of the web app, or null for a path that has nothing of its own to say.
 * The home page is one of those: it is a file, described in apps/web/index.html.
 */
async function describe(ctx: QueryCtx, path: string, params: URLSearchParams): Promise<Page | null> {
  if (path === "/search") return searchPage(params);
  const [, section, name, ...deeper] = path.split("/");
  if (!name || deeper.length > 0) return null;
  let id: string;
  try {
    id = decodeURIComponent(name);
  } catch {
    return null;
  }
  if (section === "listing") return await listing(ctx, id);
  if (section === "seller") return await seller(ctx, id);
  return null;
}

/** The <head> tags of a page and the status to answer with; null when the page keeps the app's own. */
export const page = internalQuery({
  args: { path: v.string(), search: v.string(), origin: v.string() },
  handler: async (ctx, args) => {
    const found = await describe(ctx, args.path, new URLSearchParams(args.search));
    return found ? { status: found.status, head: headHtml(found, args.origin) } : null;
  },
});

/** Active listings for the sitemap, newest first, a page at a time. */
export const sitemapListings = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("listings")
      .withIndex("by_status", (i) => i.eq("status", "active"))
      .order("desc")
      .paginate({ cursor: args.cursor, numItems: SITEMAP_PAGE });
    return {
      entries: result.page.map((l): SitemapEntry => ({
        path: `/listing/${l._id}`,
        modified: l.priceDroppedAt ?? l._creationTime,
      })),
      cursor: result.continueCursor,
      done: result.isDone,
    };
  },
});

/** GET /seo/head?path=/listing/…&search=?…&origin=https://… → `{ status, head }` or `null`, as JSON. */
export const head = httpAction(async (ctx, request) => {
  const params = new URL(request.url).searchParams;
  const answer = await ctx.runQuery(internal.seo.page, {
    path: params.get("path") ?? "/",
    search: params.get("search") ?? "",
    origin: siteOrigin(params.get("origin")),
  });
  return Response.json(answer, { headers: { "Cache-Control": "public, max-age=60" } });
});

/** GET /seo/sitemap?origin=https://… → the sitemap, with every address on that origin. */
export const sitemap = httpAction(async (ctx, request) => {
  const origin = siteOrigin(new URL(request.url).searchParams.get("origin"));
  if (!origin) return new Response("The sitemap needs the site's address: ?origin=https://…\n", { status: 400 });
  const entries = sitemapPages();
  let cursor: string | null = null;
  for (let pages = 0; pages < SITEMAP_MAX_PAGES; pages++) {
    const next: { entries: SitemapEntry[]; cursor: string; done: boolean } = await ctx.runQuery(
      internal.seo.sitemapListings,
      { cursor },
    );
    entries.push(...next.entries);
    if (next.done) break;
    ({ cursor } = next);
  }
  return new Response(sitemapXml(origin, entries), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
});
