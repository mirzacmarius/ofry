import { ConvexError, v } from "convex/values";

import { mutation, query } from "./_generated/server";
import { REPORT_REASONS } from "./lib/constants";
import { hideListing, moderatorIds, notifyModerators, REPORTS_TO_HIDE } from "./lib/moderation";
import { notify } from "./lib/notify";
import { limit } from "./lib/rateLimit";
import { getUser, requireActiveUser } from "./lib/session";
import { reportReason } from "./schema";

/**
 * Report a listing. Reporting the same listing again updates your earlier report, without
 * reopening one a moderator already decided on. Once REPORTS_TO_HIDE people have open reports on
 * a listing it leaves the site until a moderator has looked (moderation.ts). Nothing is hidden
 * while there is no moderator to show it again.
 */
export const create = mutation({
  args: { listingId: v.id("listings"), reason: reportReason, details: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requireActiveUser(ctx);
    await limit(ctx, "report", user.id);
    const listing = await ctx.db.get(args.listingId);
    if (!listing) throw new ConvexError("Anunțul nu a fost găsit.");
    if (listing.sellerId === user.id) throw new ConvexError("Nu îți poți raporta propriul anunț.");
    const details = (args.details ?? "").trim().slice(0, 1000);
    if (args.reason === "other" && details.length < 5) {
      throw new ConvexError("Spune-ne pe scurt ce nu e în regulă.");
    }
    const existing = await ctx.db
      .query("reports")
      .withIndex("by_reporter_listing", (i) => i.eq("reporterId", user.id).eq("listingId", args.listingId))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, { reason: args.reason, details });
      return;
    }
    await ctx.db.insert("reports", { listingId: args.listingId, reporterId: user.id, reason: args.reason, details });
    const reports = await ctx.db
      .query("reports")
      .withIndex("by_listing", (i) => i.eq("listingId", args.listingId))
      .collect();
    const open = reports.filter((r) => r.resolvedAt === undefined).length;
    const hide = open >= REPORTS_TO_HIDE && moderatorIds().length > 0;
    if (hide && (await hideListing(ctx, listing, Date.now()))) {
      await notify(ctx, {
        userId: listing.sellerId,
        kind: "moderation",
        title: "Anunț ascuns",
        body: `„${listing.title}” a fost raportat de mai multe persoane și rămâne ascuns până îl verifică un moderator.`,
        listingId: listing._id,
      });
      await notifyModerators(
        ctx,
        {
          title: "Anunț ascuns după raportări",
          body: `„${listing.title}” are ${open} raportări și așteaptă verificarea.`,
          listingId: listing._id,
        },
        user.id,
      );
    } else if (open === 1) {
      const reason = REPORT_REASONS.find((r) => r.value === args.reason)?.label ?? args.reason;
      await notifyModerators(
        ctx,
        { title: "Raportare nouă", body: `„${listing.title}”: ${reason}`, listingId: listing._id },
        user.id,
      );
    }
  },
});

/** Whether the signed in user already reported this listing. */
export const mine = query({
  args: { listingId: v.id("listings") },
  handler: async (ctx, args) => {
    const user = await getUser(ctx);
    if (!user) return false;
    const r = await ctx.db
      .query("reports")
      .withIndex("by_reporter_listing", (i) => i.eq("reporterId", user.id).eq("listingId", args.listingId))
      .unique();
    return !!r;
  },
});
