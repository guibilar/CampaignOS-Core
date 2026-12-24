import { describe, expect, it } from "vitest";

import {
  buildInverseLookup,
  describeRelationship,
  normalizeType,
} from "./relationshipDirection";

describe("normalizeType", () => {
  it("ignores case and separators", () => {
    expect(normalizeType("MemberOf")).toBe("memberof");
    expect(normalizeType("member_of")).toBe("memberof");
    expect(normalizeType("MEMBER OF")).toBe("memberof");
    expect(normalizeType("member-of")).toBe("memberof");
  });

  it("keeps accented and non-Latin letters, so distinct words stay distinct", () => {
    expect(normalizeType("Irmã")).not.toBe(normalizeType("Irmão"));
    expect(normalizeType("Avô")).not.toBe(normalizeType("Avó"));
    expect(normalizeType("Брат")).toBe("брат");
    expect(normalizeType("Irmã de")).toBe("irmãde");
  });
});

describe("describeRelationship", () => {
  it("keeps the authored type on the source's own page", () => {
    expect(describeRelationship("Parent", "outgoing")).toEqual({
      label: "Parent",
      inverted: false,
    });
  });

  it("flips a known type on the target's page", () => {
    expect(describeRelationship("Parent", "incoming")).toEqual({
      label: "Child",
      inverted: true,
    });
  });

  it("flips back the other way too", () => {
    expect(describeRelationship("Child", "incoming")).toEqual({
      label: "Parent",
      inverted: true,
    });
  });

  it("matches a known type however it is spelled", () => {
    expect(describeRelationship("member_of", "incoming").label).toBe(
      "HasMember",
    );
    expect(describeRelationship("MEMBER OF", "incoming").label).toBe(
      "HasMember",
    );
  });

  it("reads a symmetric type identically from both ends", () => {
    expect(describeRelationship("Ally", "outgoing")).toEqual({
      label: "Ally",
      inverted: false,
    });
    // inverted: true even though the wording didn't change — the row has no
    // ambiguity left to flag, so it skips the "inbound" marker.
    expect(describeRelationship("Ally", "incoming")).toEqual({
      label: "Ally",
      inverted: true,
    });
  });

  it("never invents wording for a type it does not know", () => {
    expect(describeRelationship("Blackmails", "incoming")).toEqual({
      label: "Blackmails",
      inverted: false,
    });
  });

  it("leaves an unknown outgoing type untouched", () => {
    expect(describeRelationship("Blackmails", "outgoing")).toEqual({
      label: "Blackmails",
      inverted: false,
    });
  });
});

describe("buildInverseLookup", () => {
  it("keeps core's pairs when no plugin declares any", () => {
    const lookup = buildInverseLookup();
    expect(describeRelationship("Owns", "incoming", lookup).label).toBe(
      "OwnedBy",
    );
  });

  it("teaches it a type core has never heard of", () => {
    const lookup = buildInverseLookup([
      { type: "Mentor", label: "Mentor", inverseOf: "Pupil" },
      { type: "Pupil", label: "Pupil", inverseOf: "Mentor" },
    ]);

    expect(describeRelationship("Mentor", "incoming", lookup)).toEqual({
      label: "Pupil",
      inverted: true,
    });
    expect(describeRelationship("Pupil", "incoming", lookup)).toEqual({
      label: "Mentor",
      inverted: true,
    });
  });

  it("lets a plugin override a pair core already ships", () => {
    const lookup = buildInverseLookup([
      { type: "Parent", label: "Parent", inverseOf: "Spawn" },
    ]);

    expect(describeRelationship("Parent", "incoming", lookup).label).toBe(
      "Spawn",
    );
    // Only the direction the plugin declared is overridden — it said nothing
    // about Child, so core's answer for that one stands.
    expect(describeRelationship("Child", "incoming", lookup).label).toBe(
      "Parent",
    );
  });

  it("ignores a plugin type that declares no inverse", () => {
    const lookup = buildInverseLookup([{ type: "Bandit", label: "Bandit" }]);

    expect(describeRelationship("Bandit", "incoming", lookup)).toEqual({
      label: "Bandit",
      inverted: false,
    });
  });

  it("does not mutate the shared core table", () => {
    buildInverseLookup([
      { type: "Blackmails", label: "Blackmails", inverseOf: "BlackmailedBy" },
    ]);

    expect(describeRelationship("Blackmails", "incoming")).toEqual({
      label: "Blackmails",
      inverted: false,
    });
  });
});
