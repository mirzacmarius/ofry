// What search engines and link previews read about a public page: its title, description,
// photo and address. They do not run the app's script, so the web app's Worker
// (apps/web/worker) asks seo.ts for this and puts it in the page's <head>.
// Nothing here reads the database.
import { CATEGORIES, COUNTIES, formatLei, getCategory, getSubcategory } from "./constants";
import { clip, escapeHtml, siteName } from "./email";

export type Page = {
  /** 404 for a listing or seller that is gone, so search engines drop the address. */
  status: 200 | 404;
  title: string;
  description: string;
  /** The one address (path and query) search engines should keep for this page. */
  path: string;
  /** False keeps the page out of search results. */
  index: boolean;
  type: "website" | "product" | "profile";
  /** A photo for the link preview; the site's icon when there is none. */
  image?: string | null;
  /** Price in lei, for shops that read it from the preview tags. */
  price?: number;
  /** schema.org data, given the page's full address. */
  data?: (url: string) => Record<string, unknown>;
};

/** Shown in a preview when the page has no photo of its own (a file of the web app). */
const SITE_ICON = "/pwa-512x512.png";
/** Search filters that make a page of their own; any other filter is a view of one of these. */
const LANDING_FILTERS = new Set(["category", "subcategory", "county"]);
/** Categories whose listings are not things for sale, so they are not described as products. */
const NOT_PRODUCTS = new Set(["locuri-de-munca", "servicii"]);

/**
 * The site's address for links: SITE_URL when it is set in Convex (also used by emails), else
 * the address the visitor used. Empty when neither is a web address.
 */
export function siteOrigin(visited: string | null) {
  for (const candidate of [process.env.SITE_URL, visited]) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch {
      // Not an address: try the next one.
    }
  }
  return "";
}

/** /search: a category, a subcategory or a county is a page of its own; a typed search is not. */
export function searchPage(params: URLSearchParams): Page {
  const name = siteName();
  const category = getCategory(params.get("category") ?? undefined);
  const subcategory = getSubcategory(category?.slug, params.get("subcategory") ?? undefined);
  const county = COUNTIES.find((c) => c === params.get("county"));
  const q = clip(params.get("q") ?? "", 60);
  const where = county ? ` în ${county}` : "";

  const path = new URLSearchParams();
  if (category) path.set("category", category.slug);
  if (subcategory) path.set("subcategory", subcategory.slug);
  if (county) path.set("county", county);
  const query = path.toString();

  // Every filter in the address is one of the three, and each names something that exists.
  const known = [...params.keys()].every((key) => LANDING_FILTERS.has(key));
  const valid =
    (!params.has("category") || !!category) &&
    (!params.has("subcategory") || !!subcategory) &&
    (!params.has("county") || !!county);

  const what = subcategory?.name ?? category?.name;
  const subject = q ? `„${q}”${where}` : what ? `${what}${where}` : county ? `Anunțuri${where}` : "Toate anunțurile";
  return {
    status: 200,
    title: `${subject}${q ? ": anunțuri" : ""} | ${name}`,
    description: q
      ? `Anunțuri pentru „${q}”${where} pe ${name}: prețuri, fotografii și vânzători cărora le poți scrie direct.`
      : `${what ?? "Anunțuri"}${where || " din toată România"}: prețuri și fotografii, de la vânzători cărora le poți scrie direct pe ${name}.`,
    path: query ? `/search?${query}` : "/search",
    index: known && valid,
    type: "website",
  };
}

type ListingFacts = {
  _id: string;
  title: string;
  description: string;
  price: number;
  category: string;
  subcategory: string;
  condition?: "new" | "used";
  county: string;
  city: string;
  status: "active" | "sold" | "inactive";
  sellerName: string;
};

/** A listing's page. `photos` are its photos' addresses, the first one first. */
export function listingPage(listing: ListingFacts, photos: string[]): Page {
  const name = siteName();
  const price = formatLei(listing.price);
  const place = listing.city === listing.county ? listing.city : `${listing.city}, ${listing.county}`;
  const sold = listing.status === "sold";
  const category = getCategory(listing.category);
  const subcategory = getSubcategory(listing.category, listing.subcategory);
  const description = clip(`${sold ? "Vândut. " : ""}${price} · ${place}. ${listing.description}`, 200);
  return {
    status: 200,
    title: `${clip(listing.title, 70)} · ${price} · ${listing.city} | ${name}`,
    description,
    path: `/listing/${listing._id}`,
    // A sold listing stays readable for whoever has its link, and leaves the search results.
    index: !sold,
    type: NOT_PRODUCTS.has(listing.category) ? "website" : "product",
    image: photos[0] ?? null,
    price: listing.price,
    data: NOT_PRODUCTS.has(listing.category)
      ? undefined
      : (url) => ({
          "@context": "https://schema.org",
          "@type": "Product",
          name: listing.title,
          description: clip(listing.description, 500),
          ...(photos.length > 0 ? { image: photos } : {}),
          ...(category ? { category: [category.name, subcategory?.name].filter(Boolean).join(" > ") } : {}),
          offers: {
            "@type": "Offer",
            url,
            price: listing.price,
            priceCurrency: "RON",
            availability: sold ? "https://schema.org/SoldOut" : "https://schema.org/InStock",
            ...(listing.condition
              ? {
                  itemCondition:
                    listing.condition === "new"
                      ? "https://schema.org/NewCondition"
                      : "https://schema.org/UsedCondition",
                }
              : {}),
            areaServed: place,
            seller: { "@type": "Person", name: listing.sellerName },
          },
        }),
  };
}

