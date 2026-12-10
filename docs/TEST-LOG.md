# Test failures fixed, 10 to 24 December 2026

Fewer tests, on evidence (Marius's CI spec): for two weeks, every test failure that gets fixed gets one row here, in the same pull request as the fix. On 24 December 2026 the rows decide:

- A test file whose every failure was a **change detector** is deleted, and the pattern that made it one is banned in AGENTS.md.
- A test for **authorization, privacy, migrations or concurrency** is never deleted, whatever its rows say.

What the kinds mean:

- **Caught regression**: the test failed because the code broke something that users or the data rely on, and the fix was in the code.
- **Change detector**: the code changed on purpose, nothing a user relies on broke, and the fix was in the test (a snapshot, an exact string, a call order, a private helper's shape).

A failure in CI that the code under test did not cause (a flaky test, a leak between files that random order exposed, the runner) is a bug in the test: fix it, and log it as **flaky**, with what caused it.

| Date | Test (file › name) | Kind | What failed and why | Pull request |
| ---- | ------------------ | ---- | ------------------- | ------------ |
