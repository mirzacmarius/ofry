/**
 * The last step of each CI job: fails the job when it waited, set up or ran longer than
 * its budget (docs/CI.md), and adds those times to the job's summary.
 *
 *   bun .github/scripts/job-budget.ts "<the job's name>"
 *
 * Reads the job's own timings from the GitHub API: GitHub's clock, to the second.
 */
import { appendFile } from "node:fs/promises";

const BUDGETS = { waiting: 5, setup: 15, job: 35 };

const jobName = process.argv.at(2);
const {
  GITHUB_API_URL,
  GITHUB_REPOSITORY,
  GITHUB_RUN_ID,
  GITHUB_RUN_ATTEMPT,
  GITHUB_TOKEN,
  GITHUB_STEP_SUMMARY,
  SETUP_ENDED_AT,
} = process.env;
if (jobName === undefined || GITHUB_TOKEN === undefined)
  throw new Error("usage: GITHUB_TOKEN=… bun .github/scripts/job-budget.ts <job name>");

type Job = { name: string; created_at: string; started_at: string };

const response = await fetch(
  `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT}/jobs?per_page=100`,
  { headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: "application/vnd.github+json" } },
);
if (!response.ok) throw new Error(`GitHub answered ${response.status} for this run's jobs`);
const { jobs } = (await response.json()) as { jobs: Job[] };
const job = jobs.find((candidate) => candidate.name === jobName);
if (!job)
  throw new Error(`No job named "${jobName}" in this run: ${jobs.map((candidate) => candidate.name).join(", ")}`);

// When setup ended, by the runner's clock: .github/actions/setup's last step notes it. Not
// the API's "Setup" step, whose end GitHub records a moment late: a fast job read it unset.
// started_at is whole seconds, rounded down, so setup and job read up to 1 s long, not short.
const setupEndedAt = Number(SETUP_ENDED_AT);
if (!SETUP_ENDED_AT || !Number.isFinite(setupEndedAt))
  throw new Error(`SETUP_ENDED_AT is not set: the job "${jobName}" must set up with ./.github/actions/setup`);

const seconds = (from: string, to: string | number) =>
  Math.round(((typeof to === "number" ? to : Date.parse(to)) - Date.parse(from)) / 100) / 10;

const measured = {
  waiting: seconds(job.created_at, job.started_at),
  setup: seconds(job.started_at, setupEndedAt * 1000),
  job: seconds(job.started_at, Date.now()),
};

const rows = (Object.keys(BUDGETS) as (keyof typeof BUDGETS)[]).map((bucket) => ({
  bucket,
  seconds: measured[bucket],
  budget: BUDGETS[bucket],
  over: measured[bucket] > BUDGETS[bucket],
}));
if (GITHUB_STEP_SUMMARY) {
  const table = rows.map(
    (row) => `- ${row.bucket}: ${row.seconds} s of ${row.budget} s, ${row.over ? "**over budget**" : "within budget"}`,
  );
  await appendFile(GITHUB_STEP_SUMMARY, `${table.join("\n")}\n`);
}
for (const row of rows) console.log(`${row.bucket}: ${row.seconds} s of ${row.budget} s`);
const over = rows.filter((row) => row.over);
for (const row of over) {
  console.log(
    `::error title=${row.bucket} over budget::${jobName}: ${row.bucket} took ${row.seconds} s; its budget is ${row.budget} s (docs/CI.md).`,
  );
}
if (over.length > 0) process.exitCode = 1;
