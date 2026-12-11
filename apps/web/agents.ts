import { CATEGORIES, COUNTIES, FUELS, GEARBOXES } from "@ofry/backend/convex/lib/constants";
import type { Plugin } from "vite";

/**
 * Files for AI agents, written at build from the same constants the app uses, so the category
 * and filter lists cannot drift from the site:
 * - /llms.txt: what Ofry is and how to search it (https://llmstxt.org)
 * - /skills/search-ofry/SKILL.md: the same as an agent skill
 * - /.well-known/ard.json and its older address /.well-known/ai-catalog.json: the catalog
 *   that points agents to the skill (Agentic Resource Discovery)
 * They are real files, so the single-page fallback never answers these addresses with HTML.
 */

/** The site's address, for links that must be absolute; set SITE_URL when the domain changes. */
export const SITE = (process.env.SITE_URL || "https://ofry-web-prod-3ipqixvmzjxvhjfn.mirzacmarius.workers.dev").replace(
  /\/+$/,
  "",
);

const SKILL_PATH = "/skills/search-ofry/SKILL.md";

const code = (values: readonly string[]) => values.map((v) => `\`${v}\``).join(", ");

const categories = CATEGORIES.map(
  (c) =>
    `- [${c.name}](/search?category=${c.slug}) \`${c.slug}\`: ${c.subcategories.map((s) => `${s.name} \`${s.slug}\``).join(", ")}`,
).join("\n");

const searchGuide = `## Search

Open \`/search\` with any of these query parameters:

- \`q\`: words to look for in the title and description
- \`category\` and \`subcategory\`: slugs from the list below
- \`county\`: one of ${code(COUNTIES)}
- \`condition\`: \`new\` or \`used\`
- \`minPrice\`, \`maxPrice\`: whole lei; \`maxPrice=0\` lists free items
- \`sort\`: \`newest\` (default), \`price_asc\`, \`price_desc\`
- Cars (\`category=auto\`): \`minYear\`, \`maxYear\`, \`maxMileage\` in km, \`fuel\` (${code(FUELS)}), \`gearbox\` (${code(GEARBOXES)})
- Property (\`category=imobiliare\`): \`minRooms\`, \`minArea\`, \`maxArea\` in m²

Example: [used phones in Cluj up to 2,000 lei](/search?category=electronice&subcategory=telefoane&county=Cluj&condition=used&maxPrice=2000).

A listing is at \`/listing/<id>\` and a seller's page at \`/seller/<id>\`. Contact details, messages and offers need a signed-in account, so leave those steps to the person.

## Categories

${categories}`;

const llms = `# Ofry.ro

> Free classifieds from all over Romania: property, cars, electronics, home and garden, fashion, kids, sport, pets, jobs and services. The site is in Romanian and prices are in lei (RON).

Anyone can browse and search listings. Posting an ad, saving favourites, messaging a seller and making an offer need an account.

${searchGuide}

## Pages

- [Home](/): newest listings and categories
- [Search](/search): all listings, with filters
- [Help](/help): how buying and selling works
- [Terms](/terms), [Privacy](/privacy), [Contact](/contact)
- [Agent skill](${SKILL_PATH}): the search guide above as a skill file
`;

const skill = `---
name: search-ofry
description: Find items, cars, property, jobs or services for sale in Romania on Ofry.ro by building a search address with filters.
---

# Search Ofry.ro

Ofry.ro is a free classifieds site for Romania, in Romanian, with prices in lei. Build a search address on ${SITE} and open it.

${searchGuide.replace("## Search\n\n", "")}
`;

const catalog = JSON.stringify(
  {
    entries: [
      {
        identifier: `urn:air:${new URL(SITE).host}:search-ofry`,
        displayName: "Search Ofry.ro classifieds",
        type: 'text/markdown; profile="urn:air:agent-skills"',
        url: `${SITE}${SKILL_PATH}`,
        description:
          "How to search Romanian classifieds on Ofry.ro by category, county, price and condition, with car and property filters.",
        representativeQueries: [
          "find a used car for sale in Romania",
          "apartments for rent in Cluj",
          "second hand phones under 2000 lei",
          "free items near Bucharest",
        ],
        tags: ["classifieds", "marketplace", "Romania"],
      },
    ],
  },
  null,
  2,
);

export function agents(): Plugin {
  return {
    name: "ofry-agents",
    apply: "build",
    // After Vite adds index.html, so the check below can tell the app build from any other.
    enforce: "post",
    generateBundle(_options, bundle) {
      if (!("index.html" in bundle)) return;
      for (const [fileName, source] of [
        ["llms.txt", llms],
        [SKILL_PATH.slice(1), skill],
        [".well-known/ard.json", catalog],
        [".well-known/ai-catalog.json", catalog],
      ] as const) {
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}
