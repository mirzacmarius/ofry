// Notifications on the device (web push): the parts that run with the database. The sending
// itself is in pushNode.ts; the switch is in the account page of the web app.

import { internal } from "../_generated/api";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { clip } from "./email";

/**
 * A chat message is pushed only if it is still unread this long after it was sent, so someone
 * reading the conversation gets none (the open page marks each message read as it arrives).
 */
export const MESSAGE_PUSH_DELAY_MS = 15_000;

/** The newest of a user's devices kept; a script cannot grow the list without end. */
export const MAX_DEVICES = 10;

/**
 * Whether an address belongs to a browser's push service. The server sends requests to these
 * addresses, so anything else (an address inside a private network, someone's own server) is
 * refused: Chrome and the browsers built on it, Firefox, Safari, Edge.
 */
export function isPushService(endpoint: string) {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return false;
  const host = url.hostname;
  return (
    host === "fcm.googleapis.com" ||
    host === "jmt17.google.com" ||
    host === "updates.push.services.mozilla.com" ||
    host.endsWith(".push.apple.com") ||
    host.endsWith(".notify.windows.com")
  );
}

/** A browser's public key (65 bytes, uncompressed point) and its secret (16 bytes), base64url. */
export const isBrowserKey = (p256dh: string, auth: string) => /^B[\w-]{86}$/.test(p256dh) && /^[\w-]{22}$/.test(auth);

export type PushMessage = {
  userId: string;
  title: string;
  body: string;
  /** The page a press on the notification opens, e.g. /messages/abc. */
  path: string;
  /** A newer notification with the same tag replaces the one on screen. */
  tag: string;
  /** For what someone is waiting on (a message, an offer): delivered even to a phone that is saving battery. */
  urgent: boolean;
};

export const hasDevice = async (ctx: QueryCtx | MutationCtx, userId: string) =>
  (await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_user", (i) => i.eq("userId", userId))
    .first()) !== null;

/** Sends to the user's devices; nothing is scheduled for a user with none. */
export async function push(ctx: MutationCtx, m: PushMessage) {
  if (!(await hasDevice(ctx, m.userId))) return;
  await ctx.scheduler.runAfter(0, internal.pushNode.send, {
    ...m,
    title: clip(m.title, 80),
    body: clip(m.body, 240),
  });
}
