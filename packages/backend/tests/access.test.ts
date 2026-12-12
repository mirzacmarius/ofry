/**
 * Who may read and change what. Each test names the bug it catches.
 *
 * Better Auth is replaced by the test identity (`t.withIdentity`), so the real
 * lib/session.ts and every function above it run unchanged.
 */
import { afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

type Identity = { subject: string; name?: string; email?: string };
type AuthCtx = { auth: { getUserIdentity(): Promise<Identity | null> } };

void mock.module("../convex/auth", () => ({
  authComponent: {
    async safeGetAuthUser(ctx: AuthCtx) {
      const identity = await ctx.auth.getUserIdentity();
      return identity
        ? { _id: identity.subject, name: identity.name ?? "", email: `${identity.subject}@ofry.test` }
        : null;
    },
  },
}));

const convexDir = new URL("../convex/", import.meta.url);
const modules = Object.fromEntries(
  readdirSync(convexDir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|js)$/.test(file) && !file.endsWith(".d.ts"))
    .map((file) => [`../convex/${file}`, () => import(new URL(file, convexDir).href)]),
);

const SELLER = { subject: "user-ana", name: "Ana" };
const BUYER = { subject: "user-bogdan", name: "Bogdan" };
const STRANGER = { subject: "user-cristi", name: "Cristi" };
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGN_IN = "Trebuie să fii autentificat.";

const FIELDS = {
  title: "Casă cu grădină",
  description: "Aproape de centru.",
  price: 90000,
  negotiable: true,
  category: "imobiliare",
  subcategory: "case",
  county: "Cluj",
  city: "Cluj-Napoca",
  images: [] as Id<"_storage">[],
  phone: "0700 000 001",
};

function setup() {
  const t = convexTest(schema, modules);
  return { t, ana: t.withIdentity(SELLER), bogdan: t.withIdentity(BUYER), cristi: t.withIdentity(STRANGER) };
}
type Setup = ReturnType<typeof setup>;

async function listing(
  t: Setup["t"],
  extra: Partial<{ status: "active" | "sold" | "inactive"; expiresAt: number; images: Id<"_storage">[] }> = {},
) {
  return await t.run((ctx) =>
    ctx.db.insert("listings", {
      ...FIELDS,
      sellerId: SELLER.subject,
      sellerName: SELLER.name,
      status: "active",
      views: 0,
      searchText: FIELDS.title,
      expiresAt: Date.now() + 30 * DAY_MS,
      ...extra,
    }),
  );
}

/** Awaits a call that must fail with this message. */
async function refused(call: Promise<unknown>, message: string) {
  const error: unknown = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error instanceof Error ? error.message : error).toContain(message);
}

function found<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("Test data is missing.");
  return value;
}

async function photo(t: Setup["t"]) {
  return await t.run((ctx) => ctx.storage.store(new Blob(["jpeg"], { type: "image/jpeg" })));
}

/** Bogdan asks Ana about her listing. */
async function chat({ t, bogdan }: Setup) {
  const listingId = await listing(t);
  const conversationId = await bogdan.mutation(api.messages.contactSeller, {
    listingId,
    body: "Mai este disponibilă?",
  });
  return { listingId, conversationId };
}

afterEach(() => setSystemTime());

