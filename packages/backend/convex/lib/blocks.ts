import type { QueryCtx } from "../_generated/server";

/** Whether `me` blocked `other` ("mine"), `other` blocked `me` ("theirs"), or neither. */
export async function blockBetween(ctx: QueryCtx, me: string, other: string) {
  const mine = await ctx.db
    .query("blocks")
    .withIndex("by_pair", (i) => i.eq("blockerId", me).eq("blockedId", other))
    .unique();
  if (mine) return "mine" as const;
  const theirs = await ctx.db
    .query("blocks")
    .withIndex("by_pair", (i) => i.eq("blockerId", other).eq("blockedId", me))
    .unique();
  return theirs ? ("theirs" as const) : null;
}
