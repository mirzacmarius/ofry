/** What the listing page and the home page read (convex/listings.ts). Each test names the bug it catches. */
import { describe, expect, mock, setSystemTime, test } from "bun:test";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";

import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

type Identity = { subject: string; name?: string };
type AuthCtx = { auth: { getUserIdentity(): Promise<Identity | null> } };

void mock.module("../convex/auth", () => ({
  authComponent: {
    async safeGetAuthUser(ctx: AuthCtx) {
      const identity = await ctx.auth.getUserIdentity();
      return identity
        ? { _id: identity.subject, name: identity.name ?? "", email: `${identity.subject}@ofry.test` }
        : null;
    },
  },
}));

const convexDir = new URL("../convex/", import.meta.url);
const modules = Object.fromEntries(
  readdirSync(convexDir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|js)$/.test(file) && !file.endsWith(".d.ts"))
    .map((file) => [`../convex/${file}`, () => import(new URL(file, convexDir).href)]),
);

type T = ReturnType<typeof convexTest>;
type Extra = Partial<{
  subcategory: string;
  category: string;
  price: number;
  status: "active" | "sold" | "inactive";
  sellerId: string;
}>;

async function listing(t: T, extra: Extra = {}) {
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
      images: [],
      sellerId: "user-ana",
      sellerName: "Ana",
      status: "active",
      views: 0,
      searchText: "Bicicletă",
      ...extra,
    }),
  );
}

describe("listing page", () => {
  test("the fair price range compares only listings of the same subcategory", async () => {
    // Bug: the range mixes the whole category, so a bike is compared with fishing rods.
    const t = convexTest(schema, modules);
    const id = await listing(t, { price: 1000 });
    for (const price of [800, 900, 1000, 1100, 1200]) await listing(t, { price });
    for (let i = 0; i < 10; i++) await listing(t, { subcategory: "pescuit", price: 50 });
    const page = await t.query(api.listings.get, { id });
    expect(page?.priceStats).toMatchObject({ low: 900, high: 1100, count: 5 });
  });

  test("the seller's active count and first listing date", async () => {
    // Bug: the count includes sold listings, or "member since" is a newer listing's date.
    const t = convexTest(schema, modules);
    setSystemTime(new Date("2026-01-01"));
    await listing(t, { status: "sold" });
    setSystemTime(new Date("2026-06-01"));
    await listing(t);
    const id = await listing(t);
    await listing(t, { sellerId: "user-bogdan" });
    setSystemTime();
    const page = await t.query(api.listings.get, { id });
    expect(page?.sellerListingCount).toBe(2);
    expect(page?.sellerSince).toBe(new Date("2026-01-01").getTime());
  });

  test("the view count is its own query, and the page no longer carries one", async () => {
    // Bug: counting a view re-runs the whole listing page for everyone looking at it.
    const t = convexTest(schema, modules);
    const id = await listing(t);
    await t.withIdentity({ subject: "user-bogdan" }).mutation(api.listings.recordView, { id });
    expect(await t.query(api.listings.viewCount, { id })).toBe(1);
    expect(await t.query(api.listings.get, { id })).not.toHaveProperty("views");
  });

  test("similar listings: the subcategory first, then the rest of the category", async () => {
    // Bug: a subcategory with few listings leaves the "Similar" rail short, or repeats the listing itself.
    const t = convexTest(schema, modules);
    const id = await listing(t, { price: 1000 });
    const near = await listing(t, { price: 1050 });
    const far = await listing(t, { price: 5000 });
    const other = await listing(t, { subcategory: "pescuit" });
    await listing(t, { category: "auto", subcategory: "autoturisme" });
    const similar = await t.query(api.listings.similar, { id, limit: 4 });
    expect(similar.map((l) => l._id)).toEqual([near, far, other]);
  });
});

describe("home page", () => {
  test("category counts come from the last count, which is written only when it changes", async () => {
    // Bug: the home page reads every active listing on each visit, or the count never catches up.
    const t = convexTest(schema, modules);
    await listing(t);
    await listing(t, { category: "auto", subcategory: "autoturisme" });
    await listing(t, { status: "sold" });
    expect(await t.query(api.listings.categoryCounts, {})).toEqual({ "sport-hobby": 1, auto: 1 });

    await t.mutation(internal.listings.recountCategories, {});
    await listing(t);
    expect(await t.query(api.listings.categoryCounts, {})).toEqual({ "sport-hobby": 1, auto: 1 });

    await t.mutation(internal.listings.recountCategories, {});
    expect(await t.query(api.listings.categoryCounts, {})).toEqual({ "sport-hobby": 2, auto: 1 });
    const row = () => t.run((ctx) => ctx.db.query("siteStats").unique());
    const before = await row();
    await t.mutation(internal.listings.recountCategories, {});
    expect(await row()).toEqual(before);
  });
});