describe("listings", () => {
  test("only the owner can edit, sell, renew or delete a listing", async () => {
    // Bug: getOwned stops comparing sellerId, so anyone can change or delete any listing.
    const s = setup();
    const id = await listing(s.t, { expiresAt: Date.now() + DAY_MS });
    const attempts = [
      () => s.cristi.mutation(api.listings.update, { id, ...FIELDS, title: "Altceva" }),
      () => s.cristi.mutation(api.listings.setStatus, { id, status: "sold" }),
      () => s.cristi.mutation(api.listings.renew, { id }),
      () => s.cristi.mutation(api.listings.remove, { id }),
    ];
    for (const attempt of attempts) await refused(attempt(), "Anunțul nu a fost găsit.");
    expect(await s.t.run((ctx) => ctx.db.get(id))).toMatchObject({ title: FIELDS.title, status: "active" });

    await s.ana.mutation(api.listings.update, { id, ...FIELDS, title: "Casă renovată" });
    await s.ana.mutation(api.listings.renew, { id });
    await s.ana.mutation(api.listings.remove, { id });
    expect(await s.t.run((ctx) => ctx.db.get(id))).toBeNull();
  });

  test("an inactive listing is shown only to its owner", async () => {
    // Bug: get returns switched-off or expired listings to buyers.
    const s = setup();
    const id = await listing(s.t, { status: "inactive" });
    expect(await s.t.query(api.listings.get, { id })).toBeNull();
    expect(await s.bogdan.query(api.listings.get, { id })).toBeNull();
    expect(await s.ana.query(api.listings.get, { id })).toMatchObject({ isOwner: true });
  });

  test("the phone number is hidden when signed out, photo ids from everyone but the owner", async () => {
    // Bug: scrapers read phone numbers, or a stranger gets storage ids to reuse or delete the seller's photos.
    const s = setup();
    const id = await listing(s.t, { images: [await photo(s.t)] });
    const signedOut = await s.t.query(api.listings.get, { id });
    const buyer = await s.bogdan.query(api.listings.get, { id });
    const owner = await s.ana.query(api.listings.get, { id });
    expect(signedOut?.phone).toBe("hidden");
    expect(buyer?.phone).toBe(FIELDS.phone);
    expect([signedOut, buyer].map((l) => l?.images[0]?.storageId)).toEqual([null, null]);
    expect(owner?.images[0]?.storageId).toBeString();
  });

  test("a listing cannot take a photo that was uploaded earlier", async () => {
    // Bug: checkFreshImages is dropped, so a stranger attaches another listing's photo and deletes it with their own listing.
    const s = setup();
    const old = await photo(s.t);
    setSystemTime(new Date(Date.now() + 7 * 60 * 60 * 1000));
    await refused(
      s.cristi.mutation(api.listings.create, { ...FIELDS, images: [old] }),
      "O poză nu a putut fi folosită.",
    );
  });

  test("the seller's own visits do not count as views", async () => {
    // Bug: a seller reloading their listing inflates its view count and stats.
    const s = setup();
    const id = await listing(s.t);
    await s.ana.mutation(api.listings.recordView, { id });
    await s.bogdan.mutation(api.listings.recordView, { id });
    await s.t.mutation(api.listings.recordView, { id });
    expect(await s.ana.query(api.listings.viewCount, { id })).toBe(2);
  });
});

