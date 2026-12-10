/**
 * After `bun test --reporter=junit`, fails unless the reports hold every test file git
 * tracks in the package, and no test was skipped or left as todo. Several reports, one per
 * shard, count together, so this also proves that the shards ran every file between them.
 * Fails too when git tracks a test file outside the package, which CI would never run.
 *
 * With CHANGED_SINCE=<commit> (a pull request narrowed by .github/scripts/select-tests.ts),
 * the files that must have run are the test files changed since that commit; the merge
 * queue's full run checks the rest.
 *
 *   bun .github/scripts/ran-every-test.ts <package directory> <report.xml>...
 */
import { relative } from "node:path";

const [directory, ...reports] = process.argv.slice(2);
if (directory === undefined || reports.length === 0) {
  throw new Error("usage: bun .github/scripts/ran-every-test.ts <package directory> <report.xml>...");
}

const git = (args: string[], cwd = ".") =>
  Bun.spawnSync(["git", ...args], { cwd, windowsHide: true })
    .stdout.toString()
    .split("\n")
    .filter(Boolean);
const TEST_FILES = ["*.test.ts", "*.test.tsx"];

const tracked = git(["ls-files", "--", ...TEST_FILES], directory);
const elsewhere = git(["ls-files", "--", ...TEST_FILES, `:!${directory}`]);
const { CHANGED_SINCE } = process.env;
const expected = CHANGED_SINCE
  ? git(
      [
        "diff",
        "--name-only",
        "--relative",
        "--no-renames",
        "--diff-filter=d",
        CHANGED_SINCE,
        "HEAD",
        "--",
        ...TEST_FILES,
      ],
      directory,
    )
  : tracked;

const ran = new Set<string>();
let skipped = 0;
for (const report of reports) {
  // `bun test --changed` writes no report when the changes reach no test file.
  if (CHANGED_SINCE && !(await Bun.file(report).exists())) continue;
  const xml = await Bun.file(report).text();
  for (const match of xml.matchAll(/<testsuite name="[^"]*" file="([^"]+)"/g)) {
    if (match[1] !== undefined) ran.add(relative(".", match[1]));
  }
  for (const match of xml.matchAll(/<testsuites [^>]*skipped="(\d+)"/g)) skipped += Number(match[1]);
}

const missing = expected.filter((file) => !ran.has(file));
console.log(
  CHANGED_SINCE
    ? `${ran.size} of ${tracked.length} test files ran, ${expected.length} of them changed; ${skipped} tests skipped or todo.`
    : `${ran.size} of ${tracked.length} test files ran; ${skipped} tests skipped or todo.`,
);
for (const file of missing)
  console.log(`::error file=${directory}/${file}::This test file is tracked but did not run.`);
for (const file of elsewhere)
  console.log(
    `::error file=${file}::CI runs only ${directory}'s tests: move this file there, or add its package to CI.`,
  );
if (skipped > 0) console.log("::error::Tests were skipped or left as todo: a skipped test hides what it would catch.");
if (missing.length > 0 || elsewhere.length > 0 || skipped > 0 || tracked.length === 0) process.exitCode = 1;
