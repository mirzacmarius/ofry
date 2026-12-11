// Emails about what happens while a user is away: a message, an offer, a price drop, new matches
// for a saved search, a listing about to expire. All of it is off until email is configured
// (lib/email.ts). The sign-in emails (password reset, address confirmation) are sent from auth.ts.

import { v } from "convex/values";

import { internal } from "./_generated/api";
import { httpAction, internalAction, internalMutation, internalQuery, query } from "./_generated/server";
import { authComponent } from "./auth";
import { clip, deliver, emailEnabled, siteName, siteUrl, unsubscribeToken, unsubscribeUrl } from "./lib/email";
import { getProfile } from "./lib/profile";

/** Whether email is configured: the web app shows "forgot password" and the email settings only then. */
export const enabled = query({ args: {}, handler: () => emailEnabled() });

/** Where a user's emails go, or null when they switched them off or the account is gone. */
export const recipient = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const profile = await getProfile(ctx, userId);
    if (profile?.emailNotifications === false) return null;
    try {
      const user = await authComponent.getAnyUserById(ctx, userId);
      return user ? { email: user.email } : null;
    } catch {
      // Not an account's id: the demo sellers.
      return null;
    }
  },
});

export const send = internalAction({
  args: {
    userId: v.string(),
    subject: v.string(),
    heading: v.string(),
    lines: v.array(v.string()),
    actionLabel: v.string(),
    /** A path of the web app, e.g. /messages/abc. */
    actionPath: v.string(),
  },
  handler: async (ctx, args) => {
    if (!emailEnabled()) return;
    const to = await ctx.runQuery(internal.emails.recipient, { userId: args.userId });
    if (!to) return;
    await deliver({
      to: to.email,
      subject: args.subject,
      heading: args.heading,
      lines: args.lines,
      action: { label: args.actionLabel, url: siteUrl(args.actionPath) },
      unsubscribeUrl: await unsubscribeUrl(args.userId),
    });
  },
});

/**
 * Runs a few minutes after a chat message (messages.ts). Emails the other person if they have
 * not opened the conversation since, once per stretch of unread messages: ten messages in a row
 * make one email, and the next email comes only after they have read and been written to again.
 */
export const messageDue = internalMutation({
  args: { conversationId: v.id("conversations"), senderId: v.string(), sentAt: v.number() },
  handler: async (ctx, { conversationId, senderId, sentAt }) => {
    const c = await ctx.db.get(conversationId);
    if (!c) return;
    const toBuyer = c.sellerId === senderId;
    const readAt = toBuyer ? c.buyerLastReadAt : c.sellerLastReadAt;
    if (readAt >= sentAt) return;
    const emailedAt = toBuyer ? c.buyerEmailedAt : c.sellerEmailedAt;
    if (emailedAt !== undefined && emailedAt > readAt) return;
    const now = Date.now();
    await ctx.db.patch(c._id, toBuyer ? { buyerEmailedAt: now } : { sellerEmailedAt: now });
    const from = toBuyer ? c.sellerName : c.buyerName;
    await ctx.scheduler.runAfter(0, internal.emails.send, {
      userId: toBuyer ? c.buyerId : c.sellerId,
      subject: `${from} ți-a scris despre „${clip(c.listingTitle, 80)}”`,
      heading: `Ai un mesaj de la ${from}`,
      lines: [`Despre anunțul „${c.listingTitle}”:`, clip(c.lastMessage, 300)],
      actionLabel: "Răspunde",
      actionPath: `/messages/${c._id}`,
    });
  },
});

export const unsubscribe = internalMutation({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const profile = await getProfile(ctx, userId);
    if (profile) await ctx.db.patch(profile._id, { emailNotifications: false });
    else await ctx.db.insert("profiles", { userId, emailNotifications: false });
  },
});

const page = (message: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="ro"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${siteName()}</title><body style="font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;max-width:480px;margin:15vh auto;padding:0 24px;color:#151628"><h1 style="font-size:22px">${message}</h1><p><a href="${siteUrl("/account")}" style="color:#5b3fe4">Setările contului</a></p></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );

/** The link at the bottom of every email, and the target of mail apps' "unsubscribe" button (a POST). */
export const unsubscribeLink = httpAction(async (ctx, request) => {
  const params = new URL(request.url).searchParams;
  const userId = params.get("u");
  const token = params.get("t");
  if (!userId || !token || token !== (await unsubscribeToken(userId))) {
    return page("Linkul nu este valid.", 400);
  }
  await ctx.runMutation(internal.emails.unsubscribe, { userId });
  return page("Nu îți mai trimitem emailuri. Le poți porni oricând din cont.");
});
