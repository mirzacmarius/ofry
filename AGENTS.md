Ofry is a classifieds marketplace for Romania (Romanian words, prices in lei): a TanStack Router app in `apps/web` on a Convex backend in `packages/backend`, deployed to Cloudflare by Alchemy (`packages/infra`, guide in `docs/DEPLOY.md`).

Development and CI run on the Bun canary pinned in `devDependencies` (`bun`): after `bun install`, put `node_modules/.bin` first on `PATH`. `packageManager` names the stable Bun that installs it.

`bun install` also installs this clone's git hooks (`hk.pkl`, `scripts/hooks.ts`): pre-commit formats and lints the staged files, pre-push runs `bun run verify`. Never skip them (`--no-verify`, `HK=0`): a failing hook is a failing check.

Until 24 December 2026, every test failure you fix gets a row in `docs/TEST-LOG.md`, in the same pull request: a caught regression, a change detector or flaky. Then change detectors are deleted and their patterns banned here; tests for authorization, privacy, migrations or concurrency never are.

Work is done when `bun run verify` passes on a branch that holds the latest `main`. Build it with the CI placeholders `VITE_CONVEX_URL=https://ci-placeholder-1.convex.cloud` and `VITE_CONVEX_SITE_URL=https://ci-placeholder-1.convex.site` so sizes match CI.

CI is GitHub Actions (`docs/CI.md`): three jobs side by side on each pull request, `lint, format, types`, `build` and `test`, each failing above its time budget. Read them with `gh api repos/mirzacmarius/ofry/commits/<sha>/check-runs`. A new check goes in `.github/workflows/ci.yml` and in `bun run verify`; checks and lint rules are only ever added. `main` takes a pull request only when the three are green on a branch that holds the latest `main` (a ruleset, `docs/CI.md`): if a merge is refused for being behind, update the branch and wait for them again. Heavy's `ci-cd/gate` status no longer gates Ofry: ignore it.

Pages are built from the parts in `packages/ui`; `docs/DESIGN.md` says what each is for and `/design` shows them live.

The build fails when a page goes over its byte budget (`apps/web/budgets.ts`). Raising a budget is Marius's decision and goes in its own pull request, with the reason.
