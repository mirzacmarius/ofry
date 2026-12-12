/** Notifications on the device (convex/push.ts, pushNode.ts, lib/push.ts). Each test names the bug it catches. */
import { afterEach, beforeEach, describe, expect, jest, mock, setSystemTime, spyOn, test } from "bun:test";
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from "node:crypto";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { authorization, encrypt, newKeys } from "../convex/pushNode";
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
const SIGN_IN = "Trebuie să fii autentificat.";
const NOT_A_BROWSER = "Browserul acesta nu poate primi notificări de la Ofry.";

type Sent = { url: string; headers: Record<string, string>; body: Buffer };
const sent: Sent[] = [];
const realFetch = globalThis.fetch;

/** The browsers' push services, recording what they are asked to deliver and answering as told. */
function pushServices(answer: () => Promise<Response> = () => Promise.resolve(new Response("", { status: 201 }))) {
  globalThis.fetch = Object.assign(
    (url: unknown, init?: { headers?: unknown; body?: unknown }) => {
      const body = init?.body instanceof Uint8Array ? Buffer.from(init.body) : Buffer.alloc(0);
      sent.push({ url: String(url), headers: { ...(init?.headers as Record<string, string>) }, body });
      return answer();
    },
    { preconnect: realFetch.preconnect },
  );
}

beforeEach(() => {
  sent.length = 0;
  process.env.SITE_URL = "https://ofry.test";
  // The delayed check of each chat message runs on the test's own clock.
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  mock.restore();
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(process.env, "SITE_URL");
});

/** A deployment after its first deploy: the server has its key pair. */
async function setup() {
  const t = convexTest(schema, modules);
  await t.action(internal.pushNode.ensureKeys, {});
  return {
    t,
    ana: t.withIdentity({ subject: ANA, name: "Ana" }),
    bogdan: t.withIdentity({ subject: BOGDAN, name: "Bogdan" }),
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function listing(t: Setup["t"]) {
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
      sellerId: ANA,
      sellerName: "Ana",
      status: "active",
      views: 0,
      searchText: "bicicleta",
    }),
  );
}

/** Runs everything scheduled so far, the delayed checks included. */
const later = (t: Setup["t"]) => t.finishAllScheduledFunctions(() => jest.runAllTimers());

/** Seconds after a fixed start. */
const at = (seconds: number) => setSystemTime(new Date(Date.UTC(2026, 11, 1, 10, 0, seconds)));

const hmac = (key: Uint8Array, data: Uint8Array) => createHmac("sha256", key).update(data).digest();
const info = (label: string, ...context: Uint8Array[]) =>
  Buffer.concat([Buffer.from(label), Buffer.from([0]), ...context, Buffer.from([1])]);

/** A browser that switched notifications on: its key pair, its secret, and what it tells the server. */
function browser(host = "fcm.googleapis.com") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const secret = randomBytes(16);
  return {
    ecdh,
    secret,
    subscription: {
      endpoint: `https://${host}/push/${randomBytes(8).toString("hex")}`,
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: secret.toString("base64url"),
    },
  };
}
type Browser = ReturnType<typeof browser>;

/** What the browser does with a request body: RFC 8291 from the receiving side. Throws if it was not meant for it. */
function read(body: Buffer, b: Browser) {
  const salt = body.subarray(0, 16);
  const server = body.subarray(21, 21 + body.readUInt8(20));
  const record = body.subarray(21 + server.length);
  const shared = hmac(b.secret, b.ecdh.computeSecret(server));
  const secret = hmac(salt, hmac(shared, info("WebPush: info", b.ecdh.getPublicKey(), server)));
  const decipher = createDecipheriv(
    "aes-128-gcm",
    hmac(secret, info("Content-Encoding: aes128gcm")).subarray(0, 16),
    hmac(secret, info("Content-Encoding: nonce")).subarray(0, 12),
  );
  decipher.setAuthTag(record.subarray(-16));
  const plain = Buffer.concat([decipher.update(record.subarray(0, -16)), decipher.final()]);
  return { text: plain.subarray(0, -1).toString(), end: plain.subarray(-1).readUInt8(0) };
}

