/**
 * A car's make and model, the towns of a county and what the price meter compares a listing with
 * (convex/lib/carMatch.ts, localityMatch.ts, priceBand.ts, listings.ts). Each test names the bug it catches.
 */
import { afterEach, describe, expect, jest, mock, test } from "bun:test";
import { readdirSync } from "node:fs";

import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { detectCar } from "../convex/lib/carMatch";
import { CAR_MAKES } from "../convex/lib/cars";
import { COUNTIES } from "../convex/lib/constants";
import { LOCALITIES } from "../convex/lib/localities";
import { canonicalCity } from "../convex/lib/localityMatch";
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
  title: "Dacia Logan 1.5 dCi",
  description: "",
  price: 20_000,
  negotiable: true,
  category: "auto",
  subcategory: "autoturisme",
  county: "Cluj",
  city: "Cluj-Napoca",
  images: [] as Id<"_storage">[],
};
const FLAT = { ...CAR, title: "Apartament 2 camere", category: "imobiliare", subcategory: "apartamente-vanzare" };
const PHONE = { ...CAR, title: "iPhone 13 Pro 128GB", category: "electronice", subcategory: "telefoane" };

function setup() {
  const t = convexTest(schema, modules);
  return {
    t,
    ana: t.withIdentity({ subject: "user-ana", name: "Ana" }),
    bogdan: t.withIdentity({ subject: "user-bogdan", name: "Bogdan" }),
  };
}
type T = ReturnType<typeof setup>["t"];

type Extra = Partial<typeof CAR> & {
  make?: string;
  model?: string;
  year?: number;
  area?: number;
  condition?: "new" | "used";
  status?: "active" | "sold" | "inactive";
  searchText?: string;
};

/** A listing as another seller stored it, without going through the form's checks or its limits. */
const stored = (t: T, fields: Extra) =>
  t.run((ctx) =>
    ctx.db.insert("listings", {
      ...CAR,
      sellerId: "user-cristi",
      sellerName: "Cristi",
      status: "active",
      views: 0,
      searchText: "",
      ...fields,
    }),
  );

const page = { numItems: 20, cursor: null };
const titles = async (t: T, args: Omit<FunctionArgs<typeof api.listings.search>, "paginationOpts">) =>
  (await t.query(api.listings.search, { ...args, paginationOpts: page })).page.map((l) => l.title);
const carOfListing = async (t: T, id: Id<"listings">) => {
  const listing = await t.run((ctx) => ctx.db.get(id));
  return { make: listing?.make, model: listing?.model };
};
const meter = async (t: T, id: Id<"listings">) => (await t.query(api.listings.get, { id }))?.priceStats;

async function refused(call: Promise<unknown>, message: string) {
  const error: unknown = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error instanceof Error ? error.message : error).toContain(message);
}

afterEach(() => {
  jest.useRealTimers();
});

