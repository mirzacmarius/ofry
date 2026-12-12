import { paginationOptsValidator } from "convex/server";
import type { ObjectType } from "convex/values";
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type QueryCtx } from "./_generated/server";
import { filesOf, toCard } from "./lib/cards";
import { carOf } from "./lib/carMatch";
import {
  DAY_MS,
  formatLei,
  getCategory,
  getSubcategory,
  LISTING_DAYS,
  MAX_IMAGES,
  RENEW_WINDOW_DAYS,
} from "./lib/constants";
import { canonicalCity } from "./lib/localityMatch";
import { isModerator } from "./lib/moderation";
import { notify } from "./lib/notify";
import { priceBand } from "./lib/priceBand";
import { publicProfile } from "./lib/profile";
import { limit } from "./lib/rateLimit";
import { buildSearchText, normalize } from "./lib/searchText";
import { getUser, requireActiveUser, requireUser } from "./lib/session";
import { countView, deleteViews, viewsOf } from "./lib/views";
import { ratingSummary } from "./reviews";
import { listingFields, listingStatus } from "./schema";

const UPLOAD_MAX_AGE_MS = 6 * 60 * 60 * 1000;

const sortValidator = v.union(v.literal("newest"), v.literal("price_asc"), v.literal("price_desc"));

/** Rejects photos that were not uploaded just now (e.g. ids taken from other listings). */
async function checkFreshImages(ctx: QueryCtx, ids: Id<"_storage">[], keep: Id<"_storage">[] = []) {
  for (const id of ids) {
    if (keep.includes(id)) continue;
    const file = await ctx.db.system.get("_storage", id);
    if (!file || !file.contentType?.startsWith("image/") || file._creationTime < Date.now() - UPLOAD_MAX_AGE_MS) {
      throw new ConvexError("O poză nu a putut fi folosită. Încarc-o din nou.");
    }
  }
}

function validate(input: {
  title: string;
  description: string;
  price: number;
  category: string;
  subcategory: string;
  city: string;
  images: Id<"_storage">[];
  thumbs?: (Id<"_storage"> | null)[];
}) {
  const title = input.title.trim();
  if (title.length < 3 || title.length > 100) {
    throw new ConvexError("Titlul trebuie să aibă între 3 și 100 de caractere.");
  }
  if (input.description.trim().length > 5000) {
    throw new ConvexError("Descrierea poate avea cel mult 5000 de caractere.");
  }
  if (!Number.isFinite(input.price) || input.price < 0) {
    throw new ConvexError("Prețul nu este valid.");
  }
  if (!getCategory(input.category) || !getSubcategory(input.category, input.subcategory)) {
    throw new ConvexError("Categoria nu este validă.");
  }
  if (!input.city.trim()) {
    throw new ConvexError("Localitatea este obligatorie.");
  }
  if (input.images.length > MAX_IMAGES) {
    throw new ConvexError(`Poți adăuga cel mult ${MAX_IMAGES} imagini.`);
  }
  if (input.thumbs && input.thumbs.length !== input.images.length) {
    throw new ConvexError("O poză nu a putut fi folosită. Încarc-o din nou.");
  }
}

/**
 * A listing's words as they are stored: trimmed, the town spelled as the list has it
 * (lib/localityMatch.ts), and for a car its make and model (lib/carMatch.ts).
 */
function tidy<T extends ObjectType<typeof listingFields>>(fields: T) {
  return {
    ...fields,
    title: fields.title.trim(),
    description: fields.description.trim(),
    city: canonicalCity(fields.county, fields.city),
    price: Math.round(fields.price),
    ...carOf(fields),
  };
}

