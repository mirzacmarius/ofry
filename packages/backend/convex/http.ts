import { httpRouter } from "convex/server";

import { authComponent, createAuth } from "./auth";
import { unsubscribeLink } from "./emails";

const http = httpRouter();

authComponent.registerRoutes(http, createAuth, { cors: true });

// Mail apps' own "unsubscribe" button posts to the same address the link opens.
http.route({ path: "/email/unsubscribe", method: "GET", handler: unsubscribeLink });
http.route({ path: "/email/unsubscribe", method: "POST", handler: unsubscribeLink });

export default http;
