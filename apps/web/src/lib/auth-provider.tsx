import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import type { ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";

import { authClient } from "./auth-client";

/** Loaded only when a visitor may be signed in (lib/auth.tsx). */
export function BetterAuthProvider({ client, children }: { client: ConvexReactClient; children: ReactNode }) {
  return (
    <ConvexBetterAuthProvider client={client} authClient={authClient}>
      {children}
    </ConvexBetterAuthProvider>
  );
}
