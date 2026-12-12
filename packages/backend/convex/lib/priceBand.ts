import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { CARS_SUBCATEGORY, getSubcategory, OTHER_MAKE } from "./constants";
import { normalize } from "./searchText";

/** The usual price of listings like this one, and what "like this one" meant. */
export type PriceBand = { low: number; high: number; count: number; basis: string };

/** Fewer listings than this say nothing useful. */
const MIN_COMPARED = 5;
/** The newest listings read to find the ones to compare with. */
const READ = 400;
/** A car is compared with the same model made up to this many years before or after. */
const YEARS_APART = 3;

/** A job or a service has no usual price, and neither has what is given away. */
const NO_BAND = new Set(["locuri-de-munca", "servicii"]);

/** Words of a title that say nothing about what is sold. */
const FILLER = new Set(
  (
    "de cu si in la din pe pt pentru sau ca ori vand vind vanzare ofer urgent nou noua noi stare impecabil " +
    "impecabila perfect perfecta foarte bun buna pret negociabil fix lei ron euro eur garantie factura schimb"
  ).split(" "),
);

/** The words of a title that tell listings apart: "iPhone 13 Pro, ca nou" is iphone, 13, pro. */
export function titleWords(title: string) {
  return new Set(
    normalize(title)
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 1 && !FILLER.has(word)),
  );
}

/**
 * Two titles are alike when the other has most of this one's words (three in five, rounded up):
 * an "iPhone 13 Pro 128GB" is like an "iPhone 13 Pro 256GB", not like an "iPhone 11 Pro".
 */
export function alikeTitles(mine: Set<string>, theirs: Set<string>) {
  if (mine.size === 0) return false;
  const needed = Math.ceil(mine.size * 0.6);
  let shared = 0;
  for (const word of mine) if (theirs.has(word)) shared += 1;
  return shared >= needed;
}

/** The 25th to 75th percentile of the prices, or null when they are too few or all the same. */
export function bandOf(prices: number[], basis: string): PriceBand | null {
  if (prices.length < MIN_COMPARED) return null;
  const sorted = [...prices].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
  const low = at(0.25);
  const high = at(0.75);
  return high > low ? { low, high, count: sorted.length, basis } : null;
}

/** Three significant digits: a price worked out from a price per m² is not exact to the leu. */
function rounded(n: number) {
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 2);
  return Math.round(n / unit) * unit;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

type Listing = Doc<"listings">;

/** Other active listings with a price, the newest of the listing's subcategory. */
async function inSubcategory(ctx: QueryCtx, listing: Listing) {
  // Only the subcategory's range: a change elsewhere in the category doesn't re-run the listing page.
  const rows = await ctx.db
    .query("listings")
    .withIndex("by_status_category_subcategory", (i) =>
      i.eq("status", "active").eq("category", listing.category).eq("subcategory", listing.subcategory),
    )
    .order("desc")
    .take(READ);
  return rows.filter((l) => l._id !== listing._id && l.price > 0);
}

/** A car against the same make and model of about the same age. */
async function carBand(ctx: QueryCtx, listing: Listing) {
  const { make, model, year } = listing;
  if (!make || !model || make === OTHER_MAKE) return null;
  const same = await ctx.db
    .query("listings")
    .withIndex("by_status_make_model", (i) => i.eq("status", "active").eq("make", make).eq("model", model))
    .order("desc")
    .take(READ);
  const compared = same.filter(
    (l) =>
      l._id !== listing._id &&
      l.price > 0 &&
      (year === undefined || (l.year !== undefined && Math.abs(l.year - year) <= YEARS_APART)),
  );
  const years = year === undefined ? "" : ` din ${year - YEARS_APART}–${year + YEARS_APART}`;
  return bandOf(
    compared.map((l) => l.price),
    `${make} ${model}${years}`,
  );
}

/** A home or a plot by its price per m², against its town, or its county when the town has too few. */
async function areaBand(ctx: QueryCtx, listing: Listing, name: string) {
  const { area, county, city } = listing;
  if (!area || area <= 0) return null;
  const measured = (await inSubcategory(ctx, listing)).filter((l) => l.county === county && l.area && l.area > 0);
  const places: [Listing[], string][] = [
    [measured.filter((l) => l.city === city), city],
    [measured, county === "București" ? county : `județul ${county}`],
  ];
  for (const [rows, where] of places) {
    const band = bandOf(
      rows.map((l) => (l.price / (l.area ?? area)) * area),
      `${name} din ${where}, după prețul pe m²`,
    );
    if (band) return { ...band, low: rounded(band.low), high: rounded(band.high) };
  }
  return null;
}

/** Anything else against listings of its subcategory with a similar title, in the same condition. */
async function titleBand(ctx: QueryCtx, listing: Listing, name: string) {
  const mine = titleWords(listing.title);
  const { condition } = listing;
  const compared = (await inSubcategory(ctx, listing)).filter(
    (l) => (!condition || l.condition === condition) && alikeTitles(mine, titleWords(l.title)),
  );
  const state = condition === "new" ? " noi" : condition === "used" ? " folosite" : "";
  return bandOf(
    compared.map((l) => l.price),
    `${name}${state} cu titlu asemănător`,
  );
}

/**
 * The usual price of listings like this one, for the listing page's meter: like with like, or
 * nothing. A 2008 Logan is not compared with every car on the site, nor a studio with a villa.
 */
export async function priceBand(ctx: QueryCtx, listing: Listing): Promise<PriceBand | null> {
  if (listing.price <= 0 || NO_BAND.has(listing.category)) return null;
  if (listing.subcategory === CARS_SUBCATEGORY) return await carBand(ctx, listing);
  const name = lowerFirst(getSubcategory(listing.category, listing.subcategory)?.name ?? "anunțuri");
  if (listing.category === "imobiliare") return await areaBand(ctx, listing, name);
  return await titleBand(ctx, listing, name);
}
