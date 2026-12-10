import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/*
 * A listing's view count lives in its own `listingViews` row, not on the listing. Counting a view
 * then re-runs only the queries that show the count, instead of every search, category count and
 * price query whose range holds that listing. `listing.views` keeps the count from before the row
 * existed; the first view copies it over.
 */

const rowOf = (ctx: QueryCtx, listingId: Id<"listings">) =>
  ctx.db
    .query("listingViews")
    .withIndex("by_listing", (i) => i.eq("listingId", listingId))
    .unique();

export async function viewsOf(ctx: QueryCtx, listing: Doc<"listings">) {
  return (await rowOf(ctx, listing._id))?.views ?? listing.views;
}

export async function countView(ctx: MutationCtx, listing: Doc<"listings">) {
  const row = await rowOf(ctx, listing._id);
  if (row) await ctx.db.patch(row._id, { views: row.views + 1 });
  else await ctx.db.insert("listingViews", { listingId: listing._id, views: listing.views + 1 });
}

/** Removes a listing's view count and its per-day counts. */
export async function deleteViews(ctx: MutationCtx, listingId: Id<"listings">) {
  const row = await rowOf(ctx, listingId);
  if (row) await ctx.db.delete(row._id);
  const days = await ctx.db
    .query("dailyViews")
    .withIndex("by_listing_day", (i) => i.eq("listingId", listingId))
    .collect();
  for (const d of days) await ctx.db.delete(d._id);
}