describe("make and model", () => {
  test("a title names the car, however its seller wrote the make", () => {
    // Bug: "VW", "Mercedes C 220" or "320d" give no make, so the car is missing from its make's results.
    const read = (title: string) => {
      const { make, model } = detectCar(title);
      return [make, model].filter(Boolean).join(" ");
    };
    expect(
      [
        "VW Golf 7 1.6 TDI",
        "Mercedes-Benz C 220 CDI Avantgarde",
        "Mercedes E350 4Matic",
        "BMW 320d F30 xDrive",
        "Skoda Octavia 3 1.6 TDI Style",
        "Citroen C4 Picasso 7 locuri",
        "Range Rover Evoque 2.0 TD4",
        "Logan 1.5 dCi 2015, primul proprietar",
        "Seat Leon FR",
        "Renault 2019 unic proprietar",
      ].map((title) => read(title)),
    ).toEqual([
      "Volkswagen Golf",
      "Mercedes-Benz Clasa C",
      "Mercedes-Benz Clasa E",
      "BMW Seria 3",
      "Skoda Octavia",
      "Citroën C4 Picasso",
      "Land Rover Range Rover Evoque",
      "Dacia Logan",
      "Seat Leon",
      "Renault",
    ]);
  });

  test("a word that is also a model's name does not make a listing that car", () => {
    // Bug: "Vând rapid" becomes a Skoda Rapid, and a "Leon" with no make becomes a Seat when Cupra has one too.
    expect(
      ["Vând rapid mașină de familie", "Leon FR 2019", "Mașină superbă, ținută în garaj"].map((title) =>
        detectCar(title),
      ),
    ).toEqual(Array.from({ length: 3 }, () => ({ make: undefined, model: undefined })));
  });

  test("no make has the same model twice, and no model is another make's name", () => {
    // Bug: a typo in the list gives the model picker two equal options, or a title's make is read as a model.
    const makes = new Set(Object.keys(CAR_MAKES));
    const doubled = Object.entries(CAR_MAKES).filter(([, models]) => new Set(models).size !== models.length);
    const named = Object.values(CAR_MAKES)
      .flat()
      .filter((model) => makes.has(model));
    expect({ doubled, named }).toEqual({ doubled: [], named: [] });
  });

  test("the make and model a seller chose are stored as the list spells them; a model outside it is kept", async () => {
    // Bug: "volkswagen" and "Volkswagen" are stored as two makes, so the make filter finds half of them.
    const { t, ana } = setup();
    const golf = await ana.mutation(api.listings.create, { ...CAR, make: "volkswagen", model: "golf plus" });
    const rare = await ana.mutation(api.listings.create, { ...CAR, make: "Dacia", model: " Nova  GTi " });
    const other = await ana.mutation(api.listings.create, { ...CAR, make: "Altă marcă", model: "Lada Niva" });
    expect(await carOfListing(t, golf)).toEqual({ make: "Volkswagen", model: "Golf Plus" });
    expect(await carOfListing(t, rare)).toEqual({ make: "Dacia", model: "Nova GTi" });
    expect(await carOfListing(t, other)).toEqual({ make: "Altă marcă", model: "Lada Niva" });
  });

  test("a make that is not in the list is refused, and a model has a length limit", async () => {
    // Bug: anything typed into the request becomes a make in the filters.
    const { ana } = setup();
    await refused(ana.mutation(api.listings.create, { ...CAR, make: "Trabant" }), "Marca nu este validă.");
    await refused(
      ana.mutation(api.listings.create, { ...CAR, make: "Dacia", model: "x".repeat(41) }),
      "Modelul poate avea cel mult 40 de caractere.",
    );
  });

  test("with no make chosen the title is read, and only a car has a make", async () => {
    // Bug: a listing sent by a page loaded before the make field has no make; a bicycle keeps the one it was sent.
    const { t, ana } = setup();
    const car = await ana.mutation(api.listings.create, CAR);
    const onlyMake = await ana.mutation(api.listings.create, { ...CAR, make: "Dacia" });
    const bike = await ana.mutation(api.listings.create, {
      ...CAR,
      category: "sport-hobby",
      subcategory: "biciclete",
      make: "Dacia",
      model: "Logan",
    });
    expect(await carOfListing(t, car)).toEqual({ make: "Dacia", model: "Logan" });
    expect(await carOfListing(t, onlyMake)).toEqual({ make: "Dacia", model: "Logan" });
    expect(await carOfListing(t, bike)).toEqual({ make: undefined, model: undefined });
  });

  test("a car moved to another subcategory loses its make", async () => {
    // Bug: car parts moved out of Autoturisme still show up under the make filter and in its price meter.
    const { t, ana } = setup();
    const id = await ana.mutation(api.listings.create, { ...CAR, make: "Dacia", model: "Logan" });
    await ana.mutation(api.listings.update, { id, ...CAR, subcategory: "piese-auto", make: "Dacia", model: "Logan" });
    expect(await carOfListing(t, id)).toEqual({ make: undefined, model: undefined });
  });

  test("the make and model filters find only those cars, in every order", async () => {
    // Bug: the filter is ignored, or reading by make forgets the other filters (the category, the price order).
    const { t, ana } = setup();
    await ana.mutation(api.listings.create, { ...CAR, title: "Logan alb", price: 300 });
    await ana.mutation(api.listings.create, { ...CAR, title: "Dacia Duster 4x4", price: 100 });
    await ana.mutation(api.listings.create, { ...CAR, title: "VW Golf 7", price: 200 });
    expect(await titles(t, { make: "Dacia" })).toEqual(["Dacia Duster 4x4", "Logan alb"]);
    expect(await titles(t, { make: "Dacia", model: "Logan" })).toEqual(["Logan alb"]);
    expect(await titles(t, { make: "Dacia", sort: "price_desc" })).toEqual(["Logan alb", "Dacia Duster 4x4"]);
    expect(await titles(t, { make: "Dacia", category: "imobiliare" })).toEqual([]);
    expect(await titles(t, { q: "masina", make: "Dacia", model: "Duster" })).toEqual(["Dacia Duster 4x4"]);
  });

  test("a search for the make's name finds a car whose title has only the model", async () => {
    // Bug: "dacia" misses a listing titled "Logan alb".
    const { t, ana } = setup();
    await ana.mutation(api.listings.create, { ...CAR, title: "Logan alb" });
    await ana.mutation(api.listings.create, { ...CAR, title: "Lada Niva", make: "Altă marcă" });
    expect(await titles(t, { q: "dacia" })).toEqual(["Logan alb"]);
    expect(await titles(t, { q: "marca" })).toEqual([]);
  });

  test("a saved search for a make counts only that make's new cars", async () => {
    // Bug: someone waiting for a Dacia is told about every new car.
    const { ana, bogdan, t } = setup();
    jest.useFakeTimers();
    await bogdan.mutation(api.savedSearches.save, { category: "auto", subcategory: "autoturisme", make: "Dacia" });
    await ana.mutation(api.listings.create, { ...CAR, title: "VW Golf 7" });
    await ana.mutation(api.listings.create, CAR);
    await t.finishAllScheduledFunctions(() => jest.runAllTimers());
    expect(await bogdan.query(api.savedSearches.list, {})).toMatchObject([{ make: "Dacia", newCount: 1 }]);
  });
});

