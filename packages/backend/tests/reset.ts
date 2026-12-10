/**
 * Loaded before every test file (bunfig.toml). `bun test --isolate=modules` gives each file
 * its modules afresh but keeps one global object, so what a test changes there is put back
 * here: the clock after every test, mocked functions after every file.
 */
import { afterAll, afterEach, mock, setSystemTime } from "bun:test";

afterEach(() => {
  setSystemTime();
});

afterAll(() => {
  mock.restore();
});
