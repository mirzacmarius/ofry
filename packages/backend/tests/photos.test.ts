/** The backfill of small photo copies (convex/photos.ts). Each test names the bug it catches. */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";

import { internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

const convexDir = new URL("../convex/", import.meta.url);
const modules = Object.fromEntries(
  readdirSync(convexDir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|js)$/.test(file) && !file.endsWith(".d.ts"))
    .map((file) => [`../convex/${file}`, () => import(new URL(file, convexDir).href)]),
);

type T = ReturnType<typeof convexTest>;

const store = (t: T, type: string) => t.run((ctx) => ctx.storage.store(new Blob(["x"], { type })));

async function listing(t: T, images: Id<"_storage">[], thumbs?: (Id<"_storage"> | null)[]) {
  return await t.run((ctx) =>
    ctx.db.insert("listings", {
      title: "Bicicletă",
      description: "",
      price: 500,
      negotiable: true,
      category: "sport-hobby",
      subcategory: "biciclete",
      county: "Cluj",
      city: "Cluj-Napoca",
      images,
      thumbs,
      sellerId: "user-ana",
      sellerName: "Ana",
      status: "active",
      views: 0,
      searchText: "Bicicletă",
    }),
  );
}

describe("photo copies", () => {
  test("pending lists raster photos without a copy, and nothing else", async () => {
    // Bug: the script re-copies placeholders or photos that already have a copy, or misses a photo.
    const t = convexTest(schema, modules);
    const png = await store(t, "image/png");
    const svg = await store(t, "image/svg+xml");
    const done = await store(t, "image/webp");
    const doneThumb = await store(t, "image/webp");
    const needs = await listing(t, [done, png], [doneThumb, null]);
    await listing(t, [svg]);
    await listing(t, [done], [doneThumb]);

    const pending = await t.query(internal.photos.pending, {});
    expect(pending.map((l) => l.listingId)).toEqual([needs]);
    expect(pending[0]?.photos.map((p) => p.needsCopy)).toEqual([false, true]);
  });

  test("attach puts the copies on the listing it was made for", async () => {
    // Bug: the copies are stored but the listing keeps pointing at the full-size photo.
    const t = convexTest(schema, modules);
    const png = await store(t, "image/png");
    const id = await listing(t, [png]);
    const photo = await store(t, "image/webp");
    const thumb = await store(t, "image/webp");

    expect(
      await t.mutation(internal.photos.attach, { listingId: id, expected: [png], images: [photo], thumbs: [thumb] }),
    ).toEqual({ attached: true });
    const after = await t.run((ctx) => ctx.db.get(id));
    expect(after?.images).toEqual([photo]);
    expect(after?.thumbs).toEqual([thumb]);
  });

  test("attach leaves a listing whose photos changed meanwhile, and removes the unused copies", async () => {
    // Bug: a backfill that started before the seller's edit puts back the photos they removed.
    const t = convexTest(schema, modules);
    const png = await store(t, "image/png");
    const replaced = await store(t, "image/webp");
    const id = await listing(t, [replaced], [null]);
    const photo = await store(t, "image/webp");
    const thumb = await store(t, "image/webp");

    expect(
      await t.mutation(internal.photos.attach, { listingId: id, expected: [png], images: [photo], thumbs: [thumb] }),
    ).toEqual({ attached: false });
    expect((await t.run((ctx) => ctx.db.get(id)))?.images).toEqual([replaced]);
    expect(await t.run((ctx) => ctx.storage.get(photo))).toBeNull();
    expect(await t.run((ctx) => ctx.storage.get(thumb))).toBeNull();
  });
});