describe("towns", () => {
  test("every county has its towns, the county seat among them", () => {
    // Bug: a county's name is spelled differently in the two lists, so its listing form suggests nothing.
    expect(Object.keys(LOCALITIES).sort()).toEqual([...COUNTIES].sort());
    expect(
      Object.values(LOCALITIES).filter((towns) => towns.length < 3 || new Set(towns).size !== towns.length),
    ).toEqual([]);
  });

  test("a town is stored under one name however it was typed; a village stays as typed", () => {
    // Bug: "cluj napoca", "Cluj" and "Cluj-Napoca" are three places to the locality filter.
    expect(
      (
        [
          ["Cluj", "cluj napoca"],
          ["Cluj", "Cluj"],
          ["Mureș", "Tg. Mures"],
          ["Vâlcea", "Rm Vâlcea"],
          ["Mehedinți", "Turnu Severin"],
          ["București", "sector 3"],
          ["București", "Bucuresti, Sect. 2, Titan"],
          ["București", "bucurești"],
          ["Cluj", "  Florești "],
          ["Iași", "Valea   Lupului"],
        ] as const
      ).map(([county, typed]) => canonicalCity(county, typed)),
    ).toEqual([
      "Cluj-Napoca",
      "Cluj-Napoca",
      "Târgu Mureș",
      "Râmnicu Vâlcea",
      "Drobeta-Turnu Severin",
      "Sectorul 3",
      "Sectorul 2",
      "București",
      "Florești",
      "Valea Lupului",
    ]);
  });

  test("the locality filter finds a town's listings however their sellers typed it", async () => {
    // Bug: a listing in "cluj napoca" is missing when the buyer picks Cluj-Napoca.
    const { t, ana } = setup();
    await ana.mutation(api.listings.create, { ...CAR, title: "În oraș", city: "cluj napoca" });
    const edited = await ana.mutation(api.listings.create, { ...CAR, title: "Mutat", city: "Turda" });
    await ana.mutation(api.listings.create, { ...CAR, title: "La Turda", city: "turda" });
    await ana.mutation(api.listings.update, { id: edited, ...CAR, title: "Mutat", city: "CLUJ" });
    expect(await titles(t, { county: "Cluj", city: "Cluj-Napoca" })).toEqual(["Mutat", "În oraș"]);
    expect(await titles(t, { county: "Cluj", city: "Turda" })).toEqual(["La Turda"]);
    expect(await titles(t, { q: "masina", county: "Cluj", city: "Turda" })).toEqual(["La Turda"]);
  });

  test("a saved search for a town counts only that town's new listings", async () => {
    // Bug: someone waiting for a car in Turda is told about every new car in the county.
    const { ana, bogdan, t } = setup();
    jest.useFakeTimers();
    await bogdan.mutation(api.savedSearches.save, { county: "Cluj", city: "Turda" });
    await ana.mutation(api.listings.create, { ...CAR, city: "Dej" });
    await ana.mutation(api.listings.create, { ...CAR, city: "turda" });
    await t.finishAllScheduledFunctions(() => jest.runAllTimers());
    expect(await bogdan.query(api.savedSearches.list, {})).toMatchObject([{ city: "Turda", newCount: 1 }]);
  });
});

