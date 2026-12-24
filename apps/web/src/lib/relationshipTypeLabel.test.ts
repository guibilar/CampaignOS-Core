import { describe, expect, it } from "vitest";

import {
  buildRelationshipLabelLookup,
  buildRelationshipTypeLabels,
  humanizeRelationshipType,
  relationshipTypeLabel,
} from "./relationshipTypeLabel";

describe("humanizeRelationshipType", () => {
  it("reads a SCREAMING_SNAKE constant out loud", () => {
    expect(humanizeRelationshipType("COMMANDED_BY")).toBe("Commanded by");
    expect(humanizeRelationshipType("MEMBER_OF")).toBe("Member of");
    expect(humanizeRelationshipType("ALLY_OF")).toBe("Ally of");
  });

  it("splits a camel or Pascal run", () => {
    expect(humanizeRelationshipType("MemberOf")).toBe("Member of");
    expect(humanizeRelationshipType("OwnedBy")).toBe("Owned by");
    expect(humanizeRelationshipType("worksFor")).toBe("Works for");
  });

  it("lowercases a single all-caps word", () => {
    expect(humanizeRelationshipType("COMMANDS")).toBe("Commands");
  });

  it("keeps an acronym inside a mixed-case type", () => {
    expect(humanizeRelationshipType("OwnedByNPC")).toBe("Owned by NPC");
  });

  // Relationship.type is free text a Storyteller types by hand, so anything
  // that isn't visibly written for a machine keeps its own wording.
  it("leaves an authored phrase alone apart from its first letter", () => {
    expect(humanizeRelationshipType("Blackmails")).toBe("Blackmails");
    expect(humanizeRelationshipType("ally")).toBe("Ally");
    expect(humanizeRelationshipType("knows Marcus well")).toBe(
      "Knows Marcus well",
    );
  });

  it("treats a hyphen as part of the word, not a separator", () => {
    expect(humanizeRelationshipType("ex-lover")).toBe("Ex-lover");
  });

  it("survives empty and separator-only input", () => {
    expect(humanizeRelationshipType("   ")).toBe("");
    expect(humanizeRelationshipType("__")).toBe("__");
  });
});

describe("relationshipTypeLabel", () => {
  const lookup = buildRelationshipLabelLookup([
    { type: "COMMANDED_BY", label: "Takes orders from", inverseOf: "COMMANDS" },
    { type: "Bandit", label: "" },
  ]);

  it("prefers the label the plugin declared", () => {
    expect(relationshipTypeLabel("COMMANDED_BY", lookup)).toBe(
      "Takes orders from",
    );
  });

  it("matches a declared type however it is spelled", () => {
    expect(relationshipTypeLabel("commanded by", lookup)).toBe(
      "Takes orders from",
    );
  });

  it("falls back to humanizing when no plugin claims the type", () => {
    expect(relationshipTypeLabel("LOCATED_AT", lookup)).toBe("Located at");
  });

  it("ignores a blank declared label", () => {
    expect(relationshipTypeLabel("Bandit", lookup)).toBe("Bandit");
  });

  it("humanizes on its own with no lookup at all", () => {
    expect(relationshipTypeLabel("HAS_MEMBER")).toBe("Has member");
  });
});

describe("buildRelationshipTypeLabels", () => {
  // Two spellings of one idea are two distinct types, and reading them out
  // loud makes them identical — which in a list of nothing but types leaves
  // two entries with the same name and different meanings.
  it("hands a collision its stored value back", () => {
    const labels = buildRelationshipTypeLabels([
      "MEMBER_OF",
      "MemberOf",
      "LEADS",
    ]);

    expect(labels.get("MEMBER_OF")).toBe("Member of (MEMBER_OF)");
    expect(labels.get("MemberOf")).toBe("Member of (MemberOf)");
    // Untouched: nothing else reads as "Leads".
    expect(labels.get("LEADS")).toBe("Leads");
  });

  it("does not treat a repeat of one type as a collision", () => {
    const labels = buildRelationshipTypeLabels(["MEMBER_OF", "MEMBER_OF"]);

    expect(labels.get("MEMBER_OF")).toBe("Member of");
  });

  it("counts a plugin's declared label as the thing that collides", () => {
    const lookup = buildRelationshipLabelLookup([
      { type: "MEMBER_OF", label: "Member of" },
    ]);
    const labels = buildRelationshipTypeLabels(
      ["MEMBER_OF", "MemberOf"],
      lookup,
    );

    expect(labels.get("MEMBER_OF")).toBe("Member of (MEMBER_OF)");
    expect(labels.get("MemberOf")).toBe("Member of (MemberOf)");
  });
});
