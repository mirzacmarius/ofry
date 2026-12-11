import { ConvexError } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { DAY_MS, LISTING_DAYS } from "./constants";
import { notify } from "./notify";
import { requireUser } from "./session";

/** Open reports, each from a different person, that hide a listing until a moderator has looked. */
export const REPORTS_TO_HIDE = 3;

/**
 * Moderators are the accounts whose ids the MODERATOR_IDS setting lists, separated by commas or
 * spaces (docs/DEPLOY.md). Nobody is one until it is set.
 */
export function moderatorIds() {
  return (process.env.MODERATOR_IDS ?? "").split(/[\s,]+/).filter(Boolean);
}

export function isModerator(userId: string | undefined) {
  return userId !== undefined && moderatorIds().includes(userId);
}

export async function requireModerator(ctx: QueryCtx | MutationCtx) {
  const user = await requireUser(ctx);
  if (!isModerator(user.id)) throw new ConvexError("Doar moderatorii pot face asta.");
  return user;
}

/** Takes the listing off the site until a moderator shows it again. False when it was hidden already. */
export async function hideListing(ctx: MutationCtx, listing: Doc<"listings">, at: number) {
  if (listing.hiddenAt !== undefined) return false;
  await ctx.db.patch(listing._id, { status: "inactive", hiddenAt: at, hiddenFrom: listing.status });
  return true;
}

/** Puts a hidden listing back as it was. False when it was not hidden. */
export async function showListing(ctx: MutationCtx, listing: Doc<"listings">) {
  if (listing.hiddenAt === undefined) return false;
  const status = listing.hiddenFrom ?? "active";
  const now = Date.now();
  // Its period ran out while it was hidden: it starts a new one, as when its seller switches it back on.
  const restart = status === "active" && listing.expiresAt !== undefined && listing.expiresAt < now;
  await ctx.db.patch(listing._id, {
    status,
    hiddenAt: undefined,
    hiddenFrom: undefined,
    ...(restart ? { expiresAt: now + LISTING_DAYS * DAY_MS, expiryNotified: false, expiredAt: undefined } : {}),
  });
  return true;
}

/** Marks the listing's open reports as decided. */
export async function resolveReports(ctx: MutationCtx, listingId: Id<"listings">, at: number) {
  const reports = await ctx.db
    .query("reports")
    .withIndex("by_listing", (i) => i.eq("listingId", listingId))
    .collect();
  for (const r of reports) {
    if (r.resolvedAt === undefined) await ctx.db.patch(r._id, { resolvedAt: at });
  }
}

/**
 * Tells every moderator that something waits on the moderation page. One unread notification per
 * subject: ten contact messages in a row make one, not ten.
 */
export async function notifyModerators(
  ctx: MutationCtx,
  n: { title: string; body: string; listingId?: Id<"listings"> },
  except?: string,
) {
  for (const userId of moderatorIds()) {
    if (userId === except) continue;
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_user_read", (i) => i.eq("userId", userId).eq("read", false))
      .take(100);
    if (unread.some((u) => u.kind === "review" && u.title === n.title && u.listingId === n.listingId)) continue;
    await notify(ctx, { userId, kind: "review", ...n });
  }
}
