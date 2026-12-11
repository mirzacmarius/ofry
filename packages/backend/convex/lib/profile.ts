import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export async function getProfile(ctx: QueryCtx, userId: string) {
  return await ctx.db
    .query("profiles")
    .withIndex("by_user", (i) => i.eq("userId", userId))
    .unique();
}

/** Changes the user's profile, starting one if they have none yet. */
export async function setProfile(
  ctx: MutationCtx,
  userId: string,
  patch: Partial<Omit<Doc<"profiles">, "_id" | "_creationTime" | "userId">>,
) {
  const existing = await getProfile(ctx, userId);
  if (existing) await ctx.db.patch(existing._id, patch);
  else await ctx.db.insert("profiles", { userId, ...patch });
}

/** What other people see about a seller. */
export async function publicProfile(ctx: QueryCtx, userId: string) {
  const p = await getProfile(ctx, userId);
  return {
    avatarUrl: p?.avatarId ? await ctx.storage.getUrl(p.avatarId) : null,
    bio: p?.bio ?? null,
    city: p?.city ?? null,
    county: p?.county ?? null,
    emailVerified: p?.emailVerified ?? false,
  };
}
