/** Emails for what happens while a user is away (convex/emails.ts, lib/email.ts). Each test names the bug it catches. */
import { afterEach, beforeEach, describe, expect, jest, mock, setSystemTime, test } from "bun:test";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { renderEmail, unsubscribeToken } from "../convex/lib/email";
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
    // As the real component: an id that is not an account's (a demo seller's) throws.
    getAnyUserById(_ctx: unknown, id: string) {
      if (!id.startsWith("user-")) throw new Error("Invalid id");
      return Promise.resolve({ _id: id, email: `${id}@ofry.test` });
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
const EMAIL_ENV = {
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "Ofry <noreply@ofry.test>",
  SITE_URL: "https://ofry.test",
  CONVEX_SITE_URL: "https://ofry.convex.test",
  BETTER_AUTH_SECRET: "test-secret",
};

type Sent = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
};
const sent: Sent[] = [];
const realFetch = globalThis.fetch;

/** Email configured, Resend answering 200 and recording what it was asked to send. */
function withEmail() {
  Object.assign(process.env, EMAIL_ENV);
  globalThis.fetch = Object.assign(
    (_url: unknown, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)) as Sent);
      return Promise.resolve(new Response("{}"));
    },
    { preconnect: realFetch.preconnect },
  );
}

beforeEach(() => {
  sent.length = 0;
  for (const key of Object.keys(EMAIL_ENV)) Reflect.deleteProperty(process.env, key);
  // The delayed check of each message runs on the test's own clock.
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = realFetch;
  for (const key of Object.keys(EMAIL_ENV)) Reflect.deleteProperty(process.env, key);
});

function setup() {
  const t = convexTest(schema, modules);
  return {
    t,
    ana: t.withIdentity({ subject: ANA, name: "Ana" }),
    bogdan: t.withIdentity({ subject: BOGDAN, name: "Bogdan" }),
  };
}
type Setup = ReturnType<typeof setup>;

async function listing(t: Setup["t"], sellerId = ANA) {
  return await t.run((ctx) =>
    ctx.db.insert("listings", {
      title: "Bicicletă de oraș",
      description: "",
      price: 500,
      negotiable: true,
      category: "sport-hobby",
      subcategory: "biciclete",
      county: "Cluj",
      city: "Cluj-Napoca",
      images: [] as Id<"_storage">[],
      sellerId,
      sellerName: "Ana",
      status: "active",
      views: 0,
      searchText: "bicicleta",
    }),
  );
}

/** Runs everything scheduled so far, the delayed checks included. */
const later = (t: Setup["t"]) => t.finishAllScheduledFunctions(() => jest.runAllTimers());

/** Minutes after a fixed start, so that "read" and "sent" never share a millisecond. */
const at = (minutes: number) => setSystemTime(new Date(Date.UTC(2026, 11, 1, 10, minutes)));