const searchArgs = {
  q: v.optional(v.string()),
  category: v.optional(v.string()),
  subcategory: v.optional(v.string()),
  county: v.optional(v.string()),
  condition: v.optional(v.union(v.literal("new"), v.literal("used"))),
  minPrice: v.optional(v.number()),
  maxPrice: v.optional(v.number()),
  // Cars
  minYear: v.optional(v.number()),
  maxYear: v.optional(v.number()),
  maxMileage: v.optional(v.number()),
  fuel: v.optional(v.string()),
  gearbox: v.optional(v.string()),
  // Real estate
  minRooms: v.optional(v.number()),
  minArea: v.optional(v.number()),
  maxArea: v.optional(v.number()),
  // Cars
  make: v.optional(v.string()),
  model: v.optional(v.string()),
  /** A town of `county`. */
  city: v.optional(v.string()),
  sort: v.optional(sortValidator),
};

type SearchArgs = ObjectType<typeof searchArgs>;

/** The filtered listings query behind search and its result count. */
function buildSearch(ctx: QueryCtx, args: SearchArgs) {
  // As `searchText` is stored (lib/searchText.ts): lowercase, without diacritics.
  const q = normalize(args.q ?? "").trim();
  const sort = args.sort ?? "newest";
  const { category, county, minPrice, maxPrice, make, model } = args;

  let base;
  if (q) {
    // Full text search is ordered by relevance.
    base = ctx.db.query("listings").withSearchIndex("search_text", (s) => {
      let f = s.search("searchText", q).eq("status", "active");
      if (category) f = f.eq("category", category);
      if (county) f = f.eq("county", county);
      return f;
    });
  } else if (sort === "newest") {
    // A make is the narrowest of the filters: read only its cars, not the whole category.
    base = (
      make && model
        ? ctx.db
            .query("listings")
            .withIndex("by_status_make_model", (i) => i.eq("status", "active").eq("make", make).eq("model", model))
        : make
          ? ctx.db.query("listings").withIndex("by_status_make", (i) => i.eq("status", "active").eq("make", make))
          : category
            ? ctx.db
                .query("listings")
                .withIndex("by_status_category", (i) => i.eq("status", "active").eq("category", category))
            : ctx.db.query("listings").withIndex("by_status", (i) => i.eq("status", "active"))
    ).order("desc");
  } else {
    const order = sort === "price_asc" ? "asc" : "desc";
    base = (
      category
        ? ctx.db.query("listings").withIndex("by_status_category_price", (i) => {
            const b = i.eq("status", "active").eq("category", category);
            const lo = minPrice !== undefined ? b.gte("price", minPrice) : b;
            return maxPrice !== undefined ? lo.lte("price", maxPrice) : lo;
          })
        : ctx.db.query("listings").withIndex("by_status_price", (i) => {
            const b = i.eq("status", "active");
            const lo = minPrice !== undefined ? b.gte("price", minPrice) : b;
            return maxPrice !== undefined ? lo.lte("price", maxPrice) : lo;
          })
    ).order(order);
  }

  return base.filter((f) => {
    const conds = [];
    // The category again, for the reads above that start from a make.
    if (category && make) conds.push(f.eq(f.field("category"), category));
    if (args.subcategory) conds.push(f.eq(f.field("subcategory"), args.subcategory));
    if (make) conds.push(f.eq(f.field("make"), make));
    if (model) conds.push(f.eq(f.field("model"), model));
    if (args.city) conds.push(f.eq(f.field("city"), args.city));
    if (county && !q) conds.push(f.eq(f.field("county"), county));
    if (args.condition) conds.push(f.eq(f.field("condition"), args.condition));
    if (minPrice !== undefined) conds.push(f.gte(f.field("price"), minPrice));
    if (maxPrice !== undefined) conds.push(f.lte(f.field("price"), maxPrice));
    // Missing values sort below numbers, so a lower bound also drops listings without the field.
    if (args.minYear !== undefined) conds.push(f.gte(f.field("year"), args.minYear));
    if (args.maxYear !== undefined) conds.push(f.and(f.gte(f.field("year"), 0), f.lte(f.field("year"), args.maxYear)));
    if (args.maxMileage !== undefined)
      conds.push(f.and(f.gte(f.field("mileage"), 0), f.lte(f.field("mileage"), args.maxMileage)));
    if (args.fuel) conds.push(f.eq(f.field("fuel"), args.fuel));
    if (args.gearbox) conds.push(f.eq(f.field("gearbox"), args.gearbox));
    if (args.minRooms !== undefined) conds.push(f.gte(f.field("rooms"), args.minRooms));
    if (args.minArea !== undefined) conds.push(f.gte(f.field("area"), args.minArea));
    if (args.maxArea !== undefined) conds.push(f.and(f.gte(f.field("area"), 0), f.lte(f.field("area"), args.maxArea)));
    return conds.length ? f.and(...conds) : true;
  });
}

