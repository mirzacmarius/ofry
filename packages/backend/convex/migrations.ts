// One-off changes to stored data. The deploy runs `migrations:run` after `convex deploy`
// (.github/workflows/deploy.yml); by hand, from packages/backend: bunx convex run migrations:run
//
// A migration goes over every listing in batches, each batch its own transaction, and is
// recorded in the `migrations` table so it runs once per deployment. Write each so that
// running it again changes nothing: a batch can be retried.

import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { carOf } from "./lib/carMatch";
import { canonicalCity } from "./lib/localityMatch";
import { buildSearchText } from "./lib/searchText";

const BATCH = 100;
/** A migration with no progress for this long has stopped (a failed batch): `run` picks it up again. */
const STALLED_MS = 5 * 60 * 1000;

type ListingMigration = (ctx: MutationCtx, listing: Doc<"listings">) => Promise<void>;

const LISTING_MIGRATIONS = new Map<string, ListingMigration>([
  // December 2026: the search text without diacritics, with the county and the category's names.
  [
    "searchTextWithoutDiacritics",
    async (ctx, listing) => {
      const searchText = buildSearchText(listing);
      if (searchText !== listing.searchText) await ctx.db.patch(listing._id, { searchText });
    },
  ],
  // December 2026: cars get the make and model their title names; towns are spelled as the list has them.
  [
    "makeModelAndTownNames",
    async (ctx, listing) => {
      const car = listing.make ? { make: listing.make, model: listing.model } : carOf(listing);
      const next = { ...listing, ...car, city: canonicalCity(listing.county, listing.city) };
      const searchText = buildSearchText(next);
      const same =
        next.make === listing.make &&
        next.model === listing.model &&
        next.city === listing.city &&
        searchText === listing.searchText;
      if (!same) await ctx.db.patch(listing._id, { make: next.make, model: next.model, city: next.city, searchText });
    },
  ],
]);

const rowOf = (ctx: MutationCtx, name: string) =>
  ctx.db
    .query("migrations")
    .withIndex("by_name", (i) => i.eq("name", name))
    .unique();

/** Starts every migration that has not run here, and restarts one that stopped. Returns their names. */
export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const started: string[] = [];
    for (const name of LISTING_MIGRATIONS.keys()) {
      const row = await rowOf(ctx, name);
      if (row && (row.done || now - row.updatedAt < STALLED_MS)) continue;
      if (row) await ctx.db.patch(row._id, { updatedAt: now });
      else await ctx.db.insert("migrations", { name, done: false, cursor: null, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.migrations.step, { name, cursor: row?.cursor ?? null });
      started.push(name);
    }
    return started;
  },
});

/** One batch of a migration; schedules the next until the table ends. */
export const step = internalMutation({
  args: { name: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const migrate = LISTING_MIGRATIONS.get(args.name);
    const row = await rowOf(ctx, args.name);
    if (!migrate || !row || row.done) return;
    const batch = await ctx.db.query("listings").paginate({ numItems: BATCH, cursor: args.cursor });
    for (const listing of batch.page) await migrate(ctx, listing);
    await ctx.db.patch(row._id, { done: batch.isDone, cursor: batch.continueCursor, updatedAt: Date.now() });
    if (!batch.isDone) {
      await ctx.scheduler.runAfter(0, internal.migrations.step, { name: args.name, cursor: batch.continueCursor });
    }
  },
});
