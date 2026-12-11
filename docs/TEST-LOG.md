# Test failures fixed, 10 to 24 December 2026

Fewer tests, on evidence (Marius's CI spec): for two weeks, every test failure that gets fixed gets one row here, in the same pull request as the fix. On 24 December 2026 the rows decide:

- A test file whose every failure was a **change detector** is deleted, and the pattern that made it one is banned in AGENTS.md.
- A test for **authorization, privacy, migrations or concurrency** is never deleted, whatever its rows say.

What the kinds mean:

- **Caught regression**: the test failed because the code broke something that users or the data rely on, and the fix was in the code.
- **Change detector**: the code changed on purpose, nothing a user relies on broke, and the fix was in the test (a snapshot, an exact string, a call order, a private helper's shape).

A failure in CI that the code under test did not cause (a flaky test, a leak between files that random order exposed, the runner) is a bug in the test: fix it, and log it as **flaky**, with what caused it.

| Date       | Test (file › name)                                                                                                  | Kind              | What failed and why                                                                                                                                                                                                                                                                                                                               | Pull request |
| ---------- | ------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 2026-12-11 | `search.test.ts` › listings stored before get their search text rewritten, in batches, once                         | Flaky             | New in this pull request; failed once in the pre-push hook, never in CI: 100 of 120 listings were migrated. The test waited five timer turns for the scheduled batches, and the second batch had not always run by then. It now runs the scheduled functions to the end on the test's own clock (`finishAllScheduledFunctions` with fake timers). | 39           |
| 2026-12-11 | `seo.test.ts` › what a seller types cannot leave its tag                                                            | Caught regression | New in this pull request; failed before the first commit. A description holding `</script>` closed the product data's script in the page served to crawlers: the line that writes "<" as its JSON escape replaced "<" with itself. Fixed in `convex/lib/seo.ts`.                                                                                  | 42           |
| 2026-12-12 | `safety.test.ts` › the eleventh listing in an hour is refused, with the wait in Romanian, and allowed the next hour | Flaky             | New in this pull request; failed before the first commit, expecting a wait of 20 minutes and told 21. The test read the clock and then published, so the limit's window began a few milliseconds after the time the test counted from. It now sets the clock before the first listing.                                                            | 43           |
