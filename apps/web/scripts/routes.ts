import { Generator, getConfig } from "@tanstack/router-generator";

/**
 * Writes `src/routeTree.gen.ts` from the files under `src/routes`, as the Vite
 * plugin does on every build and while the dev server runs. The file is not
 * committed; the install writes it (`bun run generate`), so `bun check` and
 * `bun lint` can read the route types without a build first.
 */
const root = new URL("..", import.meta.url).pathname;
const config = getConfig({ target: "react", autoCodeSplitting: true }, root);
await new Generator({ config, root }).run();
