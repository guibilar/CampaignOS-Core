import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN_PLUGINS } from "@campaignos/plugin-runtime";

// Same backstop as apps/api's, but apps/web cannot simply drop the
// dependency: a plugin's ./ui, ./theme-assets and ./timer-sound-assets
// subpaths are React, CSS and binary assets, so they can't hang off the
// eagerly-imported Plugin object without dragging JSX into the server's
// dependency graph (see knownPluginModules.ts).
//
// So the invariant here is narrower and needs checking rather than being
// structurally impossible: exactly ONE file may name a plugin, and it is the
// one whose whole job is that wiring.
//
// Three checks, because a plugin can end up in core three ways, and the
// ESLint rule (scoped to src/**/*.{ts,tsx} import specifiers) only sees the
// first:
//
//   1. an import of the package, anywhere in the app's source;
//   2. a FILE belonging to a plugin, anywhere in the package — this is how
//      a plugin's timer sounds would end up in public/sounds/timers/;
//   3. a plugin named in BUILD TOOLING — which is how a pack's
//      synthesis recipe would end up in scripts/, and generate audio for a
//      system that core is supposed to know nothing about.
//
// What is deliberately NOT checked: a plugin's name in a comment or a test
// fixture inside src/. Those are documentation and data, they are all over
// this codebase on purpose, and banning them would be a rule about wording
// rather than about coupling. An import is coupling; a file is coupling; a
// build step is coupling.
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED = "src/lib/knownPluginModules.ts";
const IGNORED_DIRS = new Set(["node_modules", "dist", "coverage"]);

// A package name in an import/dependency entry, or a workspace-relative
// reach into one (which resolves to the same code without the name).
const PLUGIN_IMPORT = /@campaignos\/[\w-]+-plugin|packages\/[\w-]+-plugin\//;

// A concrete system's id or pack/theme key, as it appears in a path or a
// build recipe. Core learns these from KNOWN_PLUGINS at runtime and never
// writes one down — including here. A hardcoded name would
// cover one plugin only: a second plugin's timer WAVs could land in
// public/sounds/timers/ and nothing would fail. Reading the registry is also what keeps the guard
// covering a plugin added after this file was last touched.
const PLUGIN_NAMES = [
  ...new Set(
    KNOWN_PLUGINS.flatMap((plugin) => [
      plugin.manifest.id,
      // Asset packs are the ones that produce FILES, which is the whole
      // point of the "carries no file" check below.
      ...(plugin.themes ?? []).map((theme) => theme.key),
      ...(plugin.timerSoundPacks ?? []).map((pack) => pack.key),
    ]),
  ),
];

// An empty alternation is the empty pattern, which matches every string and
// would turn both checks into unconditional failures rather than the silent
// pass the hardcoded version gave. Neither failure mode is acceptable, so the
// list is asserted non-empty before it is compiled.
const PLUGIN_NAME = new RegExp(
  PLUGIN_NAMES.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(
    "|",
  ),
);

// Anything under here decides what gets built or generated, so a plugin name
// in it means core is doing a plugin's work.
const BUILD_TOOLING = /^(scripts\/|vite\.config\.|codegen\.)/;

const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

// Both content checks read code, not prose — see the note above on why a
// plugin's name in a comment is documentation rather than coupling. Good
// enough for the job: a `//` inside a string literal would over-strip, which
// can only ever hide a match on that one line, and every real coupling this
// looks for is an import or a path that appears in code.
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (IGNORED_DIRS.has(entry.name)) {
      return [];
    }
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function packageFiles(): { path: string; full: string }[] {
  return walk(packageRoot).map((full) => ({
    full,
    path: relative(packageRoot, full).split("\\").join("/"),
  }));
}

describe("apps/web plugin boundary", () => {
  it("imports a concrete RPG-system plugin in exactly one file", () => {
    const offenders = packageFiles()
      .filter(({ path }) => path !== ALLOWED && SOURCE_FILE.test(path))
      .filter(({ full }) =>
        PLUGIN_IMPORT.test(stripComments(readFileSync(full, "utf8"))),
      )
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });

  it("still has the wiring file that exemption exists for", () => {
    // Guards the assertion above from passing vacuously if the file is
    // renamed or removed without the constant being updated.
    const contents = stripComments(
      readFileSync(join(packageRoot, ALLOWED), "utf8"),
    );

    expect(PLUGIN_IMPORT.test(contents)).toBe(true);
  });

  // The two checks below are only as wide as PLUGIN_NAMES. An empty registry
  // read (a broken import, a renamed export) would compile to a
  // match-everything pattern; a partial one would go back to being silently
  // blind to whichever plugin it missed — the bug this file just had.
  it("derives a name to look for from every registered plugin", () => {
    expect(PLUGIN_NAMES.length).toBeGreaterThan(0);

    for (const plugin of KNOWN_PLUGINS) {
      expect(PLUGIN_NAME.test(plugin.manifest.id), plugin.manifest.id).toBe(
        true,
      );
      for (const theme of plugin.themes ?? []) {
        expect(PLUGIN_NAME.test(theme.key), theme.key).toBe(true);
      }
      for (const pack of plugin.timerSoundPacks ?? []) {
        expect(PLUGIN_NAME.test(pack.key), pack.key).toBe(true);
      }
    }
  });

  // A plugin ships its own assets from its own package (PluginThemeAssets,
  // PluginTimerSoundAssets). One dropped into apps/web instead is invisible
  // to every import-based guard, and survives the plugin being unregistered.
  it("carries no file belonging to a concrete plugin", () => {
    const offenders = packageFiles()
      .filter(({ path }) => PLUGIN_NAME.test(path))
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });

  it("names no concrete plugin in its build tooling", () => {
    const offenders = packageFiles()
      .filter(({ path }) => BUILD_TOOLING.test(path))
      .filter(({ full }) =>
        PLUGIN_NAME.test(stripComments(readFileSync(full, "utf8"))),
      )
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });
});
