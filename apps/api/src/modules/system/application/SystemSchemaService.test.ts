import { describe, expect, it } from "vitest";
import { createPluginRegistry } from "@campaignos/plugin-runtime";
import type { Plugin } from "@campaignos/plugin-sdk";

import { SystemSchemaService } from "./SystemSchemaService";

/**
 * A stand-in system defined here rather than imported from a real plugin
 * package: apps/api may not name one (see pluginBoundary.test.ts), and this
 * service is supposed to work for any plugin the registry happens to hold.
 */
const testPlugin: Plugin = {
  manifest: {
    id: "test-system",
    name: "Test System",
    version: "1.2.3",
    description: "For tests.",
  },
  relationshipTypes: [
    {
      type: "LEADS",
      label: "Leads",
      description: "Heads the group at the other end.",
      inverseOf: "LED_BY",
    },
    { type: "KNOWS", label: "Knows" },
  ],
  entityExtensions: [
    {
      entityType: "Wayfarer",
      category: "CHARACTER",
      fields: [
        { key: "str", label: "Strength", type: "number", min: 0, max: 100 },
        {
          key: "occupation",
          label: "Occupation",
          type: "string",
          required: true,
          maxLength: 60,
        },
        {
          key: "era",
          label: "Era",
          type: "enum",
          options: ["1920s", "1930s"],
        },
        {
          key: "isMonster",
          label: "Monster",
          type: "boolean",
          createOnly: true,
        },
      ],
    },
  ],
};

function serviceWith(plugins: Plugin[]): SystemSchemaService {
  return new SystemSchemaService(createPluginRegistry(plugins));
}

describe("SystemSchemaService.describe", () => {
  it("returns null for a campaign with no system", () => {
    // A generic campaign has no sheet schema. Ordinary state, not an error.
    expect(serviceWith([testPlugin]).describe(null)).toBeNull();
  });

  it("returns null for a system this deployment does not have registered", () => {
    expect(serviceWith([testPlugin]).describe("not-installed")).toBeNull();
  });

  it("describes the manifest", () => {
    const schema = serviceWith([testPlugin]).describe("test-system");

    expect(schema).toMatchObject({
      systemId: "test-system",
      name: "Test System",
      version: "1.2.3",
      description: "For tests.",
    });
  });

  it("describes each entity type and its fields", () => {
    const schema = serviceWith([testPlugin]).describe("test-system");

    expect(schema?.entityTypes).toHaveLength(1);
    expect(schema?.entityTypes[0]).toMatchObject({
      entityType: "Wayfarer",
      category: "CHARACTER",
    });
    expect(schema?.entityTypes[0].fields.map((field) => field.key)).toEqual([
      "str",
      "occupation",
      "era",
      "isMonster",
    ]);
  });

  it("normalizes absent constraints to explicit nulls", () => {
    // A client filling a sheet should not have to infer "unconstrained" from
    // a missing key — the SDK leaves these optional, the wire format does not.
    const fields = serviceWith([testPlugin]).describe("test-system")
      ?.entityTypes[0].fields;

    expect(fields?.[0]).toEqual({
      key: "str",
      label: "Strength",
      type: "number",
      required: false,
      options: null,
      min: 0,
      max: 100,
      maxLength: null,
      createOnly: false,
    });
  });

  // createOnly fields are answered at creation and locked afterwards; a
  // client that cannot see the flag only learns it from a refused update.
  it("says which fields are create-only", () => {
    const fields = serviceWith([testPlugin]).describe("test-system")
      ?.entityTypes[0].fields;

    expect(fields?.[3]).toMatchObject({ key: "isMonster", createOnly: true });
  });

  it("carries enum options through, which is the whole point for an enum field", () => {
    const fields = serviceWith([testPlugin]).describe("test-system")
      ?.entityTypes[0].fields;

    expect(fields?.[2]).toMatchObject({
      type: "enum",
      options: ["1920s", "1930s"],
    });
  });

  it("describes a plugin that declares nothing beyond its manifest", () => {
    const bare: Plugin = {
      manifest: { id: "bare", name: "Bare", version: "1.0.0" },
    };

    expect(serviceWith([bare]).describe("bare")).toEqual({
      systemId: "bare",
      name: "Bare",
      version: "1.0.0",
      description: null,
      entityTypes: [],
      relationshipTypes: [],
    });
  });

  it("describes the relationship vocabulary, including inverses", () => {
    // Without this a client has no way to learn the system's spelling, so a
    // model writes "leads" where the web app suggests "LEADS" — both valid,
    // since core keeps type a free string, but they then colour separately in
    // the graph and list separately in the faction filter.
    const types = serviceWith([testPlugin]).describe(
      "test-system",
    )?.relationshipTypes;

    expect(types?.[0]).toEqual({
      type: "LEADS",
      label: "Leads",
      description: "Heads the group at the other end.",
      inverseOf: "LED_BY",
    });
  });

  it("normalizes an omitted description and inverse to explicit nulls", () => {
    const types = serviceWith([testPlugin]).describe(
      "test-system",
    )?.relationshipTypes;

    expect(types?.[1]).toEqual({
      type: "KNOWS",
      label: "Knows",
      description: null,
      inverseOf: null,
    });
  });
});
