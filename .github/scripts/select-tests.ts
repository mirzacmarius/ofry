/**
 * Which tests this CI run needs (docs/CI.md, "Test selection"). Prints why, and writes
 * `changed-since=<commit>` to $GITHUB_OUTPUT when the run may narrow to the tests that the
 * changes since that commit can reach (`bun test --changed=<commit>`). Without it, every test runs.
 *
 *   GITHUB_TOKEN=… bun .github/scripts/select-tests.ts
 *
 * Only a pull request into a branch with a merge queue is narrowed: the queue runs the full
 * suite before anything reaches the branch, and selection only makes the pull request's
 * answer come sooner. While main has no merge queue, every pull request runs everything.
 */
import { appendFile } from "node:fs/promises";
import { matchesGlob } from "node:path";

/**
 * Changes that can reach every test, or reach tests in ways `bun test --changed` cannot see
 * by following imports. A change to any of these runs the full suite.
 */
export const RERUN_EVERYTHING = [
  // The tests load every Convex function by listing the convex/ folder (convex-test), so no
  // import leads from a test file to the module under test. The rest of the package is its
  // dependencies, Bun's test settings and tests/reset.ts, which runs before every file.
  "packages/backend/**",
  // Dependencies, the Bun canary, workspace and Bun settings, shared TypeScript settings.
  "package.json",
  "bun.lock",
  "bunfig.toml",
  "tsconfig.json",
  "packages/config/**",
  // How the tests run and how this run checks them.
  ".github/workflows/ci.yml",
  ".github/actions/**",
  ".github/scripts/**",
];

/** The first changed file that reruns everything, or undefined when imports decide. */
export const rerunsEverything = (files: string[]) =>
  files.find(
    (file) =>
      !matchesGlob(file, "**/*.test.{ts,tsx}") && RERUN_EVERYTHING.some((pattern) => matchesGlob(file, pattern)),
  );

const git = (...args: string[]) => {
  const result = Bun.spawnSync(["git", ...args], { windowsHide: true });
  if (!result.success) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
};

const select = async (): Promise<{ changedSince?: string; why: string }> => {
  const {
    GITHUB_EVENT_NAME,
    GITHUB_BASE_REF,
    GITHUB_API_URL,
    GITHUB_REPOSITORY,
    GITHUB_SERVER_URL,
    GITHUB_SHA,
    GITHUB_TOKEN,
  } = process.env;
  if (GITHUB_EVENT_NAME !== "pull_request" || !GITHUB_BASE_REF || !GITHUB_SHA)
    return { why: `a ${GITHUB_EVENT_NAME ?? "local"} run runs the full suite` };

  const response = await fetch(
    `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/rules/branches/${encodeURIComponent(GITHUB_BASE_REF)}`,
    { headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: "application/vnd.github+json" } },
  );
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${GITHUB_BASE_REF}'s rules`);
  const rules = (await response.json()) as { type: string }[];
  rules.push({ type: "merge_queue" }); // DEMO, reverted before merge: pretend main has a merge queue.
  if (!rules.some((rule) => rule.type === "merge_queue")) {
    return {
      why: `${GITHUB_BASE_REF} has no merge queue, so this pull request runs the full suite: nothing else would before it merges`,
    };
  }

  // The commit under test merges the pull request into its base: its first parent is the base.
  git("fetch", "-q", "--depth=2", "--no-tags", `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}`, GITHUB_SHA);
  const parents = git("rev-list", "--parents", "-n", "1", "HEAD").split(" ").slice(1);
  const base = parents[0];
  if (parents.length !== 2 || base === undefined || !/^[\da-f]{40}$/.test(base))
    throw new Error(`HEAD is not a pull request's merge commit (parents: ${parents.join(", ")})`);

  const changed = git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
  const reason = rerunsEverything(changed);
  if (reason !== undefined) return { why: `${reason} can reach every test, so the full suite runs` };
  return {
    changedSince: base,
    why: `${changed.length} changed files, none that reruns everything: only the tests their imports reach run, and the merge queue runs the full suite`,
  };
};

if (import.meta.main) {
  const { changedSince, why } = await select();
  console.log(`Tests: ${why}.`);
  const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  if (GITHUB_STEP_SUMMARY) await appendFile(GITHUB_STEP_SUMMARY, `- tests: ${why}\n`);
  if (GITHUB_OUTPUT && changedSince !== undefined) await appendFile(GITHUB_OUTPUT, `changed-since=${changedSince}\n`);
}
