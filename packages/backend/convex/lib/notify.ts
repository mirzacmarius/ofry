import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { emailEnabled } from "./email";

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

/** The same news by email, for a user who is not on the site (off until email is configured). */
async function email(ctx: MutationCtx, n: NewNotification) {
  if (!emailEnabled()) return;
  const actionPath =
    n.kind === "review"
      ? "/moderation"
      : n.kind === "moderation"
        ? n.listingId
          ? "/my-ads"
          : "/account"
        : n.conversationId
          ? `/messages/${n.conversationId}`
          : n.savedSearchId
            ? "/saved-searches"
            : n.kind === "expiring"
              ? "/my-ads"
              : n.listingId
                ? `/listing/${n.listingId}`
                : "/notifications";
  await ctx.scheduler.runAfter(0, internal.emails.send, {
    userId: n.userId,
    subject: `${n.title} ${n.body}`.trim(),
    heading: n.title,
    lines: [n.body],
    actionLabel: EMAIL_ACTION[n.kind],
    actionPath,
  });
}

export async function notify(ctx: MutationCtx, n: NewNotification) {
  await ctx.db.insert("notifications", { ...n, read: false, at: Date.now() });
  await email(ctx, n);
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
    // One email for the first match; the ones folded into it afterwards send none.
    await email(ctx, { ...n, ...text(1) });
  }
}
