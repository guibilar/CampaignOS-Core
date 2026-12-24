import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards the one failure this repo has no other way to catch.
 *
 * `apps/api/Dockerfile` builds workspace dependencies from a hand-written
 * `--filter` list. Most of them are consumed via a `dist/` that only exists
 * once built, so a dependency missing from that list is `ERR_MODULE_NOT_FOUND`
 * at import time — at *boot*, so the container never listens and the only
 * symptom anyone sees is nginx answering 502.
 *
 * Nothing else would notice. CI runs `turbo run lint build test`, which builds
 * the whole graph and is therefore always fine; the Docker image is never
 * built in CI. Local `pnpm dev` is fine too, because a previous `pnpm build`
 * left the dist behind. The list is only wrong inside a clean image, which is
 * to say: only in production.
 *
 * That is what happened when @campaignos/mcp-server went from typecheck-only
 * to emitting dist so apps/api could import it. This test is the thing that
 * would have failed instead.
 */
const REPO_ROOT = join(import.meta.dirname, "..", "..", "..");

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(REPO_ROOT, path), "utf8"));
}

/** Workspace deps of a package, by name. */
function workspaceDeps(pkgJson: Record<string, unknown>): string[] {
  const deps = (pkgJson.dependencies ?? {}) as Record<string, string>;

  return Object.keys(deps).filter((name) => name.startsWith("@campaignos/"));
}

/** `@campaignos/foo` → `packages/foo/package.json`, or null for an app. */
function manifestPathFor(name: string): string | null {
  const dir = name.replace("@campaignos/", "");

  try {
    readFileSync(join(REPO_ROOT, "packages", dir, "package.json"));

    return `packages/${dir}/package.json`;
  } catch {
    return null;
  }
}

/**
 * Whether Node will resolve this package to something that has to be compiled
 * first, rather than to TypeScript source that tsx reads directly.
 */
function isBuiltFromDist(name: string): boolean {
  const path = manifestPathFor(name);

  if (!path) {
    return false;
  }

  const pkg = readJson(path);
  const entry =
    (pkg.main as string | undefined) ??
    (
      (pkg.exports as Record<string, Record<string, string>> | undefined)?.[
        "."
      ] ?? {}
    ).import ??
    "";

  return entry.includes("dist");
}

/** Everything `turbo run build --filter=<roots>` builds, via dependsOn ^build. */
function transitivelyBuilt(roots: string[]): Set<string> {
  const built = new Set<string>();
  const queue = [...roots];

  while (queue.length > 0) {
    const name = queue.shift() as string;

    if (built.has(name)) {
      continue;
    }

    built.add(name);

    const path = manifestPathFor(name);

    if (path) {
      queue.push(...workspaceDeps(readJson(path)));
    }
  }

  return built;
}

describe("apps/api Dockerfile build targets", () => {
  const dockerfile = readFileSync(
    join(REPO_ROOT, "apps", "api", "Dockerfile"),
    "utf8",
  );
  const filtered = [...dockerfile.matchAll(/--filter=(@campaignos\/[\w-]+)/g)]
    .map((m) => m[1])
    // `pnpm --filter @campaignos/database run generate` is a different step;
    // only the turbo build's filters count as build roots.
    .filter((name) => name !== "@campaignos/database");

  it("names at least one build root, so a broken regex fails loudly", () => {
    // Without this, a change to the Dockerfile's syntax would empty the list
    // and every assertion below would pass vacuously.
    expect(filtered.length).toBeGreaterThan(0);
  });

  it("builds every dist-backed dependency apps/api imports", () => {
    const apiDeps = workspaceDeps(readJson("apps/api/package.json"));
    const built = transitivelyBuilt(filtered);

    const missing = apiDeps
      .filter(isBuiltFromDist)
      .filter((name) => !built.has(name));

    expect(
      missing,
      `These are resolved from dist/ but the Dockerfile never builds them, ` +
        `so the API image will die at boot with ERR_MODULE_NOT_FOUND and ` +
        `nginx will answer 502. Add each to the turbo build --filter list in ` +
        `apps/api/Dockerfile.`,
    ).toEqual([]);
  });

  it("still needs the packages it names, so the list does not rot", () => {
    // The inverse: a filter kept after nothing depends on it any more is dead
    // weight that slows every image build. Transitive roots are fine — this
    // only flags a *named* filter that is neither a dependency nor needed by
    // one.
    const reachable = transitivelyBuilt(
      workspaceDeps(readJson("apps/api/package.json")),
    );

    expect(filtered.filter((name) => !reachable.has(name))).toEqual([]);
  });
});
