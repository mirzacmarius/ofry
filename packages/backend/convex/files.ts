import { mutation } from "./_generated/server";
import { limit } from "./lib/rateLimit";
import { requireActiveUser } from "./lib/session";

export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireActiveUser(ctx);
    await limit(ctx, "upload", user.id);
    return await ctx.storage.generateUploadUrl();
  },
});
