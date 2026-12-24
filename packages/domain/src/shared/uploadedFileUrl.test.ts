import { describe, expect, it } from "vitest";

import { isUploadOwnedBy } from "./uploadedFileUrl";

/**
 * The shape rules (assertUploadedFileUrl / isServableUploadedFileUrl) are
 * exercised through the aggregates that use them — Entity, Event, User and
 * AudioTrack all have their own coverage. What is only testable here is the ownership half,
 * because no aggregate enforces it: it exists for the fields whose stored path
 * later drives a filesystem delete.
 */
describe("isUploadOwnedBy", () => {
  const owner = "cku1owner";

  it("accepts a path directly under the owner's directory", () => {
    expect(isUploadOwnedBy(`/uploads/${owner}/portrait.png`, owner)).toBe(true);
  });

  it("rejects another record's directory", () => {
    expect(isUploadOwnedBy("/uploads/cku1other/portrait.png", owner)).toBe(
      false,
    );
  });

  // The separator is what makes this an ownership test rather than a prefix
  // test: without it `<owner>-evil` reads as owned.
  it("rejects a directory that merely starts with the owner's id", () => {
    expect(isUploadOwnedBy(`/uploads/${owner}-evil/portrait.png`, owner)).toBe(
      false,
    );
  });

  it("rejects the uploads root itself", () => {
    expect(isUploadOwnedBy(`/uploads/${owner}`, owner)).toBe(false);
  });

  // Inherited from isServableUploadedFileUrl, asserted here so a future
  // refactor cannot drop the shape check and leave only the prefix one —
  // which would re-admit traversal out of the owner's directory.
  it("rejects a traversal out of the owner's directory", () => {
    expect(isUploadOwnedBy(`/uploads/${owner}/../other/x.png`, owner)).toBe(
      false,
    );
  });

  it("rejects an off-origin URL", () => {
    expect(
      isUploadOwnedBy(`https://evil.example/uploads/${owner}/x.png`, owner),
    ).toBe(false);
  });

  it("rejects a non-string value", () => {
    expect(isUploadOwnedBy(null, owner)).toBe(false);
    expect(isUploadOwnedBy(undefined, owner)).toBe(false);
  });
});
