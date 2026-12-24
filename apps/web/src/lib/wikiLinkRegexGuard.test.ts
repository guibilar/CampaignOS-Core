import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Every wiki-link match in the browser goes through the shared, bounded
// pattern (createWikiLinkPattern, via lib/noteLinks.ts). Hand-written `[[`
// regexes kept coming back unbounded — the last one, in the entity Notes tab's
// preview, froze every reader's browser on one crafted note — so this fails
// the moment a new one appears.
const SRC = join(__dirname, "..");

// A regex literal or RegExp source that starts matching on two escaped
// opening brackets.
const AD_HOC_PATTERN = /\/\\\[\\\[|RegExp\(\s*["'`]\\\\\[\\\\\[/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === "gql" ? [] : sourceFiles(path);
    }
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)
      ? [path]
      : [];
  });
}

describe("wiki-link regexes", () => {
  it("are never hand-written in apps/web", () => {
    const offenders = sourceFiles(SRC)
      .filter((path) => AD_HOC_PATTERN.test(readFileSync(path, "utf8")))
      .map((path) => relative(SRC, path));
    expect(offenders).toEqual([]);
  });
});
