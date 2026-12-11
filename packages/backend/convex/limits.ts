import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { LONGEST_WINDOW_MS } from "./lib/rateLimit";

const BATCH = 500;

/** Every six hours (crons.ts): deletes the counters of windows that ended (lib/rateLimit.ts). */
export const prune = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db
      .query("rateLimits")
      .withIndex("by_window", (i) => i.lt("windowStart", Date.now() - LONGEST_WINDOW_MS))
      .take(BATCH);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === BATCH) await ctx.scheduler.runAfter(0, internal.limits.prune, {});
  },
});