describe("messages", () => {
  test("only the buyer and the seller can read or write a conversation", async () => {
    // Bug: thread or ownConversation stops checking participants, so anyone with a conversation id reads or posts in it.
    const s = setup();
    const { conversationId } = await chat(s);
    const image = await photo(s.t);

    expect(await s.t.query(api.messages.thread, { conversationId })).toBeNull();
    expect(await s.cristi.query(api.messages.thread, { conversationId })).toBeNull();
    await refused(
      s.cristi.mutation(api.messages.send, { conversationId, body: "Salut" }),
      "Conversația nu a fost găsită.",
    );
    await refused(
      s.cristi.mutation(api.messages.sendImage, { conversationId, storageId: image }),
      "Conversația nu a fost găsită.",
    );
    const before = await s.t.run((ctx) => ctx.db.get(conversationId));
    await s.cristi.mutation(api.messages.markRead, { conversationId });
    expect(await s.t.run((ctx) => ctx.db.get(conversationId))).toEqual(before);

    await s.ana.mutation(api.messages.send, { conversationId, body: "Da, este." });
    expect((await s.bogdan.query(api.messages.thread, { conversationId }))?.messages).toHaveLength(2);
  });

  test("a seller cannot message or make an offer on their own listing", async () => {
    // Bug: a seller opens a chat with themselves, replies to it and leaves themselves a review.
    const s = setup();
    const listingId = await listing(s.t);
    await refused(
      s.ana.mutation(api.messages.contactSeller, { listingId, body: "Test" }),
      "Nu îți poți trimite mesaje ție.",
    );
    await refused(
      s.ana.mutation(api.messages.makeOffer, { listingId, amount: 1000 }),
      "Nu îți poți trimite mesaje ție.",
    );
  });

  test("only the seller answers an offer, and only once", async () => {
    // Bug: the buyer accepts their own offer, a stranger answers it, or an answer is changed later.
    const s = setup();
    const listingId = await listing(s.t);
    const conversationId = await s.bogdan.mutation(api.messages.makeOffer, { listingId, amount: 80000 });
    const offer = await s.t.run((ctx) =>
      ctx.db
        .query("messages")
        .withIndex("by_conversation", (i) => i.eq("conversationId", conversationId))
        .filter((f) => f.eq(f.field("kind"), "offer"))
        .unique(),
    );
    const messageId = found(offer)._id;

    await refused(
      s.bogdan.mutation(api.messages.respondToOffer, { messageId, accept: true }),
      "Doar vânzătorul poate răspunde la ofertă.",
    );
    await refused(
      s.cristi.mutation(api.messages.respondToOffer, { messageId, accept: true }),
      "Conversația nu a fost găsită.",
    );
    await s.ana.mutation(api.messages.respondToOffer, { messageId, accept: true });
    await refused(
      s.ana.mutation(api.messages.respondToOffer, { messageId, accept: false }),
      "Ai răspuns deja la această ofertă.",
    );
  });
});

describe("reviews", () => {
  test("only the buyer reviews, after the seller replied, once per conversation", async () => {
    // Bug: reviews from strangers, from the seller, before any contact, or several from one chat.
    const s = setup();
    const { conversationId } = await chat(s);
    const review = { conversationId, rating: 5, text: "Totul a fost bine." };

    await refused(
      s.bogdan.mutation(api.reviews.create, review),
      "Poți lăsa o recenzie după ce vânzătorul îți răspunde.",
    );
    await s.ana.mutation(api.messages.send, { conversationId, body: "Da, este." });
    await refused(s.ana.mutation(api.reviews.create, review), "Poți evalua doar vânzătorii cu care ai vorbit.");
    await refused(s.cristi.mutation(api.reviews.create, review), "Poți evalua doar vânzătorii cu care ai vorbit.");
    await s.bogdan.mutation(api.reviews.create, review);
    await refused(
      s.bogdan.mutation(api.reviews.create, review),
      "Ai lăsat deja o recenzie pentru această conversație.",
    );
  });
});

describe("other people's data", () => {
  test("a saved search or a notification changes only for its owner", async () => {
    // Bug: owned() or markRead stops checking userId, so anyone deletes, mutes or clears another user's alerts.
    const s = setup();
    const { savedSearchId, notificationId } = await s.t.run(async (ctx) => {
      const savedSearchId = await ctx.db.insert("savedSearches", {
        userId: SELLER.subject,
        q: "casă",
        notify: true,
        newCount: 3,
        lastSeenAt: 0,
      });
      const notificationId = await ctx.db.insert("notifications", {
        userId: SELLER.subject,
        kind: "saved_search",
        title: "Anunțuri noi",
        body: "3 anunțuri",
        savedSearchId,
        read: false,
        at: 0,
      });
      return { savedSearchId, notificationId };
    });
    for (const attempt of [
      () => s.cristi.mutation(api.savedSearches.remove, { id: savedSearchId }),
      () => s.cristi.mutation(api.savedSearches.setNotify, { id: savedSearchId, notify: false }),
      () => s.cristi.mutation(api.savedSearches.markSeen, { id: savedSearchId }),
    ]) {
      await refused(attempt(), "Căutarea nu a fost găsită.");
    }
    await s.cristi.mutation(api.notifications.markRead, { id: notificationId });
    await s.cristi.mutation(api.notifications.markAllRead, {});

    expect(await s.t.run((ctx) => ctx.db.get(savedSearchId))).toMatchObject({ notify: true, newCount: 3 });
    expect(await s.t.run((ctx) => ctx.db.get(notificationId))).toMatchObject({ read: false });
  });
});

