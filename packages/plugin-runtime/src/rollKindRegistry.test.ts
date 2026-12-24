import { describe, expect, it } from "vitest";
import type { Plugin } from "@campaignos/plugin-sdk";

import { findRollKind, listQualifiedRollKinds } from "./rollKindRegistry";

function makePlugin(id: string, kinds: string[]): Plugin {
  return {
    manifest: {
      id,
      name: id,
      version: "1.0.0",
      description: `${id} test plugin`,
    },
    rollKinds: kinds.map((kind) => ({
      kind,
      parseMetadata: (raw: unknown) => raw as Record<string, unknown>,
      describe: () => ({ summary: kind, tier: null }),
    })),
  };
}

const PLUGINS: Plugin[] = [
  makePlugin("lanternfall", ["skillCheck", "lightLoss"]),
  makePlugin("ranger", ["skillCheck"]),
];

describe("findRollKind", () => {
  it("resolves a qualified kind to its owning plugin", () => {
    const found = findRollKind(PLUGINS, "lanternfall:lightLoss");

    expect(found?.pluginId).toBe("lanternfall");
    expect(found?.definition.kind).toBe("lightLoss");
  });

  // The whole reason kinds are namespaced: two systems can both have a
  // "skillCheck" without either one reading the other's rolls.
  it("keeps two plugins' same-named kinds apart", () => {
    expect(findRollKind(PLUGINS, "ranger:skillCheck")?.pluginId).toBe("ranger");
    expect(findRollKind(PLUGINS, "lanternfall:skillCheck")?.pluginId).toBe(
      "lanternfall",
    );
  });

  it("returns null for a kind whose plugin declares no such roll", () => {
    expect(findRollKind(PLUGINS, "ranger:lightLoss")).toBeNull();
  });

  it("returns null for an unregistered plugin", () => {
    expect(findRollKind(PLUGINS, "pathfinder:skillCheck")).toBeNull();
  });

  // A roll persisted before the qualifying rule, or hand-written data.
  it.each([
    ["unqualified", "skillCheck"],
    ["an empty plugin id", ":skillCheck"],
    ["empty", ""],
  ])("returns null for a kind that is %s", (_case, kind) => {
    expect(findRollKind(PLUGINS, kind)).toBeNull();
  });

  it("tolerates a plugin that declares no roll kinds at all", () => {
    const bare: Plugin = {
      manifest: {
        id: "bare",
        name: "bare",
        version: "1.0.0",
        description: "no rolls",
      },
    };

    expect(findRollKind([bare], "bare:skillCheck")).toBeNull();
  });
});

describe("listQualifiedRollKinds", () => {
  it("qualifies every declared kind with its plugin id", () => {
    expect(listQualifiedRollKinds(PLUGINS)).toEqual([
      "lanternfall:skillCheck",
      "lanternfall:lightLoss",
      "ranger:skillCheck",
    ]);
  });
});
