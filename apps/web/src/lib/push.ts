import { api } from "@ofry/backend/convex/_generated/api";
import { type ConvexReactClient, useConvex, useQuery } from "convex/react";
import { useEffect, useState } from "react";

// Notifications on this device (web push): the browser asks its push service for an address,
// we store it with the account (convex/push.ts), and the service worker shows what arrives
// (push-worker.ts). The browser asks for permission only when the switch is pressed.

/** Whether this browser can show notifications from a closed site. On an iPhone only the app added to the home screen can. */
export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** An iPhone or iPad whose browser cannot (yet): the account page says how to get there. */
export const needsHomeScreen = () => !pushSupported() && /iPhone|iPad|iPod/.test(navigator.userAgent);

const toBytes = (base64url: string) =>
  Uint8Array.from(atob(base64url.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

const toText = (buffer: ArrayBuffer | null) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer ?? new ArrayBuffer(0))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

/** This browser's subscription, if it has one. */
async function current() {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Why the browser would not: words for the person, when there is something they can do about it. */
const BLOCKED = "Notificările sunt blocate pentru Ofry în setările browserului. Permite-le de acolo.";
const RELOAD = "Reîncarcă pagina și încearcă din nou.";

/** Subscribes this browser and stores it with the account. Answers its address, or why the browser would not. */
async function turnOn(convex: ConvexReactClient, publicKey: string) {
  if ((await Notification.requestPermission()) !== "granted") return { refused: BLOCKED };
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return { refused: RELOAD };
  // A browser subscribes only through a service worker that is already running.
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  // Made with another key (the server's keys were replaced): the push service would refuse us.
  if (subscription && toText(subscription.options.applicationServerKey) !== publicKey) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: toBytes(publicKey),
  });
  try {
    await convex.mutation(api.push.subscribe, {
      endpoint: subscription.endpoint,
      p256dh: toText(subscription.getKey("p256dh")),
      auth: toText(subscription.getKey("auth")),
    });
  } catch (error) {
    await subscription.unsubscribe();
    throw error;
  }
  return { endpoint: subscription.endpoint };
}

/**
 * Unsubscribes this browser and answers the address it had. From here on that address is dead:
 * the push service refuses what is sent to it, and the server then forgets it by itself.
 */
async function leave() {
  if (!pushSupported()) return null;
  const subscription = await current();
  if (!subscription) return null;
  await subscription.unsubscribe();
  return subscription.endpoint;
}

/** The switch turned off: this browser stops getting the account's notifications. */
export async function turnPushOff(convex: ConvexReactClient) {
  const endpoint = await leave();
  if (endpoint) await convex.mutation(api.push.unsubscribe, { endpoint });
}

/**
 * Before signing out, so the next person to sign in on this device does not get this account's
 * notifications. The server is told without waiting for its answer: signing out matters more.
 */
export async function pushOffBeforeSignOut(convex: ConvexReactClient) {
  const endpoint = await leave().catch(() => null);
  if (endpoint) void convex.mutation(api.push.unsubscribe, { endpoint }).catch(() => {});
}

/** The switch in the account page: `available` once the server has keys and the browser can. */
export function usePush() {
  const convex = useConvex();
  const supported = pushSupported();
  const config = useQuery(api.push.config, supported ? {} : "skip");
  // undefined until the browser answers; null when it has no subscription.
  const [endpoint, setEndpoint] = useState<string | null>();
  const stored = useQuery(api.push.subscribed, endpoint ? { endpoint } : "skip");
  useEffect(() => {
    if (!supported) return;
    let showing = true;
    const look = async () => {
      const subscription = await current().catch(() => null);
      if (showing) setEndpoint(subscription?.endpoint ?? null);
    };
    void look();
    return () => {
      showing = false;
    };
  }, [supported]);
  return {
    available: supported && Boolean(config) && endpoint !== undefined,
    on: Boolean(endpoint) && stored === true,
    /** Turns the switch. Answers words for the person when the browser would not; throws what the server refused. */
    async set(on: boolean): Promise<string | undefined> {
      if (!on) {
        await turnPushOff(convex);
        setEndpoint(null);
        return undefined;
      }
      if (!config) return RELOAD;
      const result = await turnOn(convex, config.publicKey);
      if ("endpoint" in result) setEndpoint(result.endpoint);
      return result.refused;
    },
  };
}
