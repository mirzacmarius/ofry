// The service worker's part of web push: shows the notifications Ofry's server sends to this
// browser and opens the page each is about. The server side is packages/backend/convex/pushNode.ts.
//
// The build writes `pushWorker` out as text, into push-sw.js, which the service worker loads
// (pwa.ts). So the function must stand on its own: it can use nothing declared outside it.

type WindowClient = { focus(): Promise<unknown>; navigate(url: string): Promise<unknown> };
type Waits = { waitUntil(work: Promise<unknown>): void };

/** What the function uses of a service worker's global scope. */
export type WorkerScope = {
  location: { origin: string };
  registration: { showNotification(title: string, options: Record<string, unknown>): Promise<void> };
  clients: {
    matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<WindowClient[]>;
    openWindow(url: string): Promise<unknown>;
  };
  addEventListener(type: "push", listener: (event: Waits & { data: { json(): unknown } | null }) => void): void;
  addEventListener(
    type: "notificationclick",
    listener: (event: Waits & { notification: { close(): void; data: unknown } }) => void,
  ): void;
};

export function pushWorker(worker: WorkerScope) {
  const home = worker.location.origin;
  const field = (from: unknown, name: string) => {
    const value = typeof from === "object" && from !== null ? (from as Record<string, unknown>)[name] : undefined;
    return typeof value === "string" && value !== "" ? value : undefined;
  };

  /** A page of this site, whatever the message says: a notification never opens another site. */
  const pageOf = (path: string | undefined) => {
    try {
      const url = new URL(path ?? "/notifications", home);
      return url.origin === home ? url.href : home;
    } catch {
      return home;
    }
  };

  worker.addEventListener("push", (event) => {
    let message: unknown;
    try {
      message = event.data?.json();
    } catch {
      // A push without a readable body still has to show something: browsers ask for it.
    }
    const tag = field(message, "tag");
    event.waitUntil(
      worker.registration.showNotification(field(message, "title") ?? "Ofry", {
        body: field(message, "body") ?? "",
        icon: "/pwa-192x192.png",
        badge: "/pwa-64x64.png",
        tag,
        // A newer message in the same conversation replaces the one on screen and still makes a sound.
        renotify: tag !== undefined,
        data: { url: pageOf(field(message, "path")) },
      }),
    );
  });

  /** Brings an open Ofry window to the page, or opens one. */
  const show = async (url: string) => {
    const windows = await worker.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      try {
        await client.focus();
        await client.navigate(url);
        return;
      } catch {
        // A window this worker does not control cannot be sent to a page: try the next, or open one.
      }
    }
    await worker.clients.openWindow(url);
  };

  worker.addEventListener("notificationclick", (event) => {
    event.notification.close();
    event.waitUntil(show(pageOf(field(event.notification.data, "url"))));
  });
}
