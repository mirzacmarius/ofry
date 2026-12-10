# CI runs on heavy, on Marius's Mac

Marius decided (10 December 2026) to run Ofry's CI with [heavy](https://github.com/pnkfluffy/heavy) on his own Mac, as devize does (its ADR 0053). Heavy runs jobs over SSH on machines you own; its PR gate (`gh-tools/pr_gate.py`) runs on the Mac as a launchd agent, and one gate serves every repository enrolled on that Mac.

## How heavy checks a PR

- Every minute the gate lists the open PRs into `main`. It runs a PR only when its author and the account that pushed its head are in heavy's `pushers` (Marius's login, which every agent pushes as), and only from branches of this repository, never from forks.
- It tests the merge of the PR into `main` with the checks of `.ci/factory.json` at the tip of `main`: lint, typecheck (which builds the web app against the page budgets, with the CI placeholder Convex URLs) and test. Each check is its own job and starts with `bun install --frozen-lockfile`. Together they are `bun run verify`.
- It posts the result on the PR's head as the commit status `ci-cd/gate`: `pending` while it runs, then `success`, or `failure` naming the checks that failed. It checks `main`'s tip too. Read it with `gh api repos/mirzacmarius/ofry/commits/<sha>/status`.

A check runs in a copy of the tree under `~/compute-router.noindex`, on the Mac or on another machine heavy has (Marius's iMac), with the Node of `.node-version` (24), which heavy downloads, and the exact Bun of `package.json`'s `packageManager`, which heavy takes only from `~/compute-router.noindex/bun/v<version>` on that machine. That Bun only installs: each check then puts `node_modules/.bin` first on `PATH`, so lint, types, build and tests run on the Bun canary that `devDependencies` pins, as on GitHub Actions and in development. Heavy accepts only a stable release in `packageManager`, so the canary cannot go there. Heavy keeps notes in a `.heavy` folder of each copy, so `.gitignore` names it. The copy leaves out every `.env.*` file, to keep secrets off the machines; the setup script names Ofry's two committed `.env.schema` files in `~/.config/compute/routing.json` (`sync.untracked_allow_paths`), since `bun install` fails at `varlock codegen` without them.

## Setting up the Mac

From an up-to-date checkout of `main` on the Mac, run `sh .ci/setup-mac.sh`. On a Mac that already gates devize it adds Ofry's Bun, enrolls Ofry and restarts the gate; on a new Mac it also installs rsync, Git and gh, an SSH key that only the Mac itself accepts, heavy at the commit devize pins, and the launchd agent. It puts that Bun on heavy's other machines too, over SSH, so have them switched on; a machine without it fails every Ofry check sent there. Remote Login has to be on first. Run it again after `packageManager` moves to another Bun. It waits for the old gate to stop before starting the new one: starting it too soon failed once and left every repository on the Mac ungated.

## Consequences

- CI runs only while the Mac is awake. A PR opened while it sleeps stays `pending` until it wakes, and nobody merges it on CI's word meanwhile.
- The Mac runs the code of every PR that Marius's login pushes, with his account's rights. Heavy runs nothing that anyone else pushed.
- Heavy is v0 with no support promise. `.ci/setup-mac.sh` pins the commit devize pins; moving it is a PR in both repositories.
- The GitHub Actions `check` job runs beside the gate until the gate has passed on the Mac. Then it goes, and the deploy starts from the gate's `success` on `main` instead of from the `CI` workflow.

## Time budgets on GitHub Actions

Every check and every job of `.github/workflows/ci.yml` has a time budget and goes red above it (Marius's CI spec, 10 December 2026). A check is timed to the millisecond by `.github/scripts/within.sh`; a job's waiting, setup and total come from GitHub's own timings, read by `.github/scripts/job-budget.ts` in its last step. Each job's summary lists them.

| What                                    | Budget |
| --------------------------------------- | ------ |
| Waiting for a runner                    | 5 s    |
| Setup (checkout, Bun, install)          | 15 s   |
| Whole job                               | 35 s   |
| `bun lint`, rules that don't read types | 1 s    |
| `bun fmt --check`                       | 1 s    |
| `bun check`                             | 5 s    |
| `bun lint`, rules that read types       | 5 s    |
| Build against the byte budgets          | 15 s   |
| `bun test`                              | 30 s   |

The rules that read types build a type program, which costs what a type check does, so they share its budget. The build has no budget in the spec; 15 s keeps the build job inside its 35 s. A budget only goes down, or comes with a measured reason in its own pull request: a check over budget is a slowdown to find, not a number to raise. Never rerun a red job to get it green.
