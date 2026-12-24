import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// A custom property that was never defined does not fail — it disappears.
// `border-radius: var(--radius-2)` computes to the property's initial value
// (square), `background: var(--bg-2)` to transparent, `color: var(--text-muted)`
// to `inherit`. Nothing logs, nothing throws, the page renders, and the rule
// reads exactly like the working rule next to it. That is the whole reason this
// class of bug ships: the only way to notice is to know what the element was
// supposed to look like.
//
// It has now shipped twice. `--text-muted` was referenced by four soundboard
// rules before it was a token (see the note above its definition in
// packages/ui/src/tokens/tokens.css); the fix that added it only swept the
// files that prompted it, and `--radius-2`/`--bg-2` in
// components/EventWindow.module.css survived another release. This is the
// backstop so there is no third time.
//
// Why a test rather than a lint rule: stylelint 17 has no core rule for this.
// `declaration-property-value-no-unknown` validates values against the CSS
// syntax definitions and skips anything containing `var()` outright, precisely
// because it cannot resolve one; the job needs the union of every stylesheet in
// the repo, which is a cross-file question no per-declaration rule asks. The
// plugin that does do it (stylelint-value-no-unknown-custom-properties) is not
// installed and adding a dependency to catch two typos is the wrong trade.
//
// Why it lives in apps/web rather than in packages/ui, where the tokens are
// defined: neither half of the check is complete on its own. The definitions
// are mostly in packages/ui, the references are spread across the apps and the
// system plugins, and a token defined in one package and used in another is the
// normal case, not the exception. apps/web is the package that composes them
// all, and it already hosts pluginBoundary.test.ts — a guard about the repo's
// shape rather than about this app's own code.
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");

// Every `src` tree in the workspace, found by looking rather than by listing.
//
// A literal list would be shorter and is what this started as, but it cannot be
// written here: naming a plugin's directory in apps/web source is the coupling
// pluginBoundary.test.ts exists to forbid — core learns what plugins exist by
// enumeration and never writes one down — and hardcoding it failed that test.
// Discovering them is the rule this repo already follows, and it costs nothing:
// a package added later is covered without anyone remembering to add it, which
// is the whole failure mode this file is about.
const WORKSPACE_DIRS = ["apps", "packages"];

function cssRoots(): string[] {
  return WORKSPACE_DIRS.flatMap((group) => {
    const groupDir = join(repoRoot, group);

    return readdirSync(groupDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(groupDir, entry.name, "src"))
      .filter((src) => existsSync(src));
  });
}

const IGNORED_DIRS = new Set(["node_modules", "dist", "coverage"]);

// A definition: `--name:` at the start of a declaration. The leading
// delimiter keeps this off `var(--name)` and off a `--name` inside a longer
// value.
const DEFINITION = /(?:^|[;{\s])(--[\w-]+)\s*:/g;

// A reference with NO fallback — `var(--x)`, not `var(--x, 8px)`. A fallback
// is a deliberate answer to "what if this is unset", which several components
// use on purpose (the chrome-identity tokens read as `var(--x, <literal>)`, and
// `--node-color` falls back to `--accent`), so it is not this test's business.
const UNFALLBACKED_REFERENCE = /var\(\s*(--[\w-]+)\s*\)/g;

// A custom property named in a string literal in TS/TSX — an inline style key
// (`{"--node-color": data.color}`) or a `setProperty("--x", …)` call. These are
// real definitions that no stylesheet can see, and both current cases
// (`--node-color` on EntityGraphNode, `--card-bg-image` on EntityCard) are
// correct code. Requiring the quotes rather than matching a bare `--name`
// anywhere keeps prose in a comment from silently excusing a typo.
const JS_ASSIGNED = /["'`](--[\w-]+)["'`]/g;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (IGNORED_DIRS.has(entry.name)) {
      return [];
    }
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function namesIn(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

describe("CSS custom properties", () => {
  it("resolves every var(--x) that has no fallback", () => {
    const files = cssRoots().flatMap((root) => walk(root));

    const defined = new Set<string>();
    const references = new Map<string, Set<string>>();

    for (const full of files) {
      const source = readFileSync(full, "utf8");

      if (full.endsWith(".css")) {
        for (const name of namesIn(source, DEFINITION)) {
          defined.add(name);
        }
        for (const name of namesIn(source, UNFALLBACKED_REFERENCE)) {
          const where = references.get(name) ?? new Set<string>();
          where.add(relative(repoRoot, full).split("\\").join("/"));
          references.set(name, where);
        }
        continue;
      }

      if (/\.tsx?$/.test(full)) {
        for (const name of namesIn(source, JS_ASSIGNED)) {
          defined.add(name);
        }
      }
    }

    // Reported as "name <- the files that reference it" so a failure names the
    // rule to fix, not just the token.
    const unresolved = [...references]
      .filter(([name]) => !defined.has(name))
      .map(([name, where]) => `${name} <- ${[...where].sort().join(", ")}`);

    expect(unresolved).toEqual([]);
  });
});
