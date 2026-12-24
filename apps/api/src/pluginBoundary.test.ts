import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The ESLint rule in eslint.pluginBoundary.js is the primary guard, but a
// lint config can be disabled, narrowed, or lost in a merge. This asserts the
// same invariant from the test suite, which runs on every commit via Husky.
//
// apps/api is the strictest case: the server has no legitimate reason to know
// any game system exists. A plugin declares its server-side state handlers on
// the Plugin object, and registerPluginStateHandlers wires them all without
// naming one.
const packageJson = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"),
    "utf8",
  ),
) as { dependencies?: Record<string, string> };

describe("apps/api plugin boundary", () => {
  it("declares no dependency on a concrete RPG-system plugin", () => {
    const pluginDeps = Object.keys(packageJson.dependencies ?? {}).filter(
      (name) => name.endsWith("-plugin"),
    );

    expect(pluginDeps).toEqual([]);
  });

  it("still depends on the plugin contract and its registry", () => {
    // The flip side: the ban is on concrete systems, not on the extension
    // mechanism. If these ever go too, the boundary has been removed rather
    // than enforced.
    const deps = Object.keys(packageJson.dependencies ?? {});

    expect(deps).toContain("@campaignos/plugin-sdk");
    expect(deps).toContain("@campaignos/plugin-runtime");
  });
});
