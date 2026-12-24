import { describe, expect, it } from "vitest";
import { isSealedCursor, sealCursor, unsealCursor } from "./sealedCursor";

const scope = {
  feed: "diceRolls" as const,
  campaignId: "campaign-1",
  viewerId: "user-1",
};
const plain = "2026-01-01T00:00:02.000Z|roll-9";

describe("sealedCursor", () => {
  it("round-trips without exposing the position", () => {
    const sealed = sealCursor(plain, scope);
    expect(isSealedCursor(sealed)).toBe(true);
    expect(sealed).not.toContain("2026");
    expect(sealed).not.toContain("roll-9");
    expect(unsealCursor(sealed, scope)).toBe(plain);
  });

  it("passes a plain cursor through for the feed's own decoder", () => {
    expect(isSealedCursor(plain)).toBe(false);
    expect(unsealCursor(plain, scope)).toBe(plain);
  });

  it("refuses a tampered, truncated or oversized sealed cursor", () => {
    const sealed = sealCursor(plain, scope);
    const flipped =
      sealed.slice(0, 10) + (sealed[10] === "A" ? "B" : "A") + sealed.slice(11);
    expect(unsealCursor(flipped, scope)).toBeNull();
    expect(unsealCursor("s.abc", scope)).toBeNull();
    expect(unsealCursor(`s.${"A".repeat(300)}`, scope)).toBeNull();
  });

  it("refuses a cursor sealed for another scope", () => {
    const sealed = sealCursor(plain, scope);
    expect(unsealCursor(sealed, { ...scope, viewerId: "user-2" })).toBeNull();
    expect(unsealCursor(sealed, { ...scope, feed: "chat" })).toBeNull();
    expect(
      unsealCursor(sealed, { ...scope, campaignId: "campaign-2" }),
    ).toBeNull();
  });
});
