import { describe, expect, it } from "vitest";
import { defaultNoteVisibility } from "./noteVisibility";

describe("defaultNoteVisibility", () => {
  it("starts a writer's note SHARED when nothing about it is hidden", () => {
    expect(defaultNoteVisibility({ isWriter: true })).toBe("SHARED");
    expect(
      defaultNoteVisibility({ isWriter: true, entityVisibility: "PUBLIC" }),
    ).toBe("SHARED");
    expect(
      defaultNoteVisibility({ isWriter: true, parentVisibility: "SHARED" }),
    ).toBe("SHARED");
  });

  it("starts PRIVATE when seeded from a hidden entity", () => {
    expect(
      defaultNoteVisibility({
        isWriter: true,
        entityVisibility: "STORYTELLER",
      }),
    ).toBe("PRIVATE");
    expect(
      defaultNoteVisibility({ isWriter: true, entityVisibility: "PRIVATE" }),
    ).toBe("PRIVATE");
  });

  it("follows a non-SHARED parent", () => {
    expect(
      defaultNoteVisibility({ isWriter: true, parentVisibility: "PRIVATE" }),
    ).toBe("PRIVATE");
    expect(
      defaultNoteVisibility({ isWriter: true, parentVisibility: "TARGETED" }),
    ).toBe("PRIVATE");
  });

  it("always starts a player's note PRIVATE", () => {
    expect(defaultNoteVisibility({ isWriter: false })).toBe("PRIVATE");
    expect(
      defaultNoteVisibility({ isWriter: false, parentVisibility: "SHARED" }),
    ).toBe("PRIVATE");
  });
});