describe("migrations", () => {
  test("listings stored before get their make, model and town name, and are found by them", async () => {
    // Bug: after the deploy the make filter and the locality filter find only listings published since.
    const { t } = setup();
    const logan = await stored(t, { title: "Logan 2012", city: "cluj napoca", searchText: "logan 2012" });
    const chosen = await stored(t, { title: "Mașina mea", make: "Altă marcă", model: "Lada Niva" });
    const bike = await stored(t, { title: "Bicicletă Dacia", category: "sport-hobby", subcategory: "biciclete" });
    jest.useFakeTimers();
    await t.mutation(internal.migrations.run, {});
    await t.finishAllScheduledFunctions(() => jest.runAllTimers());
    expect(await t.run((ctx) => ctx.db.get(logan))).toMatchObject({
      make: "Dacia",
      model: "Logan",
      city: "Cluj-Napoca",
    });
    expect(await carOfListing(t, chosen)).toEqual({ make: "Altă marcă", model: "Lada Niva" });
    expect(await carOfListing(t, bike)).toEqual({ make: undefined, model: undefined });
    expect(await titles(t, { q: "dacia", make: "Dacia", county: "Cluj", city: "Cluj-Napoca" })).toEqual(["Logan 2012"]);
    expect(await t.mutation(internal.migrations.run, {})).toEqual([]);
  });
});