/** Every public mutation a signed-out visitor may call, with the reason. */
const OPEN_TO_SIGNED_OUT: Record<string, string> = {
  "contact:send": "the contact form works without an account",
  "listings:recordView": "visits by signed-out buyers count as views",
};

/** One call per public mutation that needs an account. */
const NEEDS_ACCOUNT: Record<
  string,
  (s: Setup, ids: Awaited<ReturnType<typeof chat>> & { image: Id<"_storage"> }) => Promise<unknown>
> = {
  "account:setAvatar": ({ t }) => t.mutation(api.account.setAvatar, { storageId: null }),
  "account:setEmailNotifications": ({ t }) => t.mutation(api.account.setEmailNotifications, { on: false }),
  "account:syncName": ({ t }) => t.mutation(api.account.syncName, {}),
  "account:updateProfile": ({ t }) =>
    t.mutation(api.account.updateProfile, { phone: "", county: "", city: "", bio: "" }),
  "blocks:remove": async ({ t }) => {
    const id = await t.run((ctx) =>
      ctx.db.insert("blocks", { blockerId: SELLER.subject, blockedId: BUYER.subject, blockedName: BUYER.name }),
    );
    return await t.mutation(api.blocks.remove, { id });
  },
  "blocks:set": ({ t }, { conversationId }) => t.mutation(api.blocks.set, { conversationId, blocked: true }),
  "favorites:toggle": ({ t }, { listingId }) => t.mutation(api.favorites.toggle, { listingId }),
  "files:generateUploadUrl": ({ t }) => t.mutation(api.files.generateUploadUrl, {}),
  "listings:create": ({ t }) => t.mutation(api.listings.create, FIELDS),
  "listings:remove": ({ t }, { listingId }) => t.mutation(api.listings.remove, { id: listingId }),
  "listings:renew": ({ t }, { listingId }) => t.mutation(api.listings.renew, { id: listingId }),
  "listings:setStatus": ({ t }, { listingId }) => t.mutation(api.listings.setStatus, { id: listingId, status: "sold" }),
  "listings:update": ({ t }, { listingId }) => t.mutation(api.listings.update, { id: listingId, ...FIELDS }),
  "messages:contactSeller": ({ t }, { listingId }) =>
    t.mutation(api.messages.contactSeller, { listingId, body: "Salut" }),
  "messages:makeOffer": ({ t }, { listingId }) => t.mutation(api.messages.makeOffer, { listingId, amount: 1000 }),
  "messages:markRead": ({ t }, { conversationId }) => t.mutation(api.messages.markRead, { conversationId }),
  "messages:respondToOffer": async ({ t }, { conversationId }) => {
    const messageId = await t.run((ctx) =>
      ctx.db.insert("messages", {
        conversationId,
        senderId: BUYER.subject,
        body: "",
        kind: "offer",
        offerAmount: 1000,
        offerStatus: "pending",
      }),
    );
    return await t.mutation(api.messages.respondToOffer, { messageId, accept: true });
  },
  "messages:send": ({ t }, { conversationId }) => t.mutation(api.messages.send, { conversationId, body: "Salut" }),
  "messages:sendImage": ({ t }, { conversationId, image }) =>
    t.mutation(api.messages.sendImage, { conversationId, storageId: image }),
  "moderation:decide": ({ t }, { listingId }) => t.mutation(api.moderation.decide, { listingId, keep: false }),
  "moderation:handleMessage": async ({ t }) => {
    const id = await t.run((ctx) =>
      ctx.db.insert("contactMessages", { name: "Ion", email: "ion@ofry.test", topic: "other", body: "Salut" }),
    );
    return await t.mutation(api.moderation.handleMessage, { id, handled: true });
  },
  "moderation:suspend": ({ t }) => t.mutation(api.moderation.suspend, { userId: SELLER.subject, suspended: true }),
  "notifications:markAllRead": ({ t }) => t.mutation(api.notifications.markAllRead, {}),
  "notifications:markRead": async ({ t }) => {
    const id = await t.run((ctx) =>
      ctx.db.insert("notifications", {
        userId: SELLER.subject,
        kind: "offer",
        title: "Ofertă",
        body: "",
        read: false,
        at: 0,
      }),
    );
    return await t.mutation(api.notifications.markRead, { id });
  },
  "push:subscribe": ({ t }) =>
    t.mutation(api.push.subscribe, {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      p256dh: `B${"a".repeat(86)}`,
      auth: "a".repeat(22),
    }),
  "push:unsubscribe": ({ t }) =>
    t.mutation(api.push.unsubscribe, { endpoint: "https://fcm.googleapis.com/fcm/send/abc" }),
  "reports:create": ({ t }, { listingId }) => t.mutation(api.reports.create, { listingId, reason: "fraud" }),
  "reviews:create": ({ t }, { conversationId }) =>
    t.mutation(api.reviews.create, { conversationId, rating: 5, text: "" }),
  "savedSearches:markSeen": async ({ t }) => t.mutation(api.savedSearches.markSeen, { id: await savedSearch(t) }),
  "savedSearches:remove": async ({ t }) => t.mutation(api.savedSearches.remove, { id: await savedSearch(t) }),
  "savedSearches:save": ({ t }) => t.mutation(api.savedSearches.save, { q: "casă" }),
  "savedSearches:setNotify": async ({ t }) =>
    t.mutation(api.savedSearches.setNotify, { id: await savedSearch(t), notify: false }),
};

