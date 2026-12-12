/** What a buyer finds by typing words (convex/listings.ts, lib/searchText.ts). Each test names the bug it catches. */
import { afterEach, describe, expect, jest, mock, test } from "bun:test";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { buildSearchText } from "../convex/lib/searchText";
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

const CAR = {
  title: "Toyota Corolla hibrid",
  description: "Mașină îngrijită, ținută în garaj.",
  price: 99500,
  negotiable: true,
  category: "auto",
  subcategory: "autoturisme",
  county: "București",
  city: "Sector 2",
  images: [] as Id<"_storage">[],
  fuel: "Hibrid",
};
const FLAT = {
  title: "Garsonieră Tătărași",
  description: "Aproape de tramvai.",
  price: 245000,
  negotiable: false,
  category: "imobiliare",
  subcategory: "apartamente-vanzare",
  county: "Iași",
  city: "Iași",
  images: [] as Id<"_storage">[],
};

function setup() {
  const t = convexTest(schema, modules);
  return { t, ana: t.withIdentity({ subject: "user-ana", name: "Ana" }) };
}
type T = ReturnType<typeof setup>["t"];

const page = { numItems: 10, cursor: null };
const titles = async (t: T, args: { q: string; sort?: "newest" | "price_asc" | "price_desc" }) =>
  (await t.query(api.listings.search, { ...args, paginationOpts: page })).page.map((l) => l.title);

afterEach(() => {
  jest.useRealTimers();
});

describe("search for words", () => {
  test("words typed without diacritics find listings written with them, and the other way round", async () => {
    // Bug: "masina" finds nothing while "mașină" finds the car, since the index holds the text as typed.
    const { t, ana } = setup();
    await ana.mutation(api.listings.create, CAR);
    await ana.mutation(api.listings.create, FLAT);
    expect(await titles(t, { q: "masina" })).toEqual([CAR.title]);
    expect(await titles(t, { q: "Mașină" })).toEqual([CAR.title]);
    expect(await titles(t, { q: "garsoniera tatarasi" })).toEqual([FLAT.title]);
    expect(await titles(t, { q: "GARSONIERĂ" })).toEqual([FLAT.title]);
  });

  test("the county, the category's names and its everyday words find a listing that does not spell them out", async () => {
    // Bug: "bucuresti" finds nothing because listings there give a sector as their city; "apartamente" misses a flat titled "Garsonieră".
    const { t, ana } = setup();
    await ana.mutation(api.listings.create, { ...CAR, description: "Ținută în garaj." });
    await ana.mutation(api.listings.create, FLAT);
    expect(await titles(t, { q: "bucuresti" })).toEqual([CAR.title]);
    expect(await titles(t, { q: "autoturisme" })).toEqual([CAR.title]);
    expect(await titles(t, { q: "masini" })).toEqual([CAR.title]);
    expect(await titles(t, { q: "apartamente" })).toEqual([FLAT.title]);
    expect(await titles(t, { q: "imobiliare" })).toEqual([FLAT.title]);
  });

  test("an edit rewrites the search text", async () => {
    // Bug: a listing moved to another county or renamed is still found by its old words.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, CAR);
    await ana.mutation(api.listings.update, { id, ...CAR, title: "Dacia Logan", county: "Timiș", city: "Timișoara" });
    expect(await titles(t, { q: "timis" })).toEqual(["Dacia Logan"]);
    expect(await titles(t, { q: "corolla" })).toEqual([]);
    expect(await titles(t, { q: "bucuresti" })).toEqual([]);
  });

  test("the suggestions under the search box count matches typed without diacritics", async () => {
    // Bug: typing "masi" suggests no category.
    const { t, ana } = setup();
    await ana.mutation(api.listings.create, CAR);
    expect(await t.query(api.listings.suggest, { q: "masi" })).toEqual([{ category: "auto", count: 1 }]);
  });

  test("results for words can be ordered by price or date, page after page", async () => {
    // Bug: with words typed, the order is fixed to relevance, or a second page repeats the first.
    const { t, ana } = setup();
    for (const price of [300, 100, 200]) {
      await ana.mutation(api.listings.create, { ...CAR, title: `Corolla ${price}`, price });
    }
    expect(await titles(t, { q: "corolla", sort: "price_asc" })).toEqual(["Corolla 100", "Corolla 200", "Corolla 300"]);
    expect(await titles(t, { q: "corolla", sort: "price_desc" })).toEqual([
      "Corolla 300",
      "Corolla 200",
      "Corolla 100",
    ]);
    expect(await titles(t, { q: "corolla", sort: "newest" })).toEqual(["Corolla 200", "Corolla 100", "Corolla 300"]);
  });

  test("sorted results for words continue on the next page where the last one ended", async () => {
    // Bug: "Load more" repeats the first page, or never says that the results ended.
    const { t, ana } = setup();
    for (const price of [300, 100, 200]) {
      await ana.mutation(api.listings.create, { ...CAR, title: `Corolla ${price}`, price });
    }
    const search = (cursor: string | null) =>
      t.query(api.listings.search, { q: "corolla", sort: "price_asc", paginationOpts: { numItems: 2, cursor } });
    const first = await search(null);
    const second = await search(first.continueCursor);
    expect(
      [first, second].map((result) => ({ titles: result.page.map((l) => l.title), isDone: result.isDone })),
    ).toEqual([
      { titles: ["Corolla 100", "Corolla 200"], isDone: false },
      { titles: ["Corolla 300"], isDone: true },
    ]);
  });
});

describe("migrations", () => {
  test("listings stored before get their search text rewritten, in batches, once", async () => {
    // Bug: after the deploy, old listings keep diacritics in the index and stay hidden from "masina".
    const { t } = setup();
    const old = { ...CAR, sellerId: "user-ana", sellerName: "Ana", status: "active" as const, views: 0 };
    await t.run(async (ctx) => {
      // More than one batch of 100.
      for (let i = 0; i < 120; i++) {
        await ctx.db.insert("listings", { ...old, searchText: `${old.title} ${old.description} ${old.city}` });
      }
    });
    expect(await titles(t, { q: "masina" })).toEqual([]);

    // Each batch schedules the next on a timer: with the test's own clock, run them all to the end.
    jest.useFakeTimers();
    expect(await t.mutation(internal.migrations.run, {})).toContain("searchTextWithoutDiacritics");
    await t.finishAllScheduledFunctions(() => jest.runAllTimers());
    const rows = await t.run((ctx) => ctx.db.query("listings").collect());
    // As the listing is stored now: a later migration may have added to it (its make, say).
    expect(rows.filter((l) => l.searchText === buildSearchText(l) && l.searchText.includes("masina"))).toHaveLength(
      120,
    );
    expect(await t.run((ctx) => ctx.db.query("migrations").collect())).toContainEqual(
      expect.objectContaining({ name: "searchTextWithoutDiacritics", done: true }),
    );

    // A second deploy starts nothing.
    expect(await t.mutation(internal.migrations.run, {})).toEqual([]);
  });
});
