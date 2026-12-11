import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import "varlock/auto-load";

export default Alchemy.Stack(
  "ofry",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const webWorker = yield* Cloudflare.Website.Vite("web", {
      rootDir: "../../apps/web",
      // The Worker beside the files (apps/web/worker): a page's <head> for search engines and
      // link previews, the sitemap, and 404 for a file that is not there. No address is routed
      // to it first (`runWorkerFirst`): files, and the app's HTML for a browser opening a page,
      // are served without it, so people's visits never depend on the Workers allowance.
      main: "worker/index.ts",
      assets: {
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "single-page-application",
      },
      env: {
        VITE_CONVEX_URL: Config.String("VITE_CONVEX_URL"),
        VITE_CONVEX_SITE_URL: Config.String("VITE_CONVEX_SITE_URL"),
      },
      dev: {
        port: 3001,
      },
    });

    return {
      web: webWorker.url,
    };
  }),
);