/** The most matches of a search for words that are read to sort them by date or price. */
const SORTED_SEARCH_CAP = 500;

const SORTS = {
  newest: (a, b) => b._creationTime - a._creationTime,
  price_asc: (a, b) => a.price - b.price || b._creationTime - a._creationTime,
  price_desc: (a, b) => b.price - a.price || b._creationTime - a._creationTime,
} satisfies Record<string, (a: Doc<"listings">, b: Doc<"listings">) => number>;

export const search = query({
  args: { ...searchArgs, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts, ...args }) => {
    if (args.q?.trim() && args.sort) {
      // The text index orders by relevance only. For another order, read the matches (capped),
      // sort them here and page by position: the cursor is the position of the next page.
      const rows = (await buildSearch(ctx, args).take(SORTED_SEARCH_CAP)).sort(SORTS[args.sort]);
      const start = Math.max(0, Number(paginationOpts.cursor ?? 0) || 0);
      const end = start + paginationOpts.numItems;
      return {
        page: await Promise.all(rows.slice(start, end).map((l) => toCard(ctx, l))),
        isDone: end >= rows.length,
        continueCursor: String(end),
      };
    }
    const result = await buildSearch(ctx, args).paginate(paginationOpts);
    return { ...result, page: await Promise.all(result.page.map((l) => toCard(ctx, l))) };
  },
});

const COUNT_CAP = 1000;

/** How many listings match, for "Arată 1.284 anunțuri". Capped. */
export const searchCount = query({
  args: searchArgs,
  handler: async (ctx, args) => {
    const rows = await buildSearch(ctx, args).take(COUNT_CAP + 1);
    return { count: Math.min(rows.length, COUNT_CAP), capped: rows.length > COUNT_CAP };
  },
});

/** Price spread in a category, for the slider's histogram. */
export const priceHistogram = query({
  args: { category: v.optional(v.string()), subcategory: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const BUCKETS = 20;
    const { category } = args;
    const rows = await (
      category
        ? ctx.db
            .query("listings")
            .withIndex("by_status_category", (i) => i.eq("status", "active").eq("category", category))
        : ctx.db.query("listings").withIndex("by_status", (i) => i.eq("status", "active"))
    )
      .order("desc")
      .take(2000);
    const prices = rows
      .filter((l) => !args.subcategory || l.subcategory === args.subcategory)
      .map((l) => l.price)
      .filter((p) => p > 0)
      .sort((a, b) => a - b);
    if (prices.length < 3) return null;
    // Cut the long tail so the slider is usable; the top end means "no limit".
    const p95 = prices[Math.floor(prices.length * 0.95)];
    const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(p95)) - 1);
    const max = Math.ceil(p95 / magnitude) * magnitude;
    const buckets = Array.from({ length: BUCKETS }, () => 0);
    for (const p of prices) buckets[Math.min(BUCKETS - 1, Math.floor((p / max) * BUCKETS))] += 1;
    return { max, step: magnitude, buckets };
  },
});

