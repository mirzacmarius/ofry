// Small copies for photos stored before uploads made them (see apps/web/src/lib/upload.ts).
// Run from the "Photo variants" workflow: scripts/photo-variants.mjs reads `pending`, resizes each
// photo on the runner, uploads the copies and hands them to `attach`.

import { ConvexError, v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";

/** A photo that needs a small copy: a raster image without one. Vector placeholders are already small. */
export function needsCopy(contentType: string | undefined, thumbId: Id<"_storage"> | null) {
  return thumbId === null && !!contentType?.startsWith("image/") && contentType !== "image/svg+xml";
}

/** Listings with at least one photo that needs a small copy, with what the script needs to make it. */
export const pending = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const out = [];
    for await (const listing of ctx.db.query("listings")) {
      const photos = [];
      for (const [i, storageId] of listing.images.entries()) {
        const thumbId = listing.thumbs?.[i] ?? null;
        const file = thumbId === null ? await ctx.db.system.get("_storage", storageId) : null;
        photos.push({
          storageId,
          thumbId,
          needsCopy: needsCopy(file?.contentType, thumbId),
          url: await ctx.storage.getUrl(storageId),
          contentType: file?.contentType ?? null,
        });
      }
      if (!photos.some((p) => p.needsCopy)) continue;
      out.push({ listingId: listing._id, title: listing.title, photos });
      if (out.length >= (args.limit ?? 50)) break;
    }
    return out;
  },
});

export const uploadUrls = internalMutation({
  args: { count: v.number() },
  handler: async (ctx, args) => {
    const urls: string[] = [];
    for (let i = 0; i < Math.min(args.count, 50); i++) urls.push(await ctx.storage.generateUploadUrl());
    return urls;
  },
});

/**
 * Puts the new copies on a listing whose photos are still the ones they were made from. `images`
 * may name a smaller copy of a photo in place of the photo; the photo it replaces is kept in storage.
 */
export const attach = internalMutation({
  args: {
    listingId: v.id("listings"),
    expected: v.array(v.id("_storage")),
    images: v.array(v.id("_storage")),
    thumbs: v.array(v.union(v.id("_storage"), v.null())),
  },
  handler: async (ctx, args) => {
    const listing = await ctx.db.get(args.listingId);
    const unchanged =
      listing &&
      listing.images.length === args.expected.length &&
      listing.images.every((id, i) => id === args.expected[i]);
    if (!unchanged) {
      // The seller changed the photos meanwhile: their new upload already has its copies.
      const made = new Set<Id<"_storage">>([...args.images, ...args.thumbs.filter((t) => t !== null)]);
      for (const id of made) if (!args.expected.includes(id)) await ctx.storage.delete(id);
      return { attached: false };
    }
    if (args.images.length !== args.expected.length || args.thumbs.length !== args.expected.length) {
      throw new ConvexError("Every photo needs exactly one entry in images and thumbs.");
    }
    await ctx.db.patch(args.listingId, { images: args.images, thumbs: args.thumbs });
    return { attached: true };
  },
});
