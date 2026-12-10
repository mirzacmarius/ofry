Ofry is a classifieds marketplace for Romania (Romanian words, prices in lei): a TanStack Router app in `apps/web` on a Convex backend in `packages/backend`, deployed to Cloudflare by Alchemy (`packages/infra`, guide in `docs/DEPLOY.md`).

Work is done when `bun run verify` passes on a branch that holds the latest `main`. Build it with the CI placeholders `VITE_CONVEX_URL=https://ci-placeholder-1.convex.cloud` and `VITE_CONVEX_SITE_URL=https://ci-placeholder-1.convex.site` so sizes match CI.

Pages are built from the parts in `packages/ui`; `docs/DESIGN.md` says what each is for and `/design` shows them live.

The build fails when a page goes over its byte budget (`apps/web/budgets.ts`). Raising a budget is Marius's decision and goes in its own pull request, with the reason.