describe("price meter", () => {
  test("a car is compared with the same model of about the same age, not with every car", async () => {
    // Bug: a 2015 Logan is "expensive" next to old Logans and "cheap" next to BMWs.
    const { t } = setup();
    const logan = { make: "Dacia", model: "Logan" };
    const id = await stored(t, { ...logan, year: 2015 });
    for (const [i, price] of [18_000, 19_000, 20_000, 21_000, 22_000].entries()) {
      await stored(t, { ...logan, year: 2012 + i, price });
    }
    for (let i = 0; i < 6; i++) await stored(t, { ...logan, year: 2006, price: 5000 });
    for (let i = 0; i < 6; i++) await stored(t, { make: "BMW", model: "Seria 5", year: 2015, price: 90_000 });
    for (let i = 0; i < 6; i++) await stored(t, { ...logan, year: 2015, price: 1000, status: "sold" });
    expect(await meter(t, id)).toEqual({ low: 19_000, high: 21_000, count: 5, basis: "Dacia Logan din 2012–2018" });
  });

  test("a car with no make, or with too few of its model, has no meter", async () => {
    // Bug: with nothing alike to compare, the meter falls back to every car on the site.
    const { t } = setup();
    const unknown = await stored(t, { title: "Mașină de epocă" });
    const lonely = await stored(t, { make: "Dacia", model: "Spring" });
    for (let i = 0; i < 8; i++) {
      await stored(t, { make: "Dacia", model: "Logan", price: 10_000 + i * 1000 });
      await stored(t, { title: "Mașină de epocă", price: 10_000 + i * 1000 });
    }
    expect([await meter(t, unknown), await meter(t, lonely)]).toEqual([null, null]);
  });

  test("a flat is compared by its price per m² with flats in its town", async () => {
    // Bug: a studio is "cheap" next to four-room flats, and a flat in the city next to flats in small towns.
    const { t } = setup();
    const id = await stored(t, { ...FLAT, area: 50, price: 500_000 });
    for (const price of [800_000, 900_000, 1_000_000, 1_100_000, 1_200_000])
      await stored(t, { ...FLAT, area: 100, price });
    for (let i = 0; i < 6; i++) await stored(t, { ...FLAT, city: "Turda", area: 50, price: 100_000 + i });
    expect(await meter(t, id)).toEqual({
      low: 450_000,
      high: 550_000,
      count: 5,
      basis: "apartamente de vânzare din Cluj-Napoca, după prețul pe m²",
    });
  });

  test("a town with too few flats is compared with its county; a flat with no area has no meter", async () => {
    // Bug: a flat in a small town never gets a meter, or one with no area is compared by its whole price.
    const { t } = setup();
    const inDej = await stored(t, { ...FLAT, city: "Dej", area: 50, price: 200_000 });
    const noArea = await stored(t, { ...FLAT, price: 200_000 });
    for (const price of [400_000, 500_000, 600_000, 700_000, 800_000]) await stored(t, { ...FLAT, area: 100, price });
    for (let i = 0; i < 6; i++) await stored(t, { ...FLAT, county: "Iași", city: "Iași", area: 50, price: 900_000 });
    expect(await meter(t, inDej)).toEqual({
      low: 250_000,
      high: 350_000,
      count: 5,
      basis: "apartamente de vânzare din județul Cluj, după prețul pe m²",
    });
    expect(await meter(t, noArea)).toBeNull();
  });

  test("anything else is compared with listings of a similar title, in the same condition", async () => {
    // Bug: a used iPhone is compared with phone cases, with other phones and with new ones.
    const { t } = setup();
    const used = { ...PHONE, condition: "used" as const };
    const id = await stored(t, { ...used, price: 3000 });
    for (const price of [2800, 2900, 3000, 3100, 3200]) {
      await stored(t, { ...used, title: "Vând iPhone 13 Pro 256GB, impecabil", price });
    }
    for (let i = 0; i < 6; i++) await stored(t, { ...used, title: "Husă silicon iPhone", price: 30 });
    for (let i = 0; i < 6; i++) await stored(t, { ...used, title: "Samsung Galaxy S23 128GB", price: 2000 });
    for (let i = 0; i < 6; i++) await stored(t, { ...PHONE, condition: "new", price: 5000 });
    expect(await meter(t, id)).toEqual({
      low: 2900,
      high: 3100,
      count: 5,
      basis: "telefoane folosite cu titlu asemănător",
    });
  });

  test("a service and a thing given away have no meter", async () => {
    // Bug: a free sofa is "under the usual price"; a plumber's rate is compared with a wedding band's.
    const { t } = setup();
    const service = { ...CAR, title: "Instalator autorizat", category: "servicii", subcategory: "reparatii" };
    const free = await stored(t, { ...PHONE, price: 0 });
    const plumber = await stored(t, { ...service, price: 150 });
    for (const price of [100, 120, 140, 160, 180, 200]) {
      await stored(t, { ...service, price });
      await stored(t, { ...PHONE, price });
    }
    expect([await meter(t, free), await meter(t, plumber)]).toEqual([null, null]);
  });
});
