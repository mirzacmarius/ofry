// Prints a Markdown table of Lighthouse runs: the median per page and form factor.
// Usage: node lighthouse-summary.mjs <dir of "<form>~<round>~<page>.report.json" files>
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const groups = new Map();
for (const file of readdirSync(dir)
  .filter((f) => f.endsWith(".report.json"))
  .sort()) {
  const [form, , slug] = file.replace(".report.json", "").split("~");
  const report = JSON.parse(readFileSync(join(dir, file), "utf8"));
  if (report.runtimeError) {
    console.log(`- ${form} ${slug}: ${report.runtimeError.code}`);
    continue;
  }
  const score = (id) => report.categories[id]?.score ?? null;
  const value = (id) => report.audits[id]?.numericValue ?? null;
  const key = `${form} ${slug.replaceAll("_", "/")}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({
    performance: score("performance"),
    accessibility: score("accessibility"),
    practices: score("best-practices"),
    seo: score("seo"),
    agentic: score("agentic-browsing"),
    fcp: value("first-contentful-paint"),
    lcp: value("largest-contentful-paint"),
    tbt: value("total-blocking-time"),
    cls: value("cumulative-layout-shift"),
    bytes: value("total-byte-weight"),
    requests: report.audits["network-requests"]?.details?.items?.length ?? null,
  });
}

const median = (runs, k) => {
  const v = runs
    .map((r) => r[k])
    .filter((x) => x !== null)
    .sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
};
const show = (x, f) => (x === null ? "–" : f(x));
const pct = (x) => Math.round(x * 100);

console.log(
  "| Page | Runs | Performance | Accessibility | Best practices | SEO | Agentic | FCP s | LCP s | TBT ms | CLS | kB | Requests |",
);
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const [key, runs] of groups) {
  const perf = runs.map((r) => r.performance).filter((x) => x !== null);
  const range = perf.length > 1 ? ` (${pct(Math.min(...perf))}–${pct(Math.max(...perf))})` : "";
  console.log(
    [
      key,
      runs.length,
      show(median(runs, "performance"), pct) + range,
      show(median(runs, "accessibility"), pct),
      show(median(runs, "practices"), pct),
      show(median(runs, "seo"), pct),
      show(median(runs, "agentic"), pct),
      show(median(runs, "fcp"), (x) => (x / 1000).toFixed(2)),
      show(median(runs, "lcp"), (x) => (x / 1000).toFixed(2)),
      show(median(runs, "tbt"), Math.round),
      show(median(runs, "cls"), (x) => x.toFixed(3)),
      show(median(runs, "bytes"), (x) => Math.round(x / 1000)),
      show(median(runs, "requests"), String),
    ]
      .join(" | ")
      .replace(/^/, "| ") + " |",
  );
}
