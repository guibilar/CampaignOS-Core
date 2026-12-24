import { describe, expect, it } from "vitest";

import {
  canonicalizeRelationshipType,
  suggestRelationshipTypes,
} from "./relationshipTypeSuggestions";

describe("suggestRelationshipTypes", () => {
  it("suggests character-to-character types", () => {
    expect(
      suggestRelationshipTypes({
        sourceCategory: "CHARACTER",
        targetCategory: "CHARACTER",
      }),
    ).toEqual(["Ally", "Enemy", "Parent", "Child"]);
  });

  it("suggests MemberOf for a character-organization pair regardless of order", () => {
    expect(
      suggestRelationshipTypes({
        sourceCategory: "CHARACTER",
        targetCategory: "ORGANIZATION",
      }),
    ).toEqual(["MemberOf"]);
    expect(
      suggestRelationshipTypes({
        sourceCategory: "ORGANIZATION",
        targetCategory: "CHARACTER",
      }),
    ).toEqual(["MemberOf"]);
  });

  it("suggests Owns for a character-item pair", () => {
    expect(
      suggestRelationshipTypes({
        sourceCategory: "CHARACTER",
        targetCategory: "ITEM",
      }),
    ).toEqual(["Owns"]);
  });

  it("returns no suggestions for an unmapped category pair", () => {
    expect(
      suggestRelationshipTypes({
        sourceCategory: "LOCATION",
        targetCategory: "ITEM",
      }),
    ).toEqual([]);
  });

  it("returns no pair suggestions when either category is unknown", () => {
    expect(suggestRelationshipTypes({ targetCategory: "CHARACTER" })).toEqual(
      [],
    );
    expect(suggestRelationshipTypes({ sourceCategory: "CHARACTER" })).toEqual(
      [],
    );
  });

  it("offers the campaign's own vocabulary even with no category pair", () => {
    expect(
      suggestRelationshipTypes({ campaignTypes: ["Blackmails", "Resents"] }),
    ).toEqual(["Blackmails", "Resents"]);
  });

  it("ranks category-pair suggestions ahead of campaign and plugin types", () => {
    expect(
      suggestRelationshipTypes({
        sourceCategory: "CHARACTER",
        targetCategory: "ITEM",
        campaignTypes: ["Blackmails"],
        pluginTypes: [{ type: "LOCATED_AT", label: "Located at" }],
      }),
    ).toEqual(["Owns", "Blackmails", "LOCATED_AT"]);
  });

  it("keeps the campaign's spelling when a type differs only in case or separators", () => {
    expect(
      suggestRelationshipTypes({
        sourceCategory: "CHARACTER",
        targetCategory: "ORGANIZATION",
        // "member of" normalizes to the pair table's "MemberOf". Only one of
        // the two survives, in the pair's position but the campaign's
        // spelling — offering "MemberOf" invited a second spelling of a type
        // the table already uses.
        campaignTypes: ["member of", "Blackmails"],
      }),
    ).toEqual(["member of", "Blackmails"]);
  });

  it("dedupes a campaign type against itself across spellings", () => {
    expect(
      suggestRelationshipTypes({
        campaignTypes: ["Ally", "ally", "ALLY", "Enemy"],
      }),
    ).toEqual(["Ally", "Enemy"]);
  });

  it("ignores blank types", () => {
    expect(
      suggestRelationshipTypes({ campaignTypes: ["", "  ", "Ally"] }),
    ).toEqual(["Ally"]);
  });

  it("trims a type before offering it", () => {
    expect(suggestRelationshipTypes({ campaignTypes: ["  Ally  "] })).toEqual([
      "Ally",
    ]);
  });
});

describe("canonicalizeRelationshipType", () => {
  it("folds a differently-cased type onto the known spelling", () => {
    expect(canonicalizeRelationshipType("ally", ["Ally", "Enemy"])).toBe(
      "Ally",
    );
  });

  it("ignores separators when matching", () => {
    expect(canonicalizeRelationshipType("member of", ["MemberOf"])).toBe(
      "MemberOf",
    );
    expect(canonicalizeRelationshipType("MEMBER_OF", ["MemberOf"])).toBe(
      "MemberOf",
    );
  });

  it("leaves a genuinely new type alone", () => {
    expect(canonicalizeRelationshipType("Blackmails", ["Ally"])).toBe(
      "Blackmails",
    );
  });

  it("trims but does not invent a match for a blank type", () => {
    expect(canonicalizeRelationshipType("   ", ["Ally"])).toBe("");
  });

  it("keeps the exact spelling when it is already the known one", () => {
    expect(canonicalizeRelationshipType("Ally", ["Ally"])).toBe("Ally");
  });
});
