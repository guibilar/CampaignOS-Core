import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Same backstop as apps/api's and apps/web's, with the simplest possible
// invariant: the shared component library is core, and core never names a
// concrete RPG-system plugin — there is no sanctioned wiring file here at
// all. (Plugin-flavored *fixtures* in stories/tests are fine; an import is
// not, and that's what the regex matches.)
const srcDir = dirname(fileURLToPath(import.meta.url));
const PLUGIN_IMPORT = /from\s+["']@campaignos\/[\w-]+-plugin(\/[\w-]+)?["']/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("packages/ui plugin boundary", () => {
  it("never imports a concrete RPG-system plugin", () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => PLUGIN_IMPORT.test(readFileSync(file, "utf8")))
      .map((file) => relative(srcDir, file).split("\\").join("/"));

    expect(offenders).toEqual([]);
  });
});
