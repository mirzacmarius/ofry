// Blocking someone you talked to: neither of you can write to the other until you unblock them.
// The conversations stay where they are (messages.ts refuses the new messages).

import { ConvexError, v } from "convex/values";

import { mutation, query } from "./_generated/server";
import { getUser, requireUser } from "./lib/session";

/** Block or unblock the other person of one of your conversations. */
export const set = mutation({
  args: { conversationId: v.id("conversations"), blocked: v.boolean() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const c = await ctx.db.get(args.conversationId);
    if (!c || (c.buyerId !== user.id && c.sellerId !== user.id)) {
      throw new ConvexError("Conversația nu a fost găsită.");
    }
    const other = c.buyerId === user.id ? { id: c.sellerId, name: c.sellerName } : { id: c.buyerId, name: c.buyerName };
    const existing = await ctx.db
      .query("blocks")
      .withIndex("by_pair", (i) => i.eq("blockerId", user.id).eq("blockedId", other.id))
      .unique();
    if (args.blocked && !existing) {
      await ctx.db.insert("blocks", { blockerId: user.id, blockedId: other.id, blockedName: other.name });
    } else if (!args.blocked && existing) {
      await ctx.db.delete(existing._id);
    }
  },
});

/** Unblock someone from the list in the account. */
export const remove = mutation({
  args: { id: v.id("blocks") },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const block = await ctx.db.get(args.id);
    if (!block || block.blockerId !== user.id) throw new ConvexError("Nu am găsit pe cine să deblochez.");
    await ctx.db.delete(block._id);
  },
});

/** The people the signed in user blocked, newest first. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const user = await getUser(ctx);
    if (!user) return [];
    const blocks = await ctx.db
      .query("blocks")
      .withIndex("by_pair", (i) => i.eq("blockerId", user.id))
      .order("desc")
      .take(200);
    return blocks.map((b) => ({ _id: b._id, name: b.blockedName, at: b._creationTime }));
  },
});
