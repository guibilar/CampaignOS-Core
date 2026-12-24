// Guards `migrate:deploy` against needing a workspace build first.
//
// CI and the README's fresh setup both run `migrate:deploy` before
// `turbo build`, and `@campaignos/*` packages export dist/ only. Any script
// chained into `migrate:deploy` that (transitively) imports a workspace
// package must therefore run under tsconfig.source-deps.json, whose `paths`
// map that package to its source. This walks the chained scripts' relative
// import graph and fails on a workspace import the mapping doesn't cover —
// which is how backfill:tag-names broke a clean checkout.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE_DEPS_TSCONFIG = "tsconfig.source-deps.json";

const scripts = (
  JSON.parse(readFileSync(resolve(packageDir, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  }
).scripts;

function chainedScripts(name: string): string[] {
  return [...scripts[name].matchAll(/pnpm run ([\w:-]+)/g)].map((m) => m[1]);
}

function readSourceDepsPaths(): Record<string, string[]> {
  const raw = readFileSync(resolve(packageDir, SOURCE_DEPS_TSCONFIG), "utf8");
  const json = raw
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  return (
    JSON.parse(json) as { compilerOptions: { paths: Record<string, string[]> } }
  ).compilerOptions.paths;
}

function resolveRelative(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, resolve(base, "index.ts")]) {
    if (candidate.endsWith(".ts") && existsSync(candidate)) return candidate;
  }
  return null;
}

/** Every `@campaignos/*` specifier reachable from `entry` within this package. */
function workspaceImports(entry: string): Set<string> {
  const seen = new Set<string>();
  const found = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file) || file.includes("/generated/")) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(
      /(?:import|export)\s[^"']*?from\s+["']([^"']+)["']/g,
    )) {
      const specifier = match[1];
      if (specifier.startsWith("@campaignos/")) {
        found.add(specifier);
      } else if (specifier.startsWith(".")) {
        const next = resolveRelative(file, specifier);
        if (next) queue.push(next);
      }
    }
  }
  return found;
}

describe("migrate:deploy runs without a prior workspace build", () => {
  const tsxScripts = chainedScripts("migrate:deploy").filter((name) =>
    /^tsx\b/.test(scripts[name]),
  );

  it("chains at least one tsx script (the tag-name backfill)", () => {
    expect(tsxScripts).toContain("backfill:tag-names");
  });

  it.each(tsxScripts)("%s resolves workspace packages from source", (name) => {
    const command = scripts[name];
    const entry = command.match(/(scripts\/\S+\.ts)/)?.[1];
    expect(entry, `no script file in "${command}"`).toBeDefined();

    const imports = workspaceImports(resolve(packageDir, entry!));
    if (imports.size === 0) return;

    expect(command).toContain(`--tsconfig ${SOURCE_DEPS_TSCONFIG}`);
    const paths = readSourceDepsPaths();
    for (const specifier of imports) {
      expect(paths[specifier], `${specifier} unmapped`).toBeDefined();
      for (const target of paths[specifier]) {
        expect(existsSync(resolve(packageDir, target))).toBe(true);
      }
    }
  });
});