/** "un anunț activ", "3 anunțuri active", "25 de anunțuri active". */
function activeListings(count: number) {
  if (count === 1) return "un anunț activ";
  const lastTwo = count % 100;
  return `${count} ${count >= 20 && (lastTwo === 0 || lastTwo >= 20) ? "de " : ""}anunțuri active`;
}

/** A seller's public page. */
export function sellerPage(seller: {
  id: string;
  name: string;
  active: number;
  city: string | null;
  bio: string | null;
  avatarUrl: string | null;
}): Page {
  const name = siteName();
  const from = seller.city ? ` din ${seller.city}` : "";
  return {
    status: 200,
    title: `${seller.name}: anunțuri pe ${name}`,
    description: clip(
      `${seller.name}${from} are ${activeListings(seller.active)} pe ${name}.${seller.bio ? ` ${seller.bio}` : ""}`,
      200,
    ),
    path: `/seller/${seller.id}`,
    index: seller.active > 0,
    type: "profile",
    image: seller.avatarUrl,
  };
}

/** For a listing or a seller that does not exist, or no longer does. */
export function missingPage(title: string): Page {
  const name = siteName();
  return {
    status: 404,
    title: `${title} | ${name}`,
    description: `Pagina a fost ștearsă sau a expirat. Caută alte anunțuri pe ${name}.`,
    path: "",
    index: false,
    type: "website",
  };
}

/**
 * The tags for a page's <head>. `origin` is the site's address ("" when unknown: the tags that
 * need a full address are then left out).
 */
export function headHtml(page: Page, origin: string) {
  const name = siteName();
  const url = origin && page.status === 200 ? `${origin}${page.path}` : "";
  const image = page.image ?? (origin ? `${origin}${SITE_ICON}` : "");
  const tag = (attribute: "name" | "property", key: string, content: string) =>
    `<meta ${attribute}="${key}" content="${escapeHtml(content)}">`;
  const tags = [
    `<title>${escapeHtml(page.title)}</title>`,
    tag("name", "description", page.description),
    ...(page.index ? [] : [tag("name", "robots", "noindex")]),
    ...(url ? [`<link rel="canonical" href="${escapeHtml(url)}">`] : []),
    tag("property", "og:site_name", name),
    tag("property", "og:locale", "ro_RO"),
    tag("property", "og:type", page.type),
    tag("property", "og:title", page.title),
    tag("property", "og:description", page.description),
    ...(url ? [tag("property", "og:url", url)] : []),
    ...(image ? [tag("property", "og:image", image)] : []),
    ...(page.type === "product" && page.price !== undefined
      ? [tag("property", "product:price:amount", String(page.price)), tag("property", "product:price:currency", "RON")]
      : []),
    // A large picture only for a page's own photo: the site's icon is a small square.
    tag("name", "twitter:card", page.image ? "summary_large_image" : "summary"),
  ];
  if (url && page.data) {
    // "<" goes out as its JSON escape, so that nothing in a listing's text can close the script.
    const json = JSON.stringify(page.data(url)).replaceAll("<", String.raw`\u003c`);
    tags.push(`<script type="application/ld+json">${json}</script>`);
  }
  return tags.join("\n    ");
}

export type SitemapEntry = { path: string; modified?: number };

/** Pages that are always there: the home page, every category and subcategory, the help pages. */
export function sitemapPages(): SitemapEntry[] {
  return [
    { path: "/" },
    { path: "/search" },
    ...CATEGORIES.flatMap((c) => [
      { path: `/search?category=${c.slug}` },
      ...c.subcategories.map((s) => ({ path: `/search?category=${c.slug}&subcategory=${s.slug}` })),
    ]),
    { path: "/help" },
    { path: "/contact" },
    { path: "/terms" },
    { path: "/privacy" },
  ];
}

/** https://www.sitemaps.org/protocol.html */
export function sitemapXml(origin: string, entries: SitemapEntry[]) {
  const urls = entries.map(({ path, modified }) => {
    const lastmod = modified === undefined ? "" : `<lastmod>${new Date(modified).toISOString().slice(0, 10)}</lastmod>`;
    return `  <url><loc>${escapeHtml(`${origin}${path}`)}</loc>${lastmod}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}