/** Search-as-you-type: which categories have matches for the words typed so far. */
export const suggest = query({
  args: { q: v.string() },
  handler: async (ctx, args) => {
    const q = normalize(args.q).trim();
    if (q.length < 2) return [];
    const rows = await ctx.db
      .query("listings")
      .withSearchIndex("search_text", (s) => s.search("searchText", q).eq("status", "active"))
      .take(100);
    const counts = new Map<string, number>();
    for (const l of rows) counts.set(l.category, (counts.get(l.category) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([category, count]) => ({ category, count }));
  },
});

export const latest = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const listings = await ctx.db
      .query("listings")
      .withIndex("by_status", (i) => i.eq("status", "active"))
      .order("desc")
      .take(Math.min(args.limit ?? 12, 48));
    return await Promise.all(listings.map((l) => toCard(ctx, l)));
  },
});

export const get = query({
  args: { id: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("listings", args.id);
    if (!id) return null;
    const listing = await ctx.db.get(id);
    if (!listing) return null;
    const user = await getUser(ctx);
    const isOwner = user?.id === listing.sellerId;
    // A moderator sees what reports or a suspension took off the site.
    if (listing.status === "inactive" && !isOwner && !isModerator(user?.id)) return null;

    const images = await Promise.all(
      listing.images.map(async (storageId, i) => {
        const thumbId = listing.thumbs?.[i] ?? null;
        return {
          // Only the owner needs the ids (to edit); others could misuse them in uploads.
          storageId: isOwner ? storageId : null,
          thumbId: isOwner ? thumbId : null,
          url: await ctx.storage.getUrl(storageId),
          thumbUrl: thumbId ? await ctx.storage.getUrl(thumbId) : null,
        };
      }),
    );
    const favorite = user
      ? await ctx.db
          .query("favorites")
          .withIndex("by_user_listing", (i) => i.eq("userId", user.id).eq("listingId", id))
          .unique()
      : null;
    const sellerListingCount = (
      await ctx.db
        .query("listings")
        .withIndex("by_seller_status", (i) => i.eq("sellerId", listing.sellerId).eq("status", "active"))
        .take(1000)
    ).length;
    // The seller's first listing, oldest first in the index: this one, at the latest.
    const first = await ctx.db
      .query("listings")
      .withIndex("by_seller", (i) => i.eq("sellerId", listing.sellerId))
      .first();
    const sellerSince = first?._creationTime ?? listing._creationTime;
    const priceStats = await priceBand(ctx, listing);
    const favoriteCount = isOwner
      ? (
          await ctx.db
            .query("favorites")
            .withIndex("by_listing", (i) => i.eq("listingId", id))
            .collect()
        ).length
      : undefined;
    const seller = await publicProfile(ctx, listing.sellerId);

    // `views` is its own query (viewCount): counting a view then re-runs only that, not this page.
    const { searchText: _searchText, views: _views, ...rest } = listing;
    return {
      ...rest,
      // Only show the phone number to signed in users to reduce scraping.
      phone: user ? listing.phone : listing.phone ? "hidden" : undefined,
      images,
      isOwner,
      isFavorite: !!favorite,
      sellerListingCount,
      sellerSince,
      priceStats,
      favoriteCount,
      sellerAvatarUrl: seller.avatarUrl,
      sellerEmailVerified: seller.emailVerified,
      sellerRating: await ratingSummary(ctx, listing.sellerId),
    };
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const user = await getUser(ctx);
    if (!user) return [];
    const listings = await ctx.db
      .query("listings")
      .withIndex("by_seller", (i) => i.eq("sellerId", user.id))
      .order("desc")
      .collect();
    return await Promise.all(
      listings.map(async (l) => ({
        ...(await toCard(ctx, l)),
        views: await viewsOf(ctx, l),
        expiresAt: l.expiresAt,
        expiredAt: l.expiredAt,
        hiddenAt: l.hiddenAt,
        favoriteCount: (
          await ctx.db
            .query("favorites")
            .withIndex("by_listing", (i) => i.eq("listingId", l._id))
            .collect()
        ).length,
      })),
    );
  },
});

