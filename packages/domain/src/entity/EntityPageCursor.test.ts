import { describe, expect, it } from "vitest";
import { EntityPageCursor } from "./EntityPageCursor";

describe("EntityPageCursor", () => {
  it("round-trips a position", () => {
    const position = {
      createdAt: new Date("2026-03-04T05:06:07.089Z"),
      id: "0b6f7c1e-8a5d-4a8e-9a43-3f3e2c1d0b9a",
    };

    expect(
      EntityPageCursor.tryDecode(EntityPageCursor.encode(position)),
    ).toEqual(position);
  });

  it("reads a bare entity id as not-a-cursor", () => {
    expect(
      EntityPageCursor.tryDecode("0b6f7c1e-8a5d-4a8e-9a43-3f3e2c1d0b9a"),
    ).toBeNull();
  });

  it("refuses a well-shaped but impossible instant", () => {
    expect(() =>
      EntityPageCursor.tryDecode("2026-13-45T99:99:99.000Z|abc"),
    ).toThrow("Invalid pagination cursor");
  });
});