async function savedSearch(t: Setup["t"]) {
  return await t.run((ctx) =>
    ctx.db.insert("savedSearches", { userId: SELLER.subject, q: "casă", notify: true, newCount: 0, lastSeenAt: 0 }),
  );
}

describe("signed-out visitors", () => {
  test("every public mutation needs an account unless it is listed as open", async () => {
    // Bug: a new mutation ships without requireUser and accepts anonymous writes.
    const publicMutations: string[] = [];
    for (const [path, load] of Object.entries(modules)) {
      const name = path.replace(/^\.\.\/convex\//, "").replace(/\.(ts|js)$/, "");
      // These configure the app, auth and HTTP routes; they only load inside Convex.
      if (name.startsWith("_generated/") || name.endsWith(".config") || name === "http") continue;
      for (const [fn, value] of Object.entries(
        (await load()) as Record<string, { isMutation?: boolean; isPublic?: boolean } | null | undefined>,
      )) {
        if (value?.isMutation && value.isPublic) publicMutations.push(`${name}:${fn}`);
      }
    }
    const listed = [...Object.keys(NEEDS_ACCOUNT), ...Object.keys(OPEN_TO_SIGNED_OUT)].sort();
    // A new mutation fails here: add it to NEEDS_ACCOUNT, or to OPEN_TO_SIGNED_OUT with the reason it is open.
    expect(publicMutations.sort()).toEqual(listed);
  });

  test.each(Object.entries(NEEDS_ACCOUNT))("%s refuses a signed-out visitor", async (_name, call) => {
    // Bug: this mutation forgets requireUser.
    const s = setup();
    const ids = { ...(await chat(s)), image: await photo(s.t) };
    await refused(call(s, ids), SIGN_IN);
  });
});