export const bySeller = query({
  args: { sellerId: v.string() },
  handler: async (ctx, args) => {
    const listings = await ctx.db
      .query("listings")
      .withIndex("by_seller", (i) => i.eq("sellerId", args.sellerId))
      .order("desc")
      .take(100);
    const active = listings.filter((l) => l.status === "active");
    return {
      ...(await publicProfile(ctx, args.sellerId)),
      ...(await ratingSummary(ctx, args.sellerId)),
      sellerName: listings.length > 0 ? listings[0].sellerName : null,
      sellerSince: listings.length ? Math.min(...listings.map((l) => l._creationTime)) : null,
      soldCount: listings.filter((l) => l.status === "sold").length,
      listings: await Promise.all(active.map((l) => toCard(ctx, l))),
    };
  },
});

/** Other active listings from the same subcategory, then the same category. */
export const similar = query({
  args: { id: v.id("listings"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const listing = await ctx.db.get(args.id);
    if (!listing) return [];
    const limit = Math.min(args.limit ?? 8, 24);
    const sameSub = (
      await ctx.db
        .query("listings")
        .withIndex("by_status_category_subcategory", (i) =>
          i.eq("status", "active").eq("category", listing.category).eq("subcategory", listing.subcategory),
        )
        .order("desc")
        .take(60)
    ).filter((l) => l._id !== listing._id);
    // Prefer similar prices inside the subcategory.
    sameSub.sort((a, b) => Math.abs(a.price - listing.price) - Math.abs(b.price - listing.price));
    // Then the newest of the rest of the category, only when the subcategory has too few.
    const rest =
      sameSub.length >= limit
        ? []
        : (
            await ctx.db
              .query("listings")
              .withIndex("by_status_category", (i) => i.eq("status", "active").eq("category", listing.category))
              .order("desc")
              .take(limit * 4)
          ).filter((l) => l.subcategory !== listing.subcategory);
    const picked = [...sameSub, ...rest].slice(0, limit);
    return await Promise.all(picked.map((l) => toCard(ctx, l)));
  },
});

/** Active listings per category, counted up to 5000. */
async function countCategories(ctx: QueryCtx) {
  const counts: Record<string, number> = {};
  const active = await ctx.db
    .query("listings")
    .withIndex("by_status", (i) => i.eq("status", "active"))
    .take(5000);
  for (const l of active) counts[l.category] = (counts[l.category] ?? 0) + 1;
  return counts;
}

const statsOf = (ctx: QueryCtx, key: string) =>
  ctx.db
    .query("siteStats")
    .withIndex("by_key", (i) => i.eq("key", key))
    .unique();

/**
 * The home page's tile counts, as last counted (crons.ts, every 10 minutes): one document per
 * visit instead of every active listing, and no re-run each time a listing changes.
 */
export const categoryCounts = query({
  args: {},
  handler: async (ctx) => (await statsOf(ctx, "categoryCounts"))?.counts ?? (await countCategories(ctx)),
});

/** Counts the categories again; writes only when a count changed, so the home page re-runs only then. */
export const recountCategories = internalMutation({
  args: {},
  handler: async (ctx) => {
    const counts = await countCategories(ctx);
    const row = await statsOf(ctx, "categoryCounts");
    if (!row) return void (await ctx.db.insert("siteStats", { key: "categoryCounts", counts, updatedAt: Date.now() }));
    const same =
      Object.keys(counts).length === Object.keys(row.counts).length &&
      Object.entries(counts).every(([category, n]) => row.counts[category] === n);
    if (!same) await ctx.db.patch(row._id, { counts, updatedAt: Date.now() });
  },
});

/** A listing's view count, apart from `get` so that counting a view re-runs only this. */
export const viewCount = query({
  args: { id: v.id("listings") },
  handler: async (ctx, args) => {
    const listing = await ctx.db.get(args.id);
    return listing ? await viewsOf(ctx, listing) : null;
  },
});

export const create = mutation({
  args: listingFields,
  handler: async (ctx, args) => {
    const user = await requireActiveUser(ctx);
    await limit(ctx, "listing", user.id);
    validate(args);
    const stored = tidy(args);
    await checkFreshImages(ctx, [...args.images, ...(args.thumbs ?? []).filter((t) => t !== null)]);
    const id = await ctx.db.insert("listings", {
      ...stored,
      sellerId: user.id,
      sellerName: user.name,
      status: "active",
      views: 0,
      searchText: buildSearchText(stored),
      expiresAt: Date.now() + LISTING_DAYS * DAY_MS,
    });
    await ctx.scheduler.runAfter(0, internal.savedSearches.onListingCreated, { listingId: id });
    return id;
  },
});

async function getOwned(ctx: QueryCtx, id: Id<"listings">) {
  const user = await requireUser(ctx);
  const listing = await ctx.db.get(id);
  if (!listing || listing.sellerId !== user.id) {
    throw new ConvexError("Anunțul nu a fost găsit.");
  }
  return listing;
}

/** A hidden listing changes status only when a moderator shows it again (moderation.ts). */
function checkNotHidden(listing: Doc<"listings">) {
  if (listing.hiddenAt !== undefined) {
    throw new ConvexError("Anunțul este ascuns până îl verifică un moderator.");
  }
}

export const update = mutation({
  args: { id: v.id("listings"), ...listingFields },
  handler: async (ctx, { id, ...fields }) => {
    const listing = await getOwned(ctx, id);
    await limit(ctx, "listingEdit", listing.sellerId);
    validate(fields);
    const stored = tidy(fields);
    const thumbs = (fields.thumbs ?? []).filter((t) => t !== null);
    await checkFreshImages(ctx, [...fields.images, ...thumbs], filesOf(listing));
    const { price } = stored;
    // Remember the old price when it goes down so buyers see the reduction.
    const reference = listing.previousPrice ?? listing.price;
    const priceChange =
      price < listing.price
        ? { previousPrice: Math.max(reference, listing.price), priceDroppedAt: Date.now() }
        : price >= reference
          ? { previousPrice: undefined, priceDroppedAt: undefined }
          : {};
    // Delete photos and small copies that were removed from the listing.
    const kept = new Set<Id<"_storage">>([...fields.images, ...thumbs]);
    for (const old of filesOf(listing)) {
      if (!kept.has(old)) await ctx.storage.delete(old);
    }
    await ctx.db.patch(id, {
      ...stored,
      // Set even when absent, so an older client's edit cannot leave copies of photos it removed.
      thumbs: fields.thumbs,
      ...priceChange,
      searchText: buildSearchText(stored),
    });
    if (price < listing.price && listing.status === "active") {
      // Tell everyone who saved the listing.
      const favorites = await ctx.db
        .query("favorites")
        .withIndex("by_listing", (i) => i.eq("listingId", id))
        .take(500);
      for (const f of favorites) {
        if (f.userId === listing.sellerId) continue;
        await notify(ctx, {
          userId: f.userId,
          kind: "price_drop",
          title: "Preț redus",
          body: `la un anunț salvat: ${stored.title}, acum ${formatLei(price)}`,
          listingId: id,
        });
      }
    }
  },
});

export const setStatus = mutation({
  args: { id: v.id("listings"), status: listingStatus },
  handler: async (ctx, args) => {
    const listing = await getOwned(ctx, args.id);
    checkNotHidden(listing);
    const now = Date.now();
    // Turning an expired listing back on starts a new period.
    const restart = args.status === "active" && listing.expiresAt !== undefined && listing.expiresAt < now;
    await ctx.db.patch(args.id, {
      status: args.status,
      ...(restart ? { expiresAt: now + LISTING_DAYS * DAY_MS, expiryNotified: false } : {}),
      ...(args.status === "active" ? { expiredAt: undefined } : {}),
    });
  },
});

/** Free renew: another full period, offered close to expiry or after it. */
export const renew = mutation({
  args: { id: v.id("listings") },
  handler: async (ctx, args) => {
    const listing = await getOwned(ctx, args.id);
    checkNotHidden(listing);
    const now = Date.now();
    if (listing.status === "sold") throw new ConvexError("Anunțul este marcat ca vândut.");
    const expired = listing.expiredAt !== undefined;
    const closeToExpiry = listing.expiresAt !== undefined && listing.expiresAt - now <= RENEW_WINDOW_DAYS * DAY_MS;
    if (!expired && !closeToExpiry) {
      throw new ConvexError(`Poți reînnoi anunțul cu ${RENEW_WINDOW_DAYS} zile înainte să expire.`);
    }
    await ctx.db.patch(args.id, {
      status: "active",
      expiresAt: now + LISTING_DAYS * DAY_MS,
      expiryNotified: false,
      expiredAt: undefined,
    });
  },
});

/** Hourly (crons.ts): warn sellers 3 days ahead, then switch off expired listings. */
export const expire = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const soon = await ctx.db
      .query("listings")
      .withIndex("by_status_expires", (i) =>
        i
          .eq("status", "active")
          .gte("expiresAt", now)
          .lt("expiresAt", now + 3 * DAY_MS),
      )
      .take(500);
    for (const l of soon) {
      if (l.expiryNotified) continue;
      await ctx.db.patch(l._id, { expiryNotified: true });
      const days = Math.max(1, Math.round((l.expiresAt! - now) / DAY_MS));
      await notify(ctx, {
        userId: l.sellerId,
        kind: "expiring",
        title: "Anunțul expiră",
        body: `${l.title} expiră ${days === 1 ? "mâine" : `în ${days} zile`}. Îl poți reînnoi gratuit.`,
        listingId: l._id,
      });
    }
    const expired = await ctx.db
      .query("listings")
      .withIndex("by_status_expires", (i) => i.eq("status", "active").gte("expiresAt", 0).lt("expiresAt", now))
      .take(500);
    for (const l of expired) await ctx.db.patch(l._id, { status: "inactive", expiredAt: now });
  },
});

