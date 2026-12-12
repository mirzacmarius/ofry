// Notifications on the device (web push). A browser asks its push service for an address, the
// account page stores it here (`subscribe`), and what `notify` and the chat tell a user is then
// also sent to that address (pushNode.ts), where the browser shows it even with Ofry closed.
//
// Nothing to configure: the deploy creates the server's key pair once (pushNode:ensureKeys).
// Until then `config` answers null and the web app hides the switch.

import { ConvexError, v } from "convex/values";

import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { clip } from "./lib/email";
import { isBrowserKey, isPushService, MAX_DEVICES, push } from "./lib/push";
import { limit } from "./lib/rateLimit";
import { getUser, requireUser } from "./lib/session";

/** The key a browser subscribes with, or null while the server has none. */
export const config = query({
  args: {},
  handler: async (ctx) => {
    const keys = await ctx.db.query("pushKeys").first();
    return keys ? { publicKey: keys.publicKey } : null;
  },
});

/** Whether this browser's address is stored for the signed in user: what the switch shows. */
export const subscribed = query({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => {
    const user = await getUser(ctx);
    if (!user) return false;
    const rows = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (i) => i.eq("endpoint", endpoint))
      .collect();
    return rows.some((row) => row.userId === user.id);
  },
});

/** Notifications on for this browser. The address belongs to one account: the one signed in now. */
export const subscribe = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await limit(ctx, "device", user.id);
    if (!(await ctx.db.query("pushKeys").first())) {
      throw new ConvexError("Notificările nu sunt disponibile încă.");
    }
    if (args.endpoint.length > 1000 || !isPushService(args.endpoint) || !isBrowserKey(args.p256dh, args.auth)) {
      throw new ConvexError("Browserul acesta nu poate primi notificări de la Ofry.");
    }
    const stored = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (i) => i.eq("endpoint", args.endpoint))
      .collect();
    for (const row of stored) await ctx.db.delete(row._id);
    await ctx.db.insert("pushSubscriptions", { userId: user.id, ...args });
    // Oldest first: the index orders one user's rows by when they were stored.
    const mine = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_user", (i) => i.eq("userId", user.id))
      .collect();
    for (const row of mine.slice(0, Math.max(0, mine.length - MAX_DEVICES))) await ctx.db.delete(row._id);
  },
});

/** Notifications off for this browser (the switch, or signing out). */
export const unsubscribe = mutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => {
    const user = await requireUser(ctx);
    const stored = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (i) => i.eq("endpoint", endpoint))
      .collect();
    for (const row of stored) if (row.userId === user.id) await ctx.db.delete(row._id);
  },
});

export const hasKeys = internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query("pushKeys").first()) !== null,
});

/** Stores the key pair unless there is one: browsers subscribed with the first, so it never changes. */
export const saveKeys = internalMutation({
  args: { publicKey: v.string(), privateKey: v.string() },
  handler: async (ctx, keys) => {
    if (await ctx.db.query("pushKeys").first()) return false;
    await ctx.db.insert("pushKeys", keys);
    return true;
  },
});

/** For pushNode.send: the server's keys and the user's devices. */
export const targets = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const keys = await ctx.db.query("pushKeys").first();
    const devices = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_user", (i) => i.eq("userId", userId))
      .collect();
    return {
      keys: keys ? { publicKey: keys.publicKey, privateKey: keys.privateKey } : null,
      devices: devices.map(({ _id, endpoint, p256dh, auth }) => ({ _id, endpoint, p256dh, auth })),
    };
  },
});

/** Drops addresses the push service says are gone (the browser was reset, or notifications were switched off in it). */
export const forget = internalMutation({
  args: { ids: v.array(v.id("pushSubscriptions")) },
  handler: async (ctx, { ids }) => {
    for (const id of ids) if (await ctx.db.get(id)) await ctx.db.delete(id);
  },
});

/** Runs a few seconds after a chat message (messages.ts): pushes it unless it was read meanwhile. */
export const messageDue = internalMutation({
  args: { conversationId: v.id("conversations"), senderId: v.string(), sentAt: v.number(), text: v.string() },
  handler: async (ctx, { conversationId, senderId, sentAt, text }) => {
    const c = await ctx.db.get(conversationId);
    if (!c) return;
    const toBuyer = c.sellerId === senderId;
    if ((toBuyer ? c.buyerLastReadAt : c.sellerLastReadAt) >= sentAt) return;
    await push(ctx, {
      userId: toBuyer ? c.buyerId : c.sellerId,
      title: toBuyer ? c.sellerName : c.buyerName,
      body: `${clip(c.listingTitle, 60)}: ${text}`,
      path: `/messages/${c._id}`,
      tag: `chat:${c._id}`,
      urgent: true,
    });
  },
});
