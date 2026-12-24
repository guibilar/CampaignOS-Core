import { describe, expect, it } from "vitest";
import { defaultFeatureVisibility, isHiddenFromPlayers } from "./mapVisibility";

describe("defaultFeatureVisibility", () => {
  it("is PUBLIC with no hidden link, whatever map it sits on", () => {
    expect(defaultFeatureVisibility(null)).toBe("PUBLIC");
    expect(defaultFeatureVisibility("PUBLIC")).toBe("PUBLIC");
  });

  it("is STORYTELLER when the linked entity isn't public", () => {
    expect(defaultFeatureVisibility("STORYTELLER")).toBe("STORYTELLER");
    expect(defaultFeatureVisibility("PRIVATE")).toBe("STORYTELLER");
  });
});

describe("isHiddenFromPlayers", () => {
  it("is true only for STORYTELLER", () => {
    expect(isHiddenFromPlayers("STORYTELLER")).toBe(true);
    expect(isHiddenFromPlayers("PUBLIC")).toBe(false);
    expect(isHiddenFromPlayers(undefined)).toBe(false);
  });
});
