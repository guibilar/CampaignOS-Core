import { describe, expect, it } from "vitest";
import { changedFields } from "./changedFields";

describe("changedFields", () => {
  it("returns only the fields that differ from the baseline", () => {
    expect(
      changedFields(
        { title: "A", description: null, visibility: "STORYTELLER" },
        { title: "B", description: null, visibility: "STORYTELLER" },
      ),
    ).toEqual({ title: "B" });
  });

  it("keeps an explicit clear (a value changed to null)", () => {
    expect(
      changedFields({ description: "old" }, { description: null }),
    ).toEqual({ description: null });
  });

  it("returns everything when there is no baseline", () => {
    expect(changedFields(null, { title: "A", summary: null })).toEqual({
      title: "A",
      summary: null,
    });
  });
});
