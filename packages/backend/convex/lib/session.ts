import { ConvexError } from "convex/values";

import type { MutationCtx, QueryCtx } from "../_generated/server";
import { authComponent } from "../auth";
import { getProfile } from "./profile";

export type SessionUser = { id: string; name: string; email: string; emailVerified: boolean };

export async function getUser(ctx: QueryCtx | MutationCtx): Promise<SessionUser | null> {
  const user = await authComponent.safeGetAuthUser(ctx);
  if (!user) return null;
  return {
    id: String(user._id),
    name: user.name || user.email.split("@")[0],
    email: user.email,
    emailVerified: user.emailVerified,
  };
}

export async function requireUser(ctx: QueryCtx | MutationCtx): Promise<SessionUser> {
  const user = await getUser(ctx);
  if (!user) throw new ConvexError("Trebuie să fii autentificat.");
  return user;
}

/** A signed in user whose account is not suspended: for whatever publishes or reaches other people. */
export async function requireActiveUser(ctx: QueryCtx | MutationCtx): Promise<SessionUser> {
  const user = await requireUser(ctx);
  const profile = await getProfile(ctx, user.id);
  if (profile?.suspendedAt !== undefined) {
    throw new ConvexError("Contul tău este suspendat. Scrie-ne din pagina Contact dacă crezi că e o greșeală.");
  }
  return user;
}
