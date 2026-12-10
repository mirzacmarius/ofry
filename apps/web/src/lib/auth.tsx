import type { ConvexReactClient } from "convex/react";
import { ConvexProviderWithAuth } from "convex/react";
import type { ComponentType, ReactNode } from "react";
import { useSyncExternalStore } from "react";

/*
 * Better Auth (its client and the session request to Convex) loads only for visitors who may be
 * signed in: a stored session, or a one-time sign-in token in the address. Everyone else gets a
 * provider that says "signed out" at once, with no request and none of Better Auth's script.
 * Signing in starts it (startAuth). index.html preloads its chunks for signed-in visitors
 * (first-view.ts in apps/web), and uses the same test as hasSession.
 */

type Provider = ComponentType<{ client: ConvexReactClient; children: ReactNode }>;

/** Whether this browser may hold a session; the same test as index.html's script. */
export function hasSession() {
  try {
    if (/session_token/.test(localStorage.getItem("better-auth_cookie") ?? "")) return true;
  } catch {
    // Storage blocked: no stored session.
  }
  return new URLSearchParams(location.search).has("ott");
}

const SIGNED_OUT = { isLoading: false, isAuthenticated: false, fetchAccessToken: async () => null };
function useSignedOut() {
  return SIGNED_OUT;
}

/** "out" until Better Auth is wanted; "wait" while a signed-in visitor's copy loads; "in" once loaded. */
let state: "out" | "wait" | "in" = "out";
let BetterAuth: Provider | undefined;
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();
const set = (next: typeof state) => {
  state = next;
  for (const listener of listeners) listener();
};

function load() {
  loading ??= import("./auth-provider").then(
    (m) => {
      BetterAuth = m.BetterAuthProvider;
      set("in");
    },
    // Without it the app still works, signed out; signing in tries again.
    () => {
      loading = undefined;
      set("out");
    },
  );
  return loading;
}

/**
 * Better Auth's client, for a form's submit or a button's press: pages load it on intent, never for
 * their first paint. Signed-in visitors already have it (the provider loads it).
 */
export const loadAuthClient = () => import("./auth-client").then((m) => m.authClient);

/** Loads Better Auth, and switches the app to it once loaded: after signing in or up. */
export function startAuth() {
  return load();
}

if (typeof window !== "undefined" && hasSession()) {
  state = "wait";
  void load();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function AuthProvider({ client, children }: { client: ConvexReactClient; children: ReactNode }) {
  const current = useSyncExternalStore(subscribe, () => state);
  // A signed-in visitor waits for the few kB of Better Auth rather than seeing the signed-out app first.
  if (current === "wait") return null;
  if (current === "in" && BetterAuth) return <BetterAuth client={client}>{children}</BetterAuth>;
  return (
    <ConvexProviderWithAuth client={client} useAuth={useSignedOut}>
      {children}
    </ConvexProviderWithAuth>
  );
}