export const remove = mutation({
  args: { id: v.id("listings") },
  handler: async (ctx, args) => {
    const listing = await getOwned(ctx, args.id);
    for (const file of filesOf(listing)) await ctx.storage.delete(file);
    const favorites = await ctx.db
      .query("favorites")
      .withIndex("by_listing", (i) => i.eq("listingId", args.id))
      .collect();
    for (const f of favorites) await ctx.db.delete(f._id);
    const reports = await ctx.db
      .query("reports")
      .withIndex("by_listing", (i) => i.eq("listingId", args.id))
      .collect();
    for (const r of reports) await ctx.db.delete(r._id);
    await deleteViews(ctx, args.id);
    // Conversations are kept so both sides keep their message history.
    await ctx.db.delete(args.id);
  },
});

export const recordView = mutation({
  args: { id: v.id("listings") },
  handler: async (ctx, args) => {
    const listing = await ctx.db.get(args.id);
    if (!listing) return;
    const user = await getUser(ctx);
    if (user?.id === listing.sellerId) return;
    await countView(ctx, listing);
    const day = Math.floor(Date.now() / DAY_MS);
    const today = await ctx.db
      .query("dailyViews")
      .withIndex("by_listing_day", (i) => i.eq("listingId", args.id).eq("day", day))
      .unique();
    if (today) await ctx.db.patch(today._id, { views: today.views + 1 });
    else await ctx.db.insert("dailyViews", { listingId: args.id, sellerId: listing.sellerId, day, views: 1 });
  },
});
