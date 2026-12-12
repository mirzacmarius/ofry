"use node";

// Sends a notification to a user's devices through their browsers' push services (web push).
// Three standards, all implemented here with node:crypto, which is why this file runs in Node:
//   RFC 8030  the request: a POST to the address the browser gave us
//   RFC 8291  the payload, encrypted so that only that browser can read it ("aes128gcm")
//   RFC 8292  VAPID: a short-lived token signed with the server's key, which the browser
//             subscribed with, so nobody else can send to that address
// tests/push.test.ts checks the encryption against the RFC's own example.

import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";

import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { clip } from "./lib/email";

const CURVE = "prime256v1";
/** A push service keeps an undelivered notification this long (a phone that is off), then drops it. */
const KEEP_SECONDS = 24 * 60 * 60;
/** The token's life. The standard allows at most 24 hours. */
const TOKEN_SECONDS = 12 * 60 * 60;

const bytes = (base64url: string) => Buffer.from(base64url, "base64url");
const hmac = (key: Uint8Array, data: Uint8Array) => createHmac("sha256", key).update(data).digest();

/** What an HKDF expand step signs for its first block: the label, a zero byte, any context, then 0x01. */
const info = (label: string, ...context: Uint8Array[]) =>
  Buffer.concat([Buffer.from(label), Buffer.from([0]), ...context, Buffer.from([1])]);

export type ServerKeys = { publicKey: string; privateKey: string };
export type Device = { endpoint: string; p256dh: string; auth: string };

/** A new P-256 key pair, base64url: the public point uncompressed (65 bytes), the private number (32 bytes). */
export function newKeys(): ServerKeys {
  const ecdh = createECDH(CURVE);
  ecdh.generateKeys();
  const number = ecdh.getPrivateKey();
  const padded = Buffer.concat([Buffer.alloc(32 - number.length), number]);
  return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: padded.toString("base64url") };
}

/**
 * The request body for one device (RFC 8291 with one record). `fixed` is for the test that
 * replays the RFC's example; a real message gets a fresh key pair and salt.
 */
export function encrypt(
  plain: Uint8Array,
  device: Pick<Device, "p256dh" | "auth">,
  fixed?: { salt: string; privateKey: string },
) {
  const theirs = bytes(device.p256dh);
  const ecdh = createECDH(CURVE);
  if (fixed) ecdh.setPrivateKey(bytes(fixed.privateKey));
  else ecdh.generateKeys();
  const ours = ecdh.getPublicKey();
  const salt = fixed ? bytes(fixed.salt) : randomBytes(16);
  // HKDF with one block of output is two HMACs: extract, then expand (`info`).
  const shared = hmac(bytes(device.auth), ecdh.computeSecret(theirs));
  const keyMaterial = hmac(shared, info("WebPush: info", theirs, ours));
  const secret = hmac(salt, keyMaterial);
  const key = hmac(secret, info("Content-Encoding: aes128gcm")).subarray(0, 16);
  const nonce = hmac(secret, info("Content-Encoding: nonce")).subarray(0, 12);
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  // 0x02 after the text marks the last (here the only) record.
  const record = Buffer.concat([
    cipher.update(plain),
    cipher.update(Buffer.from([2])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  // Header: salt, record size (4096, the most a push service must accept), then our public key.
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(ours.length, 20);
  return Buffer.concat([header, ours, record]);
}

/** The Authorization header: a token for the push service at `endpoint`, signed with the server's key. */
export function authorization(endpoint: string, keys: ServerKeys, subject: string, now = Date.now()) {
  const point = bytes(keys.publicKey);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + TOKEN_SECONDS,
    sub: subject,
  })}`;
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33, 65).toString("base64url"),
    },
  });
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}

/**
 * Who sends, for the push service's operator: the site's address. Apple refuses a token whose
 * subject is not an https or mailto address.
 */
const subject = () =>
  [process.env.SITE_URL, process.env.CONVEX_SITE_URL].find((url) => url?.startsWith("https://")) ?? null;

/** "gone" when the push service says the address no longer exists; a failure is logged, never thrown. */
async function deliver(device: Device, payload: Uint8Array, keys: ServerKeys, from: string, urgent: boolean) {
  try {
    const response = await fetch(device.endpoint, {
      method: "POST",
      headers: {
        Authorization: authorization(device.endpoint, keys, from),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(KEEP_SECONDS),
        Urgency: urgent ? "high" : "normal",
      },
      body: encrypt(payload, device),
    });
    if (response.status === 404 || response.status === 410) return "gone";
    if (!response.ok) {
      console.error(
        `Push not sent (${response.status}) by ${new URL(device.endpoint).hostname}: ${clip(await response.text(), 300)}`,
      );
    }
  } catch (error) {
    console.error("Push not sent:", error);
  }
  return "kept";
}

export const send = internalAction({
  args: {
    userId: v.string(),
    title: v.string(),
    body: v.string(),
    path: v.string(),
    tag: v.string(),
    urgent: v.boolean(),
  },
  handler: async (ctx, { userId, urgent, ...message }): Promise<void> => {
    const { keys, devices } = await ctx.runQuery(internal.push.targets, { userId });
    const from = subject();
    if (!keys || !from || devices.length === 0) return;
    const payload = Buffer.from(JSON.stringify(message));
    const results = await Promise.all(devices.map((device) => deliver(device, payload, keys, from, urgent)));
    const gone = devices.filter((_, i) => results[i] === "gone").map((device) => device._id);
    if (gone.length > 0) await ctx.runMutation(internal.push.forget, { ids: gone });
  },
});

/**
 * Creates the server's key pair if there is none. The deploy runs it after `convex deploy`
 * (.github/workflows/deploy.yml); by hand, from packages/backend: bunx convex run pushNode:ensureKeys
 */
export const ensureKeys = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    if (await ctx.runQuery(internal.push.hasKeys, {})) return "The push keys are in place.";
    const created = await ctx.runMutation(internal.push.saveKeys, newKeys());
    return created ? "Created the push keys." : "The push keys are in place.";
  },
});
