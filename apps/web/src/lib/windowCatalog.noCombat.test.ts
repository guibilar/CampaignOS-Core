import { describe, expect, it, vi } from "vitest";

// The other half of the Combat entry's gate: with no combat-capable system
// installed, the window must not be offered at all. It can't be covered in
// windowCatalog.test.ts, because the gate is evaluated once at module scope —
// so this file mocks the resolver before importing the catalog.
vi.mock("@campaignos/plugin-runtime", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@campaignos/plugin-runtime")>();
  return {
    ...actual,
    findCombatPlugin: () => null,
    hasAnyCombatPlugin: () => false,
  };
});

describe("visibleWindowCatalog with no combat-capable plugin", () => {
  it("does not offer the Combat window", async () => {
    const { visibleWindowCatalog } = await import("./windowCatalog");

    const ids = visibleWindowCatalog("OWNER").map((entry) => entry.id);

    expect(ids).not.toContain("combat");
  });

  it("leaves every other window alone", async () => {
    const { visibleWindowCatalog } = await import("./windowCatalog");

    const ids = visibleWindowCatalog("OWNER").map((entry) => entry.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        "members",
        "sessions",
        "timeline",
        "diceRolls",
        "explorer",
        "relationships",
        "maps",
        "theme",
      ]),
    );
  });

  it("drops Combat from the owner-toggleable list too", async () => {
    // Otherwise Manage Campaign would offer a switch for a window that can
    // never be shown.
    const { CAMPAIGN_FEATURE_TOGGLES } = await import("./windowCatalog");

    expect(CAMPAIGN_FEATURE_TOGGLES.map((entry) => entry.id)).not.toContain(
      "combat",
    );
  });
});
