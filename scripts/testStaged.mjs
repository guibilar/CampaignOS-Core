#!/usr/bin/env node
// The commit-time slice of the test suite.
//
// `pnpm test:unit` runs ~3,900 tests across 8 packages and takes minutes,
// almost all of it jsdom rendering in `apps/web`
// that has nothing to do with the files being committed. This runs, per
// package with staged changes, only the test files whose import graph reaches
// one of those staged files (`vitest related`). The full suite still runs on
// pre-push (`.husky/pre-push`) and in CI, so nothing is dropped — only moved
// off the per-commit path.
//
// Used by .husky/pre-commit. To see what a commit would run without running
// it:  node scripts/testStaged.mjs --dry-run
//
// Deliberate gaps, covered by pre-push and CI rather than here:
//   - dependents of a changed package (editing `packages/domain` does not run
//     `apps/api`'s tests — workspace deps resolve through built `dist`, so
//     vitest's module graph doesn't cross the package boundary anyway),
//   - deleted files, which can only break their importers.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const dryRun = process.argv.includes("--dry-run");

// Staged paths that belong to no workspace package. These affect only docs and
// tooling that no test reads, so they run nothing; every other root-level path
// (turbo.json, tsconfig.base.json, the lockfile, a new root script, …) can
// change how tests behave and falls through to the full suite. An unrecognised
// path erring toward "run everything" is the safe direction.
const TEST_IRRELEVANT_ROOT_PATHS = [
  /^docs\//,
  /^postman\//,
  /^\.github\//,
  /^\.claude\//,
  /\.md$/,
  /^\.gitignore$/,
  /^\.dockerignore$/,
  /^\.env\.example$/,
  /^docker-compose\.yml$/,
];

function workspacePackages() {
  const packages = [];
  for (const group of ["apps", "packages"]) {
    const groupDir = path.join(repoRoot, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir)) {
      const manifestPath = path.join(groupDir, entry, "package.json");
      if (!existsSync(manifestPath)) continue;
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      packages.push({
        name: manifest.name,
        dir: `${group}/${entry}/`,
        testUnitScript: manifest.scripts?.["test:unit"],
      });
    }
  }
  return packages;
}

function stagedFiles() {
  return execFileSync(
    "git",
    ["diff", "--cached", "--name-only", "--diff-filter=ACMR"],
    { cwd: repoRoot, encoding: "utf8" },
  )
    .split("\n")
    .filter(Boolean);
}

/**
 * `pnpm` as this platform can actually spawn it.
 *
 * On Windows pnpm is a `.cmd` shim, and `spawnSync` without a shell does not
 * apply PATHEXT — so a bare "pnpm" fails with ENOENT and takes the whole
 * pre-commit hook down with it. Naming the shim is preferred over
 * `shell: true`, which would hand every argument to cmd.exe for re-parsing;
 * the arguments here include staged file paths, and those can contain spaces.
 */
const PNPM = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function run(command, args) {
  if (dryRun) {
    console.log(`  would run: ${command} ${args.join(" ")}`);
    return 0;
  }
  const result = spawnSync(command, args, { cwd: repoRoot, stdio: "inherit" });
  return result.status ?? 1;
}

function runFullSuite(reason) {
  console.log(`test:unit — ${reason}, running the full suite`);
  process.exit(run(PNPM, ["turbo", "run", "test:unit"]));
}

// `vitest related` has to be handed the same config the package's `test:unit`
// script uses — `apps/api` and `packages/database` point theirs at
// `vitest.unit.config.ts`, which is what keeps the Prisma integration tests
// (and their live Postgres requirement) out of a commit. Read it off the
// script rather than hardcoding, so a package that changes its config here
// doesn't silently start running integration tests on every commit.
function relatedArgsFor(pkg) {
  if (!pkg.testUnitScript) return null;
  const tokens = pkg.testUnitScript.trim().split(/\s+/);
  if (tokens[0] !== "vitest" || tokens[1] !== "run") return null;

  // Only a bare `vitest run` or `vitest run --config <path>` is understood.
  // Any other shape means we can't reproduce the script's test selection, so
  // the package falls back to its full suite instead of guessing.
  const rest = tokens.slice(2);
  const config =
    rest.length === 0
      ? []
      : rest.length === 2 && rest[0] === "--config"
        ? rest
        : null;
  if (config === null) return null;

  return ["vitest", "related", "--run", "--passWithNoTests", ...config];
}

const packages = workspacePackages();
const staged = stagedFiles();

if (staged.length === 0) {
  console.log("test:unit — nothing staged, skipping");
  process.exit(0);
}

/** @type {Map<string, {pkg: typeof packages[number], files: string[]}>} */
const byPackage = new Map();
for (const file of staged) {
  const owner = packages.find((pkg) => file.startsWith(pkg.dir));
  if (!owner) {
    if (!TEST_IRRELEVANT_ROOT_PATHS.some((pattern) => pattern.test(file))) {
      runFullSuite(`root config staged (${file})`);
    }
    continue;
  }
  if (!byPackage.has(owner.name)) {
    byPackage.set(owner.name, { pkg: owner, files: [] });
  }
  byPackage.get(owner.name).files.push(file.slice(owner.dir.length));
}

if (byPackage.size === 0) {
  console.log(
    `test:unit — no package sources staged (${staged.length} file(s)), skipping`,
  );
  process.exit(0);
}

// A package whose `test:unit` isn't a plain `vitest run` can't be narrowed
// safely, so it falls back to its whole suite through turbo (cached).
const narrowable = [];
const fullSuitePackages = [];
for (const { pkg, files } of byPackage.values()) {
  const args = relatedArgsFor(pkg);
  if (args) narrowable.push({ pkg, files, args });
  else if (pkg.testUnitScript) fullSuitePackages.push(pkg);
}

if (narrowable.length === 0 && fullSuitePackages.length === 0) {
  console.log("test:unit — no staged package runs tests, skipping");
  process.exit(0);
}

for (const { pkg, files } of narrowable) {
  console.log(`test:unit — ${pkg.name}: tests related to ${files.join(", ")}`);
}
for (const pkg of fullSuitePackages) {
  console.log(`test:unit — ${pkg.name}: full suite (can't narrow this one)`);
}

// A narrowed run calls vitest directly, outside turbo, so nothing has built
// the workspace deps it resolves through `dist` — turbo's own `test:unit`
// gets that from `dependsOn: ["^build"]`. Warm, this is a cache hit in
// milliseconds. (The `fullSuitePackages` path goes through turbo, which
// already builds their deps for them.)
let status = 0;
if (narrowable.length > 0) {
  const buildFilters = narrowable.map(({ pkg }) => `--filter=${pkg.name}^...`);
  status = run(PNPM, ["turbo", "run", "build", ...buildFilters]);
}

for (const { pkg, files, args } of narrowable) {
  if (status !== 0) break;
  status = run(PNPM, ["--filter", pkg.name, "exec", ...args, ...files]);
}

for (const pkg of fullSuitePackages) {
  if (status !== 0) break;
  status = run(PNPM, ["turbo", "run", "test:unit", `--filter=${pkg.name}`]);
}

process.exit(status);
