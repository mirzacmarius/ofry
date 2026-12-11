import fs from "node:fs";
import path from "node:path";

import type { Plugin } from "vite";

import { SITE } from "./agents.ts";

/*
 * What search engines and link previews read from the site's files, finished at build with the
 * site's address (SITE_URL), since both need a full address:
 * - robots.txt gets the sitemap's address as its last line. The sitemap itself is written on
 *   request (worker/handle.ts);
 * - the picture that index.html offers for link previews.
 * The title, description and photo of a listing, a seller or a search are the Worker's.
 */

/** As written in index.html. */
const PREVIEW_PICTURE = 'content="/pwa-512x512.png"';

export function crawlers(): Plugin {
  return {
    name: "ofry-crawlers",
    apply: "build",
    transformIndexHtml(html) {
      if (!html.includes(PREVIEW_PICTURE)) {
        throw new Error(`crawlers: index.html no longer names its preview picture as ${PREVIEW_PICTURE}`);
      }
      return html.replace(PREVIEW_PICTURE, `content="${SITE}/pwa-512x512.png"`);
    },
    writeBundle(options, bundle) {
      // Only the browser build writes index.html, next to the copy of public/robots.txt.
      if (!options.dir || !("index.html" in bundle)) return;
      const file = path.join(options.dir, "robots.txt");
      const rules = fs.readFileSync(file, "utf8").trimEnd();
      fs.writeFileSync(file, `${rules}\n\nSitemap: ${SITE}/sitemap.xml\n`);
    },
  };
}
