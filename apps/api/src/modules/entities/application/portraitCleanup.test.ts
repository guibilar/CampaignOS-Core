import { describe, expect, it } from "vitest";
import {
  isOwnedPortraitUrl,
  replacedPortraitToDelete,
} from "./portraitCleanup";

describe("isOwnedPortraitUrl", () => {
  it("accepts a file directly under the entity's own upload directory", () => {
    expect(isOwnedPortraitUrl("/uploads/e1/abc.png", "e1")).toBe(true);
  });

  it.each([
    ["/uploads/other/abc.png"],
    ["/uploads/e1/"],
    ["/uploads/e1/nested/abc.png"],
    ["/uploads/e1/..\\\\x.png"],
    ["/uploads/e1/.."],
    ["/uploads/e10/abc.png"],
    ["https://example.com/uploads/e1/abc.png"],
  ])("refuses %s", (url) => {
    expect(isOwnedPortraitUrl(url, "e1")).toBe(false);
  });
});

describe("replacedPortraitToDelete", () => {
  it("returns the previous portrait when it was replaced", () => {
    expect(
      replacedPortraitToDelete(
        "/uploads/e1/old.png",
        "/uploads/e1/new.png",
        "e1",
      ),
    ).toBe("/uploads/e1/old.png");
  });

  it("returns the previous portrait when it was removed", () => {
    expect(replacedPortraitToDelete("/uploads/e1/old.png", null, "e1")).toBe(
      "/uploads/e1/old.png",
    );
  });

  it("deletes nothing when the image is unchanged or there was none", () => {
    expect(
      replacedPortraitToDelete("/uploads/e1/a.png", "/uploads/e1/a.png", "e1"),
    ).toBeNull();
    expect(
      replacedPortraitToDelete(null, "/uploads/e1/a.png", "e1"),
    ).toBeNull();
  });

  it("never deletes a file another record owns", () => {
    // Entity.image is caller-settable, so it can name someone else's file.
    expect(
      replacedPortraitToDelete("/uploads/note-9/handout.png", null, "e1"),
    ).toBeNull();
  });
});
