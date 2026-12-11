# CI

CI is GitHub Actions on GitHub's own `ubuntu-latest` runners (`.github/workflows/ci.yml`). It runs on every pull request into `main`, on every push to `main`, and in a merge queue once `main` has one. Three jobs run side by side, none waiting on another, and together they are `bun run verify`:

- `lint, format, types`: `bun lint` (rules that don't read types, then those that do), `bun fmt --check` and `bun check`.
- `build`: the web app against its page byte budgets (`apps/web/budgets.ts`), with the CI placeholder Convex URLs.
- `test`: `bun test` in random order, each file with its own modules, then a check that every test file ran and none was skipped.

A pull request's result arrives about 20 s after the push. Read its checks with `gh api repos/mirzacmarius/ofry/commits/<sha>/check-runs`. A newer push to a pull request cancels its run in progress. The deploy follows a green run on `main` (`deploy.yml`). A new check goes in `ci.yml` and in `bun run verify`, and a check or a lint rule only ever gets added, never removed.

Each job sets up with shell steps (`.github/actions/setup`): a shallow fetch of the commit, the Bun of `packageManager` from its release (checked against its SHA-256), `bun install`, and the pinned canary first on `PATH`. There is no dependency cache: restoring one was slower than installing (measured 10 December 2026, figures in the action's comments).

## The rule on main

`main` has a ruleset, `main: CI must pass` (repository settings, Rules; read it with `gh api repos/mirzacmarius/ofry/rulesets`). A pull request merges only when `lint, format, types`, `build` and `test` from GitHub Actions are green on a branch that holds the latest `main`, so the full suite has run on exactly what lands. A commit that hasn't passed them can't be pushed to `main` either, and `main` can't be force-pushed or deleted. The ruleset has no bypass list: it holds for everyone.

When a merge is refused because the branch is behind, bring `main` in (`gh api -X PUT repos/mirzacmarius/ofry/pulls/<n>/update-branch`), wait for the three checks, then merge. A merge queue would do that step by itself; it needs the repository in an organization (see Test selection).

## Why GitHub's runners

Measured side by side on 10 December 2026 (15 runs of the same job on each):

| Runner                        | Waiting p50 / p95                              | Push to result p50 / p95 | Cost for this public repository |
| ----------------------------- | ---------------------------------------------- | ------------------------ | ------------------------------- |
| GitHub `ubuntu-latest`, 4 CPU | 3 / 4 s                                        | 39 / 43 s                | free                            |
| Jog `jog`, 2 CPU              | 18 / 43 s                                      | 52 / 77 s                | $0.0012 a minute                |
| GitHub `ubuntu-24.04-arm`     | 5 / 6 s                                        | 38 / 39 s                | free                            |
| Blacksmith                    | never started: its GitHub app is not installed |                          | 3,000 free minutes a month      |

GitHub's runner is the only one inside the 5 s waiting budget today, at no cost. Blacksmith stays an option once its app is installed, mostly for its persistent disks.

## Heavy, retired for Ofry

Marius set up [heavy](https://github.com/pnkfluffy/heavy) on 10 December 2026 to gate Ofry from his Mac (pull requests 17 and 18), as it gates devize. It no longer gates Ofry, on evidence:

- Its `ci-cd/gate` status failed on every Ofry pull request (0 of 7 green), for its copy of the tree, not Ofry's code.
- It looks for work once a minute, so a result can't come within the spec's minute.
- It retries a failed check once. The CI spec forbids retries, because a retry hides a flaky check.
- It runs only while the Mac is awake, and a GitHub merge queue can't wait on it.

`.ci/factory.json` and `.ci/setup-mac.sh` stay until Ofry is taken off the gate on the Mac, since the same gate serves devize and orvibo. Ignore `ci-cd/gate` on Ofry until then. How it worked:

### How heavy checks a PR

- Every minute the gate lists the open PRs into `main`. It runs a PR only when its author and the account that pushed its head are in heavy's `pushers` (Marius's login, which every agent pushes as), and only from branches of this repository, never from forks.
- It tests the merge of the PR into `main` with the checks of `.ci/factory.json` at the tip of `main`: lint, typecheck (which builds the web app against the page budgets, with the CI placeholder Convex URLs) and test. Each check is its own job and starts with `bun install --frozen-lockfile`. Together they are `bun run verify`.
- It posts the result on the PR's head as the commit status `ci-cd/gate`: `pending` while it runs, then `success`, or `failure` naming the checks that failed. It checks `main`'s tip too. Read it with `gh api repos/mirzacmarius/ofry/commits/<sha>/status`.

A check runs in a copy of the tree under `~/compute-router.noindex`, on the Mac or on another machine heavy has (Marius's iMac), with the Node of `.node-version` (24), which heavy downloads, and the exact Bun of `package.json`'s `packageManager`, which heavy takes only from `~/compute-router.noindex/bun/v<version>` on that machine. That Bun only installs: each check then puts `node_modules/.bin` first on `PATH`, so lint, types, build and tests run on the Bun canary that `devDependencies` pins, as on GitHub Actions and in development. Heavy accepts only a stable release in `packageManager`, so the canary cannot go there. Heavy keeps notes in a `.heavy` folder of each copy, so `.gitignore` names it. The copy leaves out every `.env.*` file, to keep secrets off the machines; the setup script names Ofry's two committed `.env.schema` files in `~/.config/compute/routing.json` (`sync.untracked_allow_paths`), since `bun install` fails at `varlock codegen` without them.

### Setting up the Mac

From an up-to-date checkout of `main` on the Mac, run `sh .ci/setup-mac.sh`. On a Mac that already gates devize it adds Ofry's Bun, enrolls Ofry and restarts the gate; on a new Mac it also installs rsync, Git and gh, an SSH key that only the Mac itself accepts, heavy at the commit devize pins, and the launchd agent. It puts that Bun on heavy's other machines too, over SSH, so have them switched on; a machine without it fails every Ofry check sent there. Remote Login has to be on first. Run it again after `packageManager` moves to another Bun. It waits for the old gate to stop before starting the new one: starting it too soon failed once and left every repository on the Mac ungated.

## Time budgets

Every check and every job of `.github/workflows/ci.yml` has a time budget and goes red above it (Marius's CI spec, 10 December 2026). A check is timed to the millisecond by `.github/scripts/within.sh`; a job's waiting, setup and total are read by `.github/scripts/job-budget.ts` in its last step, from GitHub's own timings and the moment `.github/actions/setup` ended. Each job's summary lists them.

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

## Test selection

A pull request into a branch with a merge queue runs only the tests its changes can reach (`bun test --changed=<base>`, chosen by `.github/scripts/select-tests.ts`); the queue then runs the full suite before anything reaches the branch. Every other run is the full suite: pushes to main, the queue's own runs, and every pull request while main has no merge queue. Today main has none (a merge queue needs the repository in an organization), so every pull request runs the full suite.

`bun test --changed` follows imports from test files. A change to any of these can reach tests in ways imports don't show, so it runs the full suite (`RERUN_EVERYTHING` in the script):

- `packages/backend/**` except test files: the tests load every Convex function by listing `convex/` (convex-test), so no import leads to the module under test. The package's dependencies, Bun settings and `tests/reset.ts` reach every file too.
- `package.json`, `bun.lock`, `bunfig.toml`, `tsconfig.json`, `packages/config/**`: dependencies, the Bun canary, Bun and TypeScript settings.
- `.github/workflows/ci.yml`, `.github/actions/**`, `.github/scripts/**`: how the tests run and how CI checks them.

The proof: a change to `convex/listings.ts` that lets anyone edit someone else's listing reaches no test file by imports, so `bun test --changed` alone runs no test and passes; with the list above, CI ran the full suite and went red (pull request 33). A narrowed run must still run every test file it changed, and `.github/scripts/ran-every-test.ts` checks that.

## Git hooks

`bun install` installs each clone's git hooks with [hk](https://hk.jdx.dev) (`scripts/hooks.ts`; skipped in CI and in copies without git). hk is one binary from its GitHub release, pinned by version and SHA-256 and kept in `node_modules/.hk`; on a platform without a build (an Intel Mac), install it with `brew install hk`. `hk.pkl` says what runs:

| Hook       | What                                                                                                                 | Time (10 December 2026, cloud container) |
| ---------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| pre-commit | `bun fmt` on the staged files, restaged, then `bun lint` with types on them; unstaged edits are stashed and put back | 0.4 s for one file                       |
| pre-push   | `bun run verify`: lint, format, types, build against the byte budgets, tests                                         | 7.4 s                                    |

`hk check` and `hk fix` run the pre-commit steps by hand (`--all` for every file).