describe("email about a chat message", () => {
  test("a message still unread minutes later is emailed to the other person, once per stretch of unread messages", async () => {
    // Bug: a seller never learns that a buyer wrote; or gets one email per message of a long question.
    const s = setup();
    withEmail();
    at(0);
    const conversationId = await s.bogdan.mutation(api.messages.contactSeller, {
      listingId: await listing(s.t),
      body: "Mai este disponibilă?",
    });
    at(1);
    await s.bogdan.mutation(api.messages.send, { conversationId, body: "Pot veni azi." });
    await later(s.t);
    expect(sent.map((e) => [e.to, e.subject])).toEqual([
      [[`${ANA}@ofry.test`], "Bogdan ți-a scris despre „Bicicletă de oraș”"],
    ]);
    expect(sent[0]?.text).toContain(`https://ofry.test/messages/${conversationId}`);

    // She reads, he writes again: a new stretch, a new email.
    at(10);
    await s.ana.mutation(api.messages.markRead, { conversationId });
    at(11);
    await s.bogdan.mutation(api.messages.send, { conversationId, body: "Mai ești acolo?" });
    await later(s.t);
    expect(sent).toHaveLength(2);
  });

  test("no email for a message read in time, to a user who switched emails off, or to a demo seller", async () => {
    // Bug: someone chatting live gets an email for every line; "off" in the account is ignored.
    const s = setup();
    withEmail();
    at(0);
    const conversationId = await s.bogdan.mutation(api.messages.contactSeller, {
      listingId: await listing(s.t),
      body: "Salut",
    });
    at(1);
    await s.ana.mutation(api.messages.markRead, { conversationId });
    await later(s.t);

    await s.ana.mutation(api.account.setEmailNotifications, { on: false });
    at(5);
    await s.bogdan.mutation(api.messages.send, { conversationId, body: "Încă o întrebare" });
    await s.bogdan.mutation(api.messages.contactSeller, { listingId: await listing(s.t, "seed:maria"), body: "Salut" });
    await later(s.t);
    expect(sent).toEqual([]);
  });

  test("an offer and its answer send one email each, with no second one for the chat line", async () => {
    // Bug: the offer's notification and its chat message both email the seller.
    const s = setup();
    withEmail();
    const conversationId = await s.bogdan.mutation(api.messages.makeOffer, {
      listingId: await listing(s.t),
      amount: 400,
    });
    await later(s.t);
    const offer = await s.t.run((ctx) => ctx.db.query("messages").first());
    if (!offer) throw new Error("Test data is missing.");
    await s.ana.mutation(api.messages.respondToOffer, { messageId: offer._id, accept: true });
    await later(s.t);
    expect(sent.map((e) => [e.to[0], e.subject])).toEqual([
      [`${ANA}@ofry.test`, "Bogdan ți-a făcut o ofertă de 400 lei pentru Bicicletă de oraș"],
      [`${BOGDAN}@ofry.test`, "Ofertă acceptată Ana a acceptat oferta ta de 400 lei"],
    ]);
    expect(sent[0]?.text).toContain(`https://ofry.test/messages/${conversationId}`);
  });

  test("while email is not configured nothing is scheduled and nothing is sent", async () => {
    // Bug: without a provider every message queues a function that fails, or calls the provider with no key.
    const s = setup();
    globalThis.fetch = Object.assign(() => Promise.reject(new Error("No request expected.")), {
      preconnect: realFetch.preconnect,
    });
    await s.bogdan.mutation(api.messages.contactSeller, { listingId: await listing(s.t), body: "Salut" });
    await s.bogdan.mutation(api.messages.makeOffer, { listingId: await listing(s.t), amount: 400 });
    const scheduled = await s.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.map((f) => f.name).filter((name) => name.startsWith("emails"))).toEqual([]);
    expect({ enabled: await s.t.query(api.emails.enabled, {}) }).toEqual({ enabled: false });
  });
});

describe("unsubscribe link and email body", () => {
  test("every email carries a link signed for its reader, and using it switches their emails off", async () => {
    // Bug: the link works with any user's id, so anyone can silence someone else; or it does nothing.
    const s = setup();
    withEmail();
    await s.bogdan.mutation(api.messages.contactSeller, { listingId: await listing(s.t), body: "Salut" });
    await later(s.t);
    const link = `https://ofry.convex.test/email/unsubscribe?u=${ANA}&t=${await unsubscribeToken(ANA)}`;
    expect(sent[0]?.headers).toEqual({
      "List-Unsubscribe": `<${link}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(await unsubscribeToken(BOGDAN)).not.toBe(await unsubscribeToken(ANA));

    await s.t.mutation(internal.emails.unsubscribe, { userId: ANA });
    expect(await s.t.query(internal.emails.recipient, { userId: ANA })).toBeNull();
    expect(await s.ana.query(api.account.me, {})).toMatchObject({ emailNotifications: false });
  });

  test("text typed by a user cannot add markup to an email", () => {
    // Bug: a message like <a href=...> becomes a live link in the email the other person trusts.
    const { html } = renderEmail({
      to: "ana@ofry.test",
      subject: "",
      heading: "Ai un mesaj de la <b>Bogdan</b>",
      lines: ['<a href="https://evil.test">click</a> & <script>alert(1)</script>'],
    });
    expect(html).toContain("&lt;a href=&quot;https://evil.test&quot;&gt;click&lt;/a&gt; &amp; &lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>Bogdan</b>");
  });
});

describe("confirmed address", () => {
  test("a seller's public profile says the address was confirmed only after the confirmation", async () => {
    // Bug: the badge shows for everyone, or never.
    const s = setup();
    await listing(s.t);
    expect(await s.t.query(api.listings.bySeller, { sellerId: ANA })).toMatchObject({ emailVerified: false });
    await s.t.mutation(internal.account.markEmailVerified, { userId: ANA });
    expect(await s.t.query(api.listings.bySeller, { sellerId: ANA })).toMatchObject({ emailVerified: true });
  });
});
