import { describe, expect, it } from "vitest";
import { PersistedSnapshots } from "./persistedSnapshots";

describe("PersistedSnapshots.changed", () => {
  const loaded = { visibility: "TARGETED", recipients: ["a"], title: "T" };

  it("returns only the columns that differ from what was loaded", () => {
    const snapshots = new PersistedSnapshots<object>();
    const entity = {};
    snapshots.remember(entity, loaded);

    expect(snapshots.changed(entity, { ...loaded, title: "New" })).toEqual({
      title: "New",
    });
  });

  it("writes a whole group when any member of it changed", () => {
    const snapshots = new PersistedSnapshots<object>();
    const entity = {};
    snapshots.remember(entity, loaded);

    // Only the recipient list changed, but it is half of one rule with the
    // visibility; written alone, a concurrent visibility change could pair
    // with it into something the aggregate refuses.
    expect(
      snapshots.changed(entity, { ...loaded, recipients: ["a", "b"] }, [
        ["visibility", "recipients"],
      ]),
    ).toEqual({ visibility: "TARGETED", recipients: ["a", "b"] });
  });

  it("leaves an untouched group out", () => {
    const snapshots = new PersistedSnapshots<object>();
    const entity = {};
    snapshots.remember(entity, loaded);

    expect(
      snapshots.changed(entity, { ...loaded, title: "New" }, [
        ["visibility", "recipients"],
      ]),
    ).toEqual({ title: "New" });
  });

  it("writes everything for an aggregate it never saw loaded", () => {
    const snapshots = new PersistedSnapshots<object>();

    expect(
      snapshots.changed({}, loaded, [["visibility", "recipients"]]),
    ).toEqual(loaded);
  });
});
