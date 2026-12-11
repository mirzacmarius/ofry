/**
 * Installs this clone's git hooks (hk.pkl) on every `bun install`: a hook, not a line in
 * AGENTS.md, because agents skip steps. Pre-commit formats and lints the staged files;
 * pre-push runs `bun run verify`, the same checks as CI.
 *
 *   bun scripts/hooks.ts
 *
 * hk is a single binary from its GitHub release, pinned by version and SHA-256, kept in
 * node_modules/.hk. Skipped in CI and outside a git checkout (a copy of the tree without .git).
 */
import { mkdir, realpath, rm } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const HK_VERSION = "2.16.0";
// SHA-256 of each archive, checked against the digests GitHub shows on the release page.
const ARCHIVES: Partial<Record<string, { name: string; sha256: string }>> = {
  "darwin-arm64": {
    name: "hk-aarch64-apple-darwin.tar.gz",
    sha256: "490bf2fe9746f50843066825d7b3e0d0cd66b7d9f84d3bcba74fb3d66e271aaf",
  },
  "linux-x64": {
    name: "hk-x86_64-unknown-linux-gnu.tar.gz",
    sha256: "d6c0cc24138dadf16ac63f815316db3a7d596868f49b6ac11cde2f7c9add1a33",
  },
  "linux-arm64": {
    name: "hk-aarch64-unknown-linux-gnu.tar.gz",
    sha256: "9085cf9a8eaaf9b29044490c61f496042fda8d154520c738e169d98b1f04bdd1",
  },
};

const warn = (message: string) => console.warn(`hooks: ${message}`);

const run = (command: string[]) => Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe", windowsHide: true });

/** The pinned hk, downloaded and checked on first use; undefined when this machine has none. */
const pinnedHk = async () => {
  const directory = join(root, "node_modules", ".hk", HK_VERSION);
  const binary = join(directory, "hk");
  if (await Bun.file(binary).exists()) return binary;

  const platform = `${process.platform}-${process.arch}`;
  const archive = ARCHIVES[platform];
  if (archive === undefined) {
    const onPath = Bun.which("hk");
    if (onPath === null) {
      warn(`hk ${HK_VERSION} has no build here (${platform}): install it (brew install hk) and run bun install again.`);
    }
    return onPath ?? undefined;
  }

  const url = `https://github.com/jdx/hk/releases/download/v${HK_VERSION}/${archive.name}`;
  const response = await fetch(url).catch((error: unknown) => {
    warn(`could not download hk (${String(error)}); the git hooks are not installed. Run bun install again online.`);
  });
  if (!response) return undefined;
  if (!response.ok) throw new Error(`hooks: ${url} answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  if (sha256 !== archive.sha256) throw new Error(`hooks: ${archive.name} has SHA-256 ${sha256}, not ${archive.sha256}`);

  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  const tarball = join(directory, archive.name);
  await Bun.write(tarball, bytes);
  const untar = run(["tar", "-xzf", tarball, "-C", directory, "hk"]);
  if (!untar.success) throw new Error(`hooks: could not unpack ${archive.name}: ${untar.stderr.toString()}`);
  await rm(tarball);
  return binary;
};

// This checkout's own repository: not CI, and not a copy without git inside some other repository.
const topLevel = run(["git", "-C", root, "rev-parse", "--show-toplevel"]);
if (
  !process.env.CI &&
  topLevel.success &&
  (await realpath(topLevel.stdout.toString().trim())) === (await realpath(root))
) {
  const hk = await pinnedHk();
  if (hk !== undefined) {
    const install = Bun.spawnSync([hk, "install"], { cwd: root, stdout: "pipe", stderr: "pipe", windowsHide: true });
    if (!install.success) warn(`hk install failed: ${install.stderr.toString().trim()}`);
  }
}