const shown = (request: Sent | undefined, b: Browser) =>
  request ? (JSON.parse(read(request.body, b).text) as Record<string, string>) : null;

/** Awaits a call that must fail with this message. */
async function refused(call: Promise<unknown>, message: string) {
  const error: unknown = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error instanceof Error ? error.message : error).toContain(message);
}

const devices = (t: Setup["t"]) => t.run((ctx) => ctx.db.query("pushSubscriptions").collect());

describe("the request to a push service", () => {
  test("the encrypted body is the one RFC 8291 gives for its own example", () => {
    // Bug: any slip in the key derivation, the padding byte or the header, and every browser drops the message unseen.
    const body = encrypt(
      Buffer.from("When I grow up, I want to be a watermelon"),
      {
        p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        auth: "BTBZMqHH6r4Tts7J_aSIgg",
      },
      { salt: "DGv6ra1nlYgDCS1FRnbzlw", privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" },
    );
    expect(body.toString("base64url")).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  test("only the browser it was encrypted for can read a message, and no two messages share a key or salt", () => {
    // Bug: the salt or the sender's key is reused, so one message's key opens the next; or any browser can read it.
    const mine = browser();
    const first = encrypt(Buffer.from("Salut, Ana"), mine.subscription);
    const second = encrypt(Buffer.from("Salut, Ana"), mine.subscription);
    const same = (from: number, to?: number) => first.subarray(from, to).equals(second.subarray(from, to));
    expect(read(first, mine)).toEqual({ text: "Salut, Ana", end: 2 });
    expect({ salt: same(0, 16), key: same(21, 86), text: same(86) }).toEqual({ salt: false, key: false, text: false });
    expect(() => read(first, browser())).toThrow("unable to authenticate data");
  });

  test("the token names the push service, lasts under a day and is signed by the key browsers subscribed with", () => {
    // Bug: a push service answers 401 or 403 to every request (wrong audience, expiry past 24 hours, bad signature).
    const keys = newKeys();
    const now = Date.UTC(2026, 11, 1);
    const header = authorization("https://fcm.googleapis.com/fcm/send/abc", keys, "https://ofry.test", now);
    const [, token = "", key = ""] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(header) ?? [];
    const [head = "", claims = "", signature = ""] = token.split(".");
    const point = Buffer.from(key, "base64url");
    const jwk = {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    };
    const signed = verify(
      "sha256",
      Buffer.from(`${head}.${claims}`),
      { key: createPublicKey({ format: "jwk", key: jwk }), dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    );
    expect({ key, length: point.length, signed }).toEqual({ key: keys.publicKey, length: 65, signed: true });
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: now / 1000 + 12 * 60 * 60,
      sub: "https://ofry.test",
    });
  });
});

describe("the switch in the account", () => {
  test("on stores this browser for the signed in user, off removes it, and a visitor can do neither", async () => {
    // Bug: the switch shows on for a browser that gets nothing; or anyone can add or remove someone's device.
    const s = await setup();
    const { subscription } = browser();
    const { endpoint } = subscription;
    await s.ana.mutation(api.push.subscribe, subscription);
    expect({
      ana: await s.ana.query(api.push.subscribed, { endpoint }),
      bogdan: await s.bogdan.query(api.push.subscribed, { endpoint }),
      visitor: await s.t.query(api.push.subscribed, { endpoint }),
    }).toEqual({ ana: true, bogdan: false, visitor: false });

    await s.bogdan.mutation(api.push.unsubscribe, { endpoint });
    expect(await devices(s.t)).toMatchObject([{ userId: ANA, ...subscription }]);
    await refused(s.t.mutation(api.push.subscribe, browser().subscription), SIGN_IN);
    await s.ana.mutation(api.push.unsubscribe, { endpoint });
    expect(await devices(s.t)).toEqual([]);
  });

  test("a browser belongs to the account that switched it on last", async () => {
    // Bug: after Ana signs out and Bogdan signs in on the same phone, Ana's messages show on Bogdan's screen.
    const s = await setup();
    const { subscription } = browser();
    await s.ana.mutation(api.push.subscribe, subscription);
    await s.bogdan.mutation(api.push.subscribe, subscription);
    await s.bogdan.mutation(api.push.subscribe, subscription);
    expect(await devices(s.t)).toMatchObject([{ userId: BOGDAN, endpoint: subscription.endpoint }]);
  });

  test("an address that is not a browser's push service, or keys of the wrong shape, are refused", async () => {
    // Bug: the server can be made to send requests to any address, inside a private network included.
    const s = await setup();
    const { subscription } = browser();
    const path = "/push/abc";
    const elsewhere = [
      `https://push.example.com${path}`,
      `http://fcm.googleapis.com${path}`,
      `https://fcm.googleapis.com.example.com${path}`,
      `https://web.push.apple.com.example.com${path}`,
      `https://examplepush.apple.com${path}`,
      `https://examplenotify.windows.com${path}`,
      `https://fcm.googleapis.com:8443${path}`,
      `https://user:pass@fcm.googleapis.com${path}`,
      `https://10.0.0.1${path}`,
      `https://localhost${path}`,
      `https://fcm.googleapis.com/${"a".repeat(1000)}`,
      "fcm.googleapis.com",
    ];
    for (const endpoint of elsewhere) {
      await refused(s.ana.mutation(api.push.subscribe, { ...subscription, endpoint }), NOT_A_BROWSER);
    }
    const keys = [
      { p256dh: subscription.p256dh.slice(1) },
      { p256dh: `A${subscription.p256dh.slice(1)}` },
      { auth: `${subscription.auth}AA` },
      { auth: "" },
    ];
    for (const wrong of keys) {
      await refused(s.ana.mutation(api.push.subscribe, { ...subscription, ...wrong }), NOT_A_BROWSER);
    }
    expect(await devices(s.t)).toEqual([]);
  });

  test("the addresses of Chrome, Firefox, Safari and Edge are accepted", async () => {
    // Bug: the list of push services misses a browser, and its users cannot switch notifications on.
    const s = await setup();
    const hosts = [
      "fcm.googleapis.com",
      "jmt17.google.com",
      "updates.push.services.mozilla.com",
      "web.push.apple.com",
      "wns2-par02p.notify.windows.com",
    ];
    for (const host of hosts) await s.ana.mutation(api.push.subscribe, browser(host).subscription);
    expect((await devices(s.t)).map((d) => new URL(d.endpoint).hostname)).toEqual(hosts);
  });

  test("an eleventh device takes the place of the oldest", async () => {
    // Bug: a script adds devices without end, and every notification then fans out to all of them.
    const s = await setup();
    const all = Array.from({ length: 11 }, () => browser().subscription);
    for (const subscription of all) await s.ana.mutation(api.push.subscribe, subscription);
    expect((await devices(s.t)).map((d) => d.endpoint)).toEqual(all.slice(1).map((d) => d.endpoint));
  });

  test("the server's key pair is created once, and only its public half is given out", async () => {
    // Bug: a second deploy replaces the keys and every subscribed browser goes silent; or the private key leaks.
    const t = convexTest(schema, modules);
    const before = await t.query(api.push.config, {});
    await refused(t.withIdentity({ subject: ANA }).mutation(api.push.subscribe, browser().subscription), "încă");
    const first = await t.action(internal.pushNode.ensureKeys, {});
    const config = await t.query(api.push.config, {});
    const second = await t.action(internal.pushNode.ensureKeys, {});
    const rows = await t.run((ctx) => ctx.db.query("pushKeys").collect());
    expect({ before, first, second }).toEqual({
      before: null,
      first: "Created the push keys.",
      second: "The push keys are in place.",
    });
    expect(config).toEqual({ publicKey: rows[0]?.publicKey ?? "" });
    expect(
      rows.map((row) => [
        Buffer.from(row.publicKey, "base64url").length,
        Buffer.from(row.privateKey, "base64url").length,
      ]),
    ).toEqual([[65, 32]]);
    // Two deploys at once: the second pair to arrive is dropped.
    await t.mutation(internal.push.saveKeys, newKeys());
    const pairs = await t.run((ctx) => ctx.db.query("pushKeys").collect());
    expect({ config: await t.query(api.push.config, {}), pairs: pairs.length }).toEqual({ config, pairs: 1 });
  });

  test("switching on and off without end is refused", async () => {
    // Bug: a script fills the table of devices, or keeps the database busy, through one account.
    const s = await setup();
    for (const _ of Array.from({ length: 30 })) await s.ana.mutation(api.push.subscribe, browser().subscription);
    await refused(
      s.ana.mutation(api.push.subscribe, browser().subscription),
      "Ai schimbat notificările de prea multe ori",
    );
  });
});

describe("what gets sent", () => {
  test("an offer reaches the seller's browser at its own address, readable only there, marked urgent", async () => {
    // Bug: the seller learns of an offer only when opening the site; or the request is one the push service refuses.
    const s = await setup();
    pushServices();
    const phone = browser();
    await s.ana.mutation(api.push.subscribe, phone.subscription);
    const conversationId = await s.bogdan.mutation(api.messages.makeOffer, {
      listingId: await listing(s.t),
      amount: 400,
    });
    await later(s.t);
    expect(sent.map((request) => request.url)).toEqual([phone.subscription.endpoint]);
    expect(sent[0]?.headers).toMatchObject({
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "high",
    });
    const [, claims = ""] = (sent[0]?.headers.Authorization ?? "").split(".");
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({
      aud: "https://fcm.googleapis.com",
      sub: "https://ofry.test",
    });
    expect(shown(sent[0], phone)).toEqual({
      title: "Bogdan ți-a făcut o ofertă",
      body: "de 400 lei pentru Bicicletă de oraș",
      path: `/messages/${conversationId}`,
      tag: `offer:${conversationId}`,
    });
  });

  test("a chat message still unread a few seconds later is pushed with who wrote and about what", async () => {
    // Bug: a buyer's question waits until the seller happens to open the site.
    const s = await setup();
    pushServices();
    const phone = browser();
    const laptop = browser("updates.push.services.mozilla.com");
    await s.ana.mutation(api.push.subscribe, phone.subscription);
    await s.ana.mutation(api.push.subscribe, laptop.subscription);
    // The writer has a device too: it must stay quiet.
    await s.bogdan.mutation(api.push.subscribe, browser().subscription);
    at(0);
    const conversationId = await s.bogdan.mutation(api.messages.contactSeller, {
      listingId: await listing(s.t),
      body: "Mai este disponibilă?",
    });
    // The check waits fifteen seconds: time for a reader who is on the site to see the message there.
    const waiting = await s.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(waiting.map((f) => [f.name, Math.round((f.scheduledTime - f._creationTime) / 1000)])).toEqual([
      ["push:messageDue", 15],
    ]);
    await later(s.t);
    const message = {
      title: "Bogdan",
      body: "Bicicletă de oraș: Mai este disponibilă?",
      path: `/messages/${conversationId}`,
      tag: `chat:${conversationId}`,
    };
    expect(sent.map((request) => request.url).sort()).toEqual(
      [phone.subscription.endpoint, laptop.subscription.endpoint].sort(),
    );
    expect(
      [phone, laptop].map((b) =>
        shown(
          sent.find((request) => request.url === b.subscription.endpoint),
          b,
        ),
      ),
    ).toEqual([message, message]);
    expect(sent.map((request) => request.headers.Urgency)).toEqual(["high", "high"]);
  });

  test("a long message, or a long title, is cut to what a notification can carry", async () => {
    // Bug: a push service refuses a body over 4096 bytes, so the longest messages are the ones never announced.
    const s = await setup();
    pushServices();
    const phone = browser();
    await s.ana.mutation(api.push.subscribe, phone.subscription);
    const listingId = await listing(s.t);
    await s.bogdan.mutation(api.messages.contactSeller, { listingId, body: "ță ".repeat(600) });
    await later(s.t);
    await s.t.run((ctx) => ctx.db.patch(listingId, { title: "Bicicletă ".repeat(40) }));
    await s.bogdan.mutation(api.messages.makeOffer, { listingId, amount: 400 });
    await later(s.t);
    const bodies = sent.map((request) => shown(request, phone)?.body ?? "");
    // The chat line: the listing's title, then 160 characters of the message. Anything else: 240.
    expect(bodies.map((body) => [body.length, body.slice(-1)])).toEqual([
      ["Bicicletă de oraș: ".length + 159, "…"],
      [240, "…"],
    ]);
    expect(Math.max(...sent.map((request) => request.body.length))).toBeLessThan(1000);
  });

  test("no push for a message read in time, for the writer's own devices, or for a user without a device", async () => {
    // Bug: someone chatting live gets a notification for every line; or the sender is notified of their own message.
    const s = await setup();
    pushServices();
    await s.bogdan.mutation(api.push.subscribe, browser().subscription);
    at(0);
    const conversationId = await s.bogdan.mutation(api.messages.contactSeller, {
      listingId: await listing(s.t),
      body: "Salut",
    });
    await s.bogdan.mutation(api.messages.makeOffer, { listingId: await listing(s.t), amount: 400 });
    const scheduled = await s.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.map((f) => f.name).filter((name) => name.startsWith("push"))).toEqual([]);

    await s.ana.mutation(api.push.subscribe, browser().subscription);
    at(5);
    await s.bogdan.mutation(api.messages.send, { conversationId, body: "Pot veni azi." });
    at(9);
    await s.ana.mutation(api.messages.markRead, { conversationId });
    await later(s.t);
    expect(sent).toEqual([]);
  });

  test("an address the push service says is gone is forgotten; one that fails for now is kept", async () => {
    // Bug: dead addresses pile up and are tried forever; or one outage of a push service silences everyone for good.
    const s = await setup();
    const phone = browser();
    await s.ana.mutation(api.push.subscribe, phone.subscription);
    const listingId = await listing(s.t);
    const logged = spyOn(console, "error").mockImplementation(() => {});
    pushServices(() => Promise.resolve(new Response("try later", { status: 503 })));
    await s.bogdan.mutation(api.messages.makeOffer, { listingId, amount: 400 });
    await later(s.t);
    pushServices(() => Promise.reject(new Error("The network is down.")));
    await s.bogdan.mutation(api.messages.makeOffer, { listingId, amount: 410 });
    await later(s.t);
    expect((await devices(s.t)).map((d) => d.endpoint)).toEqual([phone.subscription.endpoint]);
    expect(logged.mock.calls.map(([first]) => String(first))).toEqual([
      "Push not sent (503) by fcm.googleapis.com: try later",
      "Push not sent:",
    ]);

    pushServices(() => Promise.resolve(new Response("", { status: 410 })));
    await s.bogdan.mutation(api.messages.makeOffer, { listingId, amount: 420 });
    await later(s.t);
    expect({ requests: sent.length, kept: await devices(s.t) }).toEqual({ requests: 3, kept: [] });
  });

  test("deleting the account forgets its devices", async () => {
    // Bug: a deleted account's phone keeps its row, and the address of a person who left stays stored.
    const s = await setup();
    await s.ana.mutation(api.push.subscribe, browser().subscription);
    const other = browser().subscription;
    await s.bogdan.mutation(api.push.subscribe, other);
    await s.t.mutation(internal.account.purgeUserData, { userId: ANA });
    expect((await devices(s.t)).map((d) => [d.userId, d.endpoint])).toEqual([[BOGDAN, other.endpoint]]);
  });
});
