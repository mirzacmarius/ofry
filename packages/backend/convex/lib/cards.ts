import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** The small copy of a listing's photo at `index` for cards and lists, or the photo itself on older listings. */
export function thumbOf(listing: Pick<Doc<"listings">, "images" | "thumbs">, index = 0) {
  return listing.thumbs?.[index] ?? listing.images[index];
}

/** Every stored file of a listing: its photos and their small copies, for deleting them together. */
export function filesOf(listing: Pick<Doc<"listings">, "images" | "thumbs">) {
  return [...listing.images, ...(listing.thumbs ?? []).filter((t) => t !== null)];
}

/** The shape returned in result lists: only the first image is resolved, as its small copy. */
export async function toCard(ctx: QueryCtx, listing: Doc<"listings">) {
  const thumb = thumbOf(listing);
  const imageUrl = thumb ? await ctx.storage.getUrl(thumb) : null;
  return {
    _id: listing._id,
    _creationTime: listing._creationTime,
    title: listing.title,
    price: listing.price,
    previousPrice: listing.previousPrice,
    negotiable: listing.negotiable,
    category: listing.category,
    subcategory: listing.subcategory,
    county: listing.county,
    city: listing.city,
    status: listing.status,
    views: listing.views,
    year: listing.year,
    mileage: listing.mileage,
    rooms: listing.rooms,
    area: listing.area,
    imageUrl,
  };
}

export type ListingCard = Awaited<ReturnType<typeof toCard>>;
