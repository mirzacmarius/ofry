/**
 * After `bun test --reporter=junit`, fails unless the reports hold every test file git
 * tracks in the package, and no test was skipped or left as todo. Several reports, one per
 * shard, count together, so this also proves that the shards ran every file between them.
 *
 *   bun .github/scripts/ran-every-test.ts <package directory> <report.xml>...
 */
import { relative } from "node:path";

const [directory, ...reports] = process.argv.slice(2);
if (directory === undefined || reports.length === 0) {
  throw new Error("usage: bun .github/scripts/ran-every-test.ts <package directory> <report.xml>...");
}

const tracked = Bun.spawnSync(["git", "ls-files", "--", "*.test.ts", "*.test.tsx"], {
  cwd: directory,
  windowsHide: true,
})
  .stdout.toString()
  .split("\n")
  .filter(Boolean);

const ran = new Set<string>();
let skipped = 0;
for (const report of reports) {
  const xml = await Bun.file(report).text();
  for (const match of xml.matchAll(/<testsuite name="[^"]*" file="([^"]+)"/g)) {
    if (match[1] !== undefined) ran.add(relative(".", match[1]));
  }
  for (const match of xml.matchAll(/<testsuites [^>]*skipped="(\d+)"/g)) skipped += Number(match[1]);
}

const missing = tracked.filter((file) => !ran.has(file));
console.log(`${ran.size} of ${tracked.length} test files ran; ${skipped} tests skipped or todo.`);
for (const file of missing)
  console.log(`::error file=${directory}/${file}::This test file is tracked but did not run.`);
if (skipped > 0) console.log("::error::Tests were skipped or left as todo: a skipped test hides what it would catch.");
if (missing.length > 0 || skipped > 0 || tracked.length === 0) process.exitCode = 1;
