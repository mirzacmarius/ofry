/**
 * Rate limits, reports that hide a listing, the moderation page, suspended accounts and blocking
 * in chat (lib/rateLimit.ts, reports.ts, moderation.ts, blocks.ts). Each test names the bug it catches.
 */
import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

type Identity = { subject: string; name?: string };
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

const ANA = "user-ana";
const BOGDAN = "user-bogdan";
const MODERATOR = "user-mara";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HIDDEN = "Anunțul este ascuns până îl verifică un moderator.";
const SUSPENDED = "Contul tău este suspendat.";
const MODERATORS_ONLY = "Doar moderatorii pot face asta.";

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
};

function setup() {
  const t = convexTest(schema, modules);
  const as = (subject: string, name = subject) => t.withIdentity({ subject, name });
  return {
    t,
    as,
    ana: as(ANA, "Ana"),
    bogdan: as(BOGDAN, "Bogdan"),
    cristi: as("user-cristi", "Cristi"),
    mara: as(MODERATOR, "Mara"),
  };
}
type Setup = ReturnType<typeof setup>;

async function listing(t: Setup["t"], sellerId = ANA, title = FIELDS.title) {
  return await t.run((ctx) =>
    ctx.db.insert("listings", {
      ...FIELDS,
      title,
      sellerId,
      sellerName: "Ana",
      status: "active",
      views: 0,
      searchText: title,
      expiresAt: Date.now() + 30 * DAY,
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

/** This many different people report the listing. */
async function report(s: Setup, listingId: Id<"listings">, people: number, from = 0) {
  for (let i = from; i < from + people; i++) {
    await s.as(`user-reporter-${i}`).mutation(api.reports.create, { listingId, reason: "fraud" });
  }
}

const stored = (t: Setup["t"], id: Id<"listings">) => t.run((ctx) => ctx.db.get(id));

async function notificationsOf(t: Setup["t"], userId: string) {
  const rows = await t.run((ctx) =>
    ctx.db
      .query("notifications")
      .withIndex("by_user", (i) => i.eq("userId", userId))
      .collect(),
  );
  return rows.map((n) => `${n.kind}: ${n.title}`);
}

/** Bogdan asks Ana about her listing. */
async function chat(s: Setup) {
  const listingId = await listing(s.t);
  const conversationId = await s.bogdan.mutation(api.messages.contactSeller, { listingId, body: "Mai este?" });
  return { listingId, conversationId };
}

beforeEach(() => {
  process.env.MODERATOR_IDS = `${MODERATOR}, user-second-moderator`;
});

afterEach(() => {
  Reflect.deleteProperty(process.env, "MODERATOR_IDS");
});

describe("rate limits", () => {
  test("the eleventh listing in an hour is refused, with the wait in Romanian, and allowed the next hour", async () => {
    // Bug: a script publishes thousands of listings from one account.
    const s = setup();
    const start = Date.now();
    setSystemTime(new Date(start));
    for (let i = 0; i < 10; i++) await s.ana.mutation(api.listings.create, FIELDS);
    await refused(s.ana.mutation(api.listings.create, FIELDS), "Ai publicat prea multe anunțuri într-un timp scurt.");
    setSystemTime(new Date(start + 40 * MINUTE));
    await refused(s.ana.mutation(api.listings.create, FIELDS), "Încearcă din nou peste 20 de minute.");
    setSystemTime(new Date(start + 57 * MINUTE));
    await refused(s.ana.mutation(api.listings.create, FIELDS), "Încearcă din nou peste 3 minute.");
    setSystemTime(new Date(start + HOUR));
    await s.ana.mutation(api.listings.create, FIELDS);
    const mine = await s.ana.query(api.listings.mine, {});
    expect(mine).toHaveLength(11);
  });

  test("one person's limit does not stop another, and a refused attempt is not counted", async () => {
    // Bug: the counter is shared between users, or keeps growing while refused so the wait never ends.
    const s = setup();
    const { conversationId } = await chat(s);
    for (let i = 0; i < 29; i++) await s.bogdan.mutation(api.messages.send, { conversationId, body: `Mesaj ${i}` });
    for (let i = 0; i < 5; i++) {
      await refused(s.bogdan.mutation(api.messages.send, { conversationId, body: "Încă unul" }), "prea multe mesaje");
    }
    await s.ana.mutation(api.messages.send, { conversationId, body: "Da, este." });
    const counters = await s.t.run((ctx) => ctx.db.query("rateLimits").collect());
    expect(counters.find((c) => c.key === `message/${MINUTE}/${BOGDAN}`)).toMatchObject({ count: 30 });
    expect(counters.find((c) => c.key === `message/${MINUTE}/${ANA}`)).toMatchObject({ count: 1 });
  });

  test("the day's limit holds after the hour's has room again", async () => {
    // Bug: only the shortest window is checked, so ten listings an hour go on all day.
    const s = setup();
    const start = Date.now();
    for (let hour = 0; hour < 3; hour++) {
      setSystemTime(new Date(start + hour * HOUR));
      for (let i = 0; i < 10; i++) await s.ana.mutation(api.listings.create, FIELDS);
    }
    setSystemTime(new Date(start + 3 * HOUR));
    await refused(s.ana.mutation(api.listings.create, FIELDS), "Încearcă din nou peste 21 de ore.");
  });

  test("visitors share one allowance on the contact form; people with an account have their own", async () => {
    // Bug: the contact form, open to everyone, is used to fill the database.
    const s = setup();
    const message = { name: "Ion", topic: "other", body: "Am o întrebare despre un anunț." };
    for (let i = 0; i < 5; i++) await s.t.mutation(api.contact.send, { ...message, email: "ion@example.com" });
    await refused(
      s.t.mutation(api.contact.send, { ...message, email: "ION@example.com" }),
      "Ne-ai scris de prea multe",
    );
    for (let i = 0; i < 55; i++) await s.t.mutation(api.contact.send, { ...message, email: `ion${i}@example.com` });
    await refused(
      s.t.mutation(api.contact.send, { ...message, email: "alt@example.com" }),
      "Am primit prea multe mesaje",
    );
    await s.ana.mutation(api.contact.send, { ...message, email: "ana@example.com" });
    const kept = await s.t.run((ctx) => ctx.db.query("contactMessages").collect());
    expect(kept).toHaveLength(61);
  });

  test("counters of windows that ended are deleted", async () => {
    // Bug: one counter per person and action stays in the database forever.
    const s = setup();
    const now = Date.now();
    await s.t.run(async (ctx) => {
      await ctx.db.insert("rateLimits", { key: "message/60000/old", windowStart: now - DAY - 1, count: 3 });
      await ctx.db.insert("rateLimits", { key: "listing/86400000/recent", windowStart: now - DAY + HOUR, count: 3 });
    });
    await s.t.mutation(internal.limits.prune, {});
    const left = await s.t.run((ctx) => ctx.db.query("rateLimits").collect());
    expect(left.map((c) => c.key)).toEqual(["listing/86400000/recent"]);
  });
});

describe("reports", () => {
  test("three people's reports take a listing off the site and tell its seller and the moderators", async () => {
    // Bug: a scam stays up however many people report it, or nobody is told it was hidden.
    const s = setup();
    const id = await listing(s.t);
    await report(s, id, 2);
    expect(await stored(s.t, id)).toMatchObject({ status: "active" });
    await report(s, id, 1, 2);
    expect(await stored(s.t, id)).toMatchObject({ status: "inactive", hiddenFrom: "active" });
    expect(await s.bogdan.query(api.listings.get, { id })).toBeNull();
    expect(await notificationsOf(s.t, ANA)).toEqual(["moderation: Anunț ascuns"]);
    expect(await notificationsOf(s.t, MODERATOR)).toEqual([
      "review: Raportare nouă",
      "review: Anunț ascuns după raportări",
    ]);
  });

  test("one person reporting again and again hides nothing", async () => {
    // Bug: repeated reports from one account count as several people.
    const s = setup();
    const id = await listing(s.t);
    for (const reason of ["fraud", "duplicate", "prohibited", "sold"] as const) {
      await s.bogdan.mutation(api.reports.create, { listingId: id, reason });
    }
    const reports = await s.t.run((ctx) => ctx.db.query("reports").collect());
    expect(reports.map((r) => r.reason)).toEqual(["sold"]);
    expect(await stored(s.t, id)).toMatchObject({ status: "active" });
  });

  test("nothing is hidden while there is no moderator to show it again", async () => {
    // Bug: three accounts take any listing down for good on a site nobody moderates yet.
    const s = setup();
    Reflect.deleteProperty(process.env, "MODERATOR_IDS");
    const id = await listing(s.t);
    await report(s, id, 5);
    expect(await stored(s.t, id)).toMatchObject({ status: "active" });
  });

  test("the seller cannot switch a hidden listing back on or renew it", async () => {
    // Bug: the seller of a reported listing puts it back with one tap.
    const s = setup();
    const id = await listing(s.t);
    await report(s, id, 3);
    await refused(s.ana.mutation(api.listings.setStatus, { id, status: "active" }), HIDDEN);
    await refused(s.ana.mutation(api.listings.setStatus, { id, status: "sold" }), HIDDEN);
    await refused(s.ana.mutation(api.listings.renew, { id }), HIDDEN);
    expect(await s.ana.query(api.listings.mine, {})).toMatchObject([{ status: "inactive" }]);
    expect((await s.ana.query(api.listings.mine, {}))[0].hiddenAt).toBeNumber();
  });
});

describe("moderation", () => {
  test("only a moderator reads the board, decides, suspends or ticks off messages", async () => {
    // Bug: any signed-in user hides listings or suspends accounts by calling the functions directly.
    const s = setup();
    const id = await listing(s.t);
    await report(s, id, 1);
    const contactId = await s.t.run((ctx) =>
      ctx.db.insert("contactMessages", { name: "Ion", email: "ion@example.com", topic: "other", body: "Salut" }),
    );
    expect(await s.t.query(api.moderation.board, {})).toBeNull();
    expect(await s.bogdan.query(api.moderation.board, {})).toBeNull();
    await refused(s.bogdan.mutation(api.moderation.decide, { listingId: id, keep: false }), MODERATORS_ONLY);
    await refused(s.bogdan.mutation(api.moderation.suspend, { userId: ANA, suspended: true }), MODERATORS_ONLY);
    await refused(s.bogdan.mutation(api.moderation.handleMessage, { id: contactId, handled: true }), MODERATORS_ONLY);
    expect(await stored(s.t, id)).toMatchObject({ status: "active" });
    expect(await s.mara.query(api.moderation.board, {})).toMatchObject({
      cases: [{ listing: { _id: id, title: FIELDS.title }, reports: [{ reason: "fraud" }] }],
      messages: [{ _id: contactId }],
    });
  });

  test("a kept listing returns as it was and the same people cannot hide it again", async () => {
    // Bug: a listing a moderator cleared is taken down again by the accounts that reported it.
    const s = setup();
    const id = await listing(s.t);
    await report(s, id, 3);
    await s.mara.mutation(api.moderation.decide, { listingId: id, keep: true });
    await report(s, id, 3);
    const after = found(await stored(s.t, id));
    expect(after).toMatchObject({ status: "active" });
    expect([after.hiddenAt, after.hiddenFrom]).toEqual([undefined, undefined]);
    expect(await notificationsOf(s.t, ANA)).toEqual(["moderation: Anunț ascuns", "moderation: Anunț vizibil din nou"]);
    expect(await s.mara.query(api.moderation.board, {})).toMatchObject({ cases: [], hidden: [] });
  });

  test("a listing a moderator hides leaves the site, stays on the board and is shown to moderators", async () => {
    // Bug: a moderator's decision does not hide the listing, or hides it from the moderator who must be able to undo it.
    const s = setup();
    const id = await listing(s.t);
    await report(s, id, 1);
    await s.mara.mutation(api.moderation.decide, { listingId: id, keep: false });
    expect(await s.bogdan.query(api.listings.get, { id })).toBeNull();
    expect(await s.mara.query(api.listings.get, { id })).toMatchObject({ title: FIELDS.title, isOwner: false });
    expect(await s.mara.query(api.moderation.board, {})).toMatchObject({ cases: [], hidden: [{ _id: id }] });
    await s.mara.mutation(api.moderation.decide, { listingId: id, keep: true });
    expect(await s.bogdan.query(api.listings.get, { id })).toMatchObject({ title: FIELDS.title });
  });

  test("a sold listing shown again is sold again, and one whose period ended starts a new one", async () => {
    // Bug: showing a hidden listing makes a sold item available, or puts back a listing the hourly job hides at once.
    const s = setup();
    const sold = await listing(s.t);
    const old = await listing(s.t);
    await s.t.run(async (ctx) => {
      await ctx.db.patch(sold, { status: "sold" });
      await ctx.db.patch(old, { expiresAt: Date.now() + DAY });
    });
    for (const listingId of [sold, old]) await s.mara.mutation(api.moderation.decide, { listingId, keep: false });
    setSystemTime(new Date(Date.now() + 2 * DAY));
    for (const listingId of [sold, old]) await s.mara.mutation(api.moderation.decide, { listingId, keep: true });
    expect(await stored(s.t, sold)).toMatchObject({ status: "sold" });
    expect(await stored(s.t, old)).toMatchObject({ status: "active", expiresAt: Date.now() + 30 * DAY });
  });

  test("a suspended account cannot publish, write, review, report or upload", async () => {
    // Bug: a suspended scammer keeps posting listings and messaging buyers.
    const s = setup();
    const { conversationId } = await chat(s);
    const other = await listing(s.t, ANA, "Trotinetă");
    await s.mara.mutation(api.moderation.suspend, { userId: BOGDAN, suspended: true });
    for (const attempt of [
      () => s.bogdan.mutation(api.listings.create, FIELDS),
      () => s.bogdan.mutation(api.messages.send, { conversationId, body: "Salut" }),
      () => s.bogdan.mutation(api.messages.contactSeller, { listingId: other, body: "Salut" }),
      () => s.bogdan.mutation(api.messages.makeOffer, { listingId: other, amount: 50000 }),
      () => s.bogdan.mutation(api.reviews.create, { conversationId, rating: 1, text: "" }),
      () => s.bogdan.mutation(api.reports.create, { listingId: other, reason: "fraud" }),
      () => s.bogdan.mutation(api.files.generateUploadUrl, {}),
    ]) {
      await refused(attempt(), SUSPENDED);
    }
    expect(await s.bogdan.query(api.account.me, {})).toMatchObject({ suspended: true, isModerator: false });
    expect(await notificationsOf(s.t, BOGDAN)).toEqual(["moderation: Cont suspendat"]);
  });

  test("a suspension hides the account's listings and lifting it brings back only those", async () => {
    // Bug: a suspended seller's listings stay on the site, or lifting the suspension also shows a listing hidden for its own reasons.
    const s = setup();
    const house = await listing(s.t);
    const scam = await listing(s.t, ANA, "iPhone la 100 lei");
    await s.mara.mutation(api.moderation.decide, { listingId: scam, keep: false });
    setSystemTime(new Date(Date.now() + MINUTE));
    await s.mara.mutation(api.moderation.suspend, { userId: ANA, suspended: true });
    expect(await s.bogdan.query(api.listings.get, { id: house })).toBeNull();
    await refused(
      s.mara.mutation(api.moderation.decide, { listingId: house, keep: true }),
      "Reactivează mai întâi contul.",
    );
    expect(await s.mara.query(api.moderation.board, {})).toMatchObject({ suspended: [{ userId: ANA, name: "Ana" }] });
    await s.mara.mutation(api.moderation.suspend, { userId: ANA, suspended: false });
    expect(await stored(s.t, house)).toMatchObject({ status: "active" });
    expect(await stored(s.t, scam)).toMatchObject({ status: "inactive", hiddenFrom: "active" });
  });

  test("a moderator cannot be suspended", async () => {
    // Bug: one moderator, or a mistake, locks every moderator out.
    const s = setup();
    await refused(
      s.mara.mutation(api.moderation.suspend, { userId: "user-second-moderator", suspended: true }),
      "Un moderator nu poate fi suspendat.",
    );
    await refused(
      s.mara.mutation(api.moderation.suspend, { userId: MODERATOR, suspended: true }),
      "Un moderator nu poate fi suspendat.",
    );
  });

  test("contact messages reach the board, with one notification until it is read", async () => {
    // Bug: messages from the contact page are seen by nobody, or each one sends its own notification.
    const s = setup();
    const message = { name: "Ion", email: "ion@example.com", topic: "other" };
    await s.t.mutation(api.contact.send, { ...message, body: "Nu pot intra în cont." });
    await s.t.mutation(api.contact.send, { ...message, body: "Am reușit, mulțumesc." });
    expect(await notificationsOf(s.t, MODERATOR)).toEqual(["review: Mesaj nou din pagina Contact"]);
    const board = found(await s.mara.query(api.moderation.board, {}));
    expect(board.messages.map((m) => m.body)).toEqual(["Am reușit, mulțumesc.", "Nu pot intra în cont."]);
    await s.mara.mutation(api.moderation.handleMessage, { id: board.messages[0]._id, handled: true });
    expect((await s.mara.query(api.moderation.board, {}))?.messages).toHaveLength(1);
  });
});

describe("blocking", () => {
  test("after a block neither person can write, send a photo, make or answer an offer", async () => {
    // Bug: a blocked buyer keeps writing to the seller, in the same conversation or through an offer.
    const s = setup();
    const { listingId, conversationId } = await chat(s);
    await s.bogdan.mutation(api.messages.makeOffer, { listingId, amount: 70000 });
    const image = await s.t.run((ctx) => ctx.storage.store(new Blob(["jpeg"], { type: "image/jpeg" })));
    const offer = await s.t.run((ctx) =>
      ctx.db
        .query("messages")
        .filter((f) => f.eq(f.field("kind"), "offer"))
        .unique(),
    );
    await s.ana.mutation(api.blocks.set, { conversationId, blocked: true });
    const theirs = "Nu îi mai poți scrie acestui utilizator.";
    const mine = "Ai blocat acest utilizator.";
    await refused(s.bogdan.mutation(api.messages.send, { conversationId, body: "Alo?" }), theirs);
    await refused(s.bogdan.mutation(api.messages.sendImage, { conversationId, storageId: image }), theirs);
    await refused(s.bogdan.mutation(api.messages.makeOffer, { listingId, amount: 75000 }), theirs);
    await refused(s.ana.mutation(api.messages.send, { conversationId, body: "Gata." }), mine);
    await refused(s.ana.mutation(api.messages.respondToOffer, { messageId: found(offer)._id, accept: true }), mine);
  });

  test("a blocked buyer cannot start a conversation about the seller's other listings", async () => {
    // Bug: the block covers one conversation, so the buyer writes again from another listing.
    const s = setup();
    const { conversationId } = await chat(s);
    const other = await listing(s.t, ANA, "Trotinetă");
    await s.ana.mutation(api.blocks.set, { conversationId, blocked: true });
    await refused(
      s.bogdan.mutation(api.messages.contactSeller, { listingId: other, body: "Și trotineta?" }),
      "Nu îi mai poți scrie acestui utilizator.",
    );
    const conversations = await s.t.run((ctx) => ctx.db.query("conversations").collect());
    expect(conversations).toHaveLength(1);
  });

  test("the conversation says who blocked, and unblocking lets both write again", async () => {
    // Bug: the chat offers a composer that always fails, or an unblock leaves the conversation closed.
    const s = setup();
    const { conversationId } = await chat(s);
    await s.ana.mutation(api.blocks.set, { conversationId, blocked: true });
    await s.ana.mutation(api.blocks.set, { conversationId, blocked: true });
    expect(await s.ana.query(api.messages.thread, { conversationId })).toMatchObject({
      blocked: true,
      canWrite: false,
    });
    expect(await s.bogdan.query(api.messages.thread, { conversationId })).toMatchObject({
      blocked: false,
      canWrite: false,
    });
    expect(await s.ana.query(api.blocks.list, {})).toMatchObject([{ name: "Bogdan" }]);
    await s.ana.mutation(api.blocks.set, { conversationId, blocked: false });
    await s.bogdan.mutation(api.messages.send, { conversationId, body: "Mulțumesc." });
    expect(await s.bogdan.query(api.messages.thread, { conversationId })).toMatchObject({ canWrite: true });
  });

  test("only someone in the conversation can block through it, and only the blocker unblocks", async () => {
    // Bug: a stranger blocks two people from each other, or the blocked person removes the block.
    const s = setup();
    const { conversationId } = await chat(s);
    await refused(
      s.cristi.mutation(api.blocks.set, { conversationId, blocked: true }),
      "Conversația nu a fost găsită.",
    );
    await s.ana.mutation(api.blocks.set, { conversationId, blocked: true });
    const [block] = await s.ana.query(api.blocks.list, {});
    await refused(s.bogdan.mutation(api.blocks.remove, { id: block._id }), "Nu am găsit pe cine să deblochez.");
    await s.bogdan.mutation(api.blocks.set, { conversationId, blocked: false });
    expect(await s.t.run((ctx) => ctx.db.query("blocks").collect())).toHaveLength(1);
    await s.ana.mutation(api.blocks.remove, { id: block._id });
    expect(await s.t.run((ctx) => ctx.db.query("blocks").collect())).toHaveLength(0);
  });

  test("deleting an account removes its blocks, both ways", async () => {
    // Bug: a deleted account's id stays in other people's block lists, or its own list outlives it.
    const s = setup();
    const { conversationId } = await chat(s);
    await s.ana.mutation(api.blocks.set, { conversationId, blocked: true });
    await s.bogdan.mutation(api.blocks.set, { conversationId, blocked: true });
    await s.t.mutation(internal.account.purgeUserData, { userId: BOGDAN });
    expect(await s.t.run((ctx) => ctx.db.query("blocks").collect())).toHaveLength(0);
  });
});
