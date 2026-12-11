// The moderation page: reported listings, hidden listings, contact messages and suspended
// accounts, for the accounts listed in MODERATOR_IDS (lib/moderation.ts).

import { ConvexError, v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { thumbOf } from "./lib/cards";
import { hideListing, isModerator, requireModerator, resolveReports, showListing } from "./lib/moderation";
import { notify } from "./lib/notify";
import { getProfile, setProfile } from "./lib/profile";
import { getUser } from "./lib/session";

const CONTACT = "Scrie-ne din pagina Contact dacă crezi că e o greșeală.";

async function summary(ctx: QueryCtx, listing: Doc<"listings">) {
  const thumb = thumbOf(listing);
  const seller = await getProfile(ctx, listing.sellerId);
  return {
    _id: listing._id,
    title: listing.title,
    price: listing.price,
    city: listing.city,
    status: listing.status,
    hiddenAt: listing.hiddenAt,
    imageUrl: thumb ? await ctx.storage.getUrl(thumb) : null,
    sellerId: listing.sellerId,
    sellerName: listing.sellerName,
    sellerSuspended: seller?.suspendedAt !== undefined,
  };
}

/** The name a suspended account goes by on the site: from a listing or a conversation of theirs. */
async function nameOf(ctx: QueryCtx, userId: string) {
  const listing = await ctx.db
    .query("listings")
    .withIndex("by_seller", (i) => i.eq("sellerId", userId))
    .first();
  if (listing) return listing.sellerName;
  const asked = await ctx.db
    .query("conversations")
    .withIndex("by_buyer", (i) => i.eq("buyerId", userId))
    .first();
  return asked?.buyerName ?? "Utilizator";
}

/** Everything that waits for a moderator, or null for everyone else. */
export const board = query({
  args: {},
  handler: async (ctx) => {
    const user = await getUser(ctx);
    if (!isModerator(user?.id)) return null;

    const open = await ctx.db
      .query("reports")
      .withIndex("by_resolved", (i) => i.eq("resolvedAt", undefined))
      .order("desc")
      .take(300);
    const byListing = new Map<Doc<"listings">["_id"], Doc<"reports">[]>();
    for (const r of open) byListing.set(r.listingId, [...(byListing.get(r.listingId) ?? []), r]);
    const cases = [];
    for (const [listingId, reports] of byListing) {
      const listing = await ctx.db.get(listingId);
      if (!listing) continue;
      cases.push({
        listing: await summary(ctx, listing),
        reports: reports.map((r) => ({ _id: r._id, reason: r.reason, details: r.details, at: r._creationTime })),
      });
    }

    const hiddenListings = await ctx.db
      .query("listings")
      .withIndex("by_hidden", (i) => i.gt("hiddenAt", 0))
      .order("desc")
      .take(100);
    const hidden = await Promise.all(hiddenListings.filter((l) => !byListing.has(l._id)).map((l) => summary(ctx, l)));

    const messages = await ctx.db
      .query("contactMessages")
      .withIndex("by_handled", (i) => i.eq("handledAt", undefined))
      .order("desc")
      .take(100);

    const profiles = await ctx.db
      .query("profiles")
      .withIndex("by_suspended", (i) => i.gt("suspendedAt", 0))
      .order("desc")
      .take(100);
    const suspended = await Promise.all(
      profiles.map(async (p) => ({ userId: p.userId, name: await nameOf(ctx, p.userId), since: p.suspendedAt })),
    );

    return { cases, hidden, messages, suspended };
  },
});

/**
 * A moderator's decision about a listing, which also closes its open reports: keep it on the site
 * (and show it again if reports had hidden it), or hide it.
 */
export const decide = mutation({
  args: { listingId: v.id("listings"), keep: v.boolean() },
  handler: async (ctx, args) => {
    await requireModerator(ctx);
    const listing = await ctx.db.get(args.listingId);
    if (!listing) throw new ConvexError("Anunțul nu a fost găsit.");
    const now = Date.now();
    if (args.keep) {
      const seller = await getProfile(ctx, listing.sellerId);
      if (listing.hiddenAt !== undefined && seller?.suspendedAt !== undefined) {
        throw new ConvexError("Contul vânzătorului este suspendat. Reactivează mai întâi contul.");
      }
      if (await showListing(ctx, listing)) {
        await notify(ctx, {
          userId: listing.sellerId,
          kind: "moderation",
          title: "Anunț vizibil din nou",
          body: `Am verificat „${listing.title}” și este din nou pe site.`,
          listingId: listing._id,
        });
      }
    } else if (await hideListing(ctx, listing, now)) {
      await notify(ctx, {
        userId: listing.sellerId,
        kind: "moderation",
        title: "Anunț ascuns",
        body: `Un moderator a ascuns „${listing.title}” pentru că încalcă regulile site-ului. ${CONTACT}`,
        listingId: listing._id,
      });
    }
    await resolveReports(ctx, listing._id, now);
  },
});

/**
 * Suspends an account: its listings leave the site and it can no longer publish, write, review
 * or report. Lifting the suspension brings back the listings it hid.
 */
export const suspend = mutation({
  args: { userId: v.string(), suspended: v.boolean() },
  handler: async (ctx, args) => {
    await requireModerator(ctx);
    if (isModerator(args.userId)) throw new ConvexError("Un moderator nu poate fi suspendat.");
    const profile = await getProfile(ctx, args.userId);
    const listings = await ctx.db
      .query("listings")
      .withIndex("by_seller", (i) => i.eq("sellerId", args.userId))
      .collect();
    if (args.suspended) {
      if (profile?.suspendedAt !== undefined) return;
      const now = Date.now();
      await setProfile(ctx, args.userId, { suspendedAt: now });
      for (const l of listings) {
        await hideListing(ctx, l, now);
        await resolveReports(ctx, l._id, now);
      }
      await notify(ctx, {
        userId: args.userId,
        kind: "moderation",
        title: "Cont suspendat",
        body: `Anunțurile tale nu mai sunt pe site și nu mai poți publica sau trimite mesaje. ${CONTACT}`,
      });
    } else {
      if (!profile || profile.suspendedAt === undefined) return;
      await ctx.db.patch(profile._id, { suspendedAt: undefined });
      // Only what the suspension hid: a listing hidden earlier for its own reasons stays hidden.
      for (const l of listings) {
        if (l.hiddenAt === profile.suspendedAt) await showListing(ctx, l);
      }
      await notify(ctx, {
        userId: args.userId,
        kind: "moderation",
        title: "Cont reactivat",
        body: "Anunțurile tale sunt din nou pe site și poți publica și trimite mesaje.",
      });
    }
  },
});

/** Ticks off a message from the contact page, or brings it back. */
export const handleMessage = mutation({
  args: { id: v.id("contactMessages"), handled: v.boolean() },
  handler: async (ctx, args) => {
    await requireModerator(ctx);
    const message = await ctx.db.get(args.id);
    if (!message) throw new ConvexError("Mesajul nu a fost găsit.");
    await ctx.db.patch(message._id, { handledAt: args.handled ? Date.now() : undefined });
  },
});
