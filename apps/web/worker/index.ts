// The Worker's entry (packages/infra/alchemy.run.ts names it). Only the handler is exported
// here: Cloudflare reads every export of this file as a handler and refuses anything else.
import type { Env } from "./handle.ts";
import { handle } from "./handle.ts";

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
};
