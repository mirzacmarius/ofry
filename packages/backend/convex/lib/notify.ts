import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { emailEnabled } from "./email";
import { push } from "./push";

type NewNotification = Pick<Doc<"notifications">, "userId" | "kind" | "title" | "body"> & {
  listingId?: Id<"listings">;
  conversationId?: Id<"conversations">;
  savedSearchId?: Id<"savedSearches">;
};

const EMAIL_ACTION: Record<Doc<"notifications">["kind"], string> = {
  offer: "Vezi oferta",
  offer_answer: "Deschide conversația",
  price_drop: "Vezi anunțul",
  saved_search: "Vezi anunțurile noi",
  expiring: "Reînnoiește anunțul",
  moderation: "Vezi detaliile",
  review: "Deschide moderarea",
};

/** The page of the web app that a notification is about. */
function pathOf(n: NewNotification) {
  if (n.kind === "review") return "/moderation";
  if (n.kind === "moderation") return n.listingId ? "/my-ads" : "/account";
  if (n.conversationId) return `/messages/${n.conversationId}`;
  if (n.savedSearchId) return "/saved-searches";
  if (n.kind === "expiring") return "/my-ads";
  return n.listingId ? `/listing/${n.listingId}` : "/notifications";
}

/**
 * The same news for a user who is not on the site: on their devices (lib/push.ts, for those who
 * switched it on) and by email (off until email is configured).
 */
async function tell(ctx: MutationCtx, n: NewNotification) {
  const path = pathOf(n);
  await push(ctx, {
    userId: n.userId,
    title: n.title,
    body: n.body,
    path,
    // One notification on screen per subject: a second offer for a listing replaces the first.
    tag: `${n.kind}:${n.conversationId ?? n.savedSearchId ?? n.listingId ?? ""}`,
    urgent: n.conversationId !== undefined,
  });
  if (!emailEnabled()) return;
  await ctx.scheduler.runAfter(0, internal.emails.send, {
    userId: n.userId,
    subject: `${n.title} ${n.body}`.trim(),
    heading: n.title,
    lines: [n.body],
    actionLabel: EMAIL_ACTION[n.kind],
    actionPath: path,
  });
}

export async function notify(ctx: MutationCtx, n: NewNotification) {
  await ctx.db.insert("notifications", { ...n, read: false, at: Date.now() });
  await tell(ctx, n);
}

/** Folds repeated events (new matches for one saved search) into one unread row. */
export async function notifyGrouped(
  ctx: MutationCtx,
  n: NewNotification & { savedSearchId: Id<"savedSearches"> },
  text: (count: number) => { title: string; body: string },
) {
  const open = await ctx.db
    .query("notifications")
    .withIndex("by_saved_search", (i) => i.eq("savedSearchId", n.savedSearchId).eq("read", false))
    .first();
  if (open) {
    const count = (open.count ?? 1) + 1;
    await ctx.db.patch(open._id, { ...text(count), count, listingId: n.listingId, at: Date.now() });
  } else {
    await ctx.db.insert("notifications", { ...n, ...text(1), count: 1, read: false, at: Date.now() });
    // Told once, for the first match; the ones folded into it afterwards stay quiet.
    await tell(ctx, { ...n, ...text(1) });
  }
}
