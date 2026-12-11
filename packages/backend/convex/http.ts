import { httpRouter } from "convex/server";

import { authComponent, createAuth } from "./auth";
import { unsubscribeLink } from "./emails";
import { head, sitemap } from "./seo";

const http = httpRouter();

authComponent.registerRoutes(http, createAuth, { cors: true });

// Mail apps' own "unsubscribe" button posts to the same address the link opens.
http.route({ path: "/email/unsubscribe", method: "GET", handler: unsubscribeLink });
http.route({ path: "/email/unsubscribe", method: "POST", handler: unsubscribeLink });

// For the web app's Worker: a page's <head> for search engines and link previews, and the sitemap.
http.route({ path: "/seo/head", method: "GET", handler: head });
http.route({ path: "/seo/sitemap", method: "GET", handler: sitemap });

export default http;
