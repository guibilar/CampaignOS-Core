import { describe, expect, it } from "vitest";
import { changedAssignments, moveEventInOrder } from "./EventOrdering";
import type { EventOrderEntry } from "./EventOrdering";
import { ValidationError } from "../shared";

const timeline: EventOrderEntry[] = [
  { id: "a", sortOrder: 1 },
  { id: "b", sortOrder: 2 },
  { id: "c", sortOrder: 3 },
  { id: "d", sortOrder: 4 },
];

function idsAfterMove(
  entries: EventOrderEntry[],
  eventId: string,
  afterEventId: string | null,
): string[] {
  return moveEventInOrder(entries, eventId, afterEventId).map(
    (assignment) => assignment.id,
  );
}

describe("moveEventInOrder", () => {
  it("breaks a sortOrder tie by creation time, as the timeline draws it", () => {
    // Tied pair drawn as B, A (B was created first); dropping C after A —
    // the last row shown — must land it at the end and keep B, A in place.
    const tied: EventOrderEntry[] = [
      { id: "a", sortOrder: 1, createdAt: new Date("2026-01-02") },
      { id: "b", sortOrder: 1, createdAt: new Date("2026-01-01") },
      { id: "c", sortOrder: 0, createdAt: new Date("2026-01-03") },
    ];

    expect(idsAfterMove(tied, "c", "a")).toEqual(["b", "a", "c"]);
  });

  it("moves an event to the front when the anchor is null", () => {
    expect(idsAfterMove(timeline, "c", null)).toEqual(["c", "a", "b", "d"]);
  });

  it("moves an event downward, landing it after the anchor", () => {
    expect(idsAfterMove(timeline, "a", "c")).toEqual(["b", "c", "a", "d"]);
  });

  it("moves an event upward, landing it after the anchor", () => {
    expect(idsAfterMove(timeline, "d", "a")).toEqual(["a", "d", "b", "c"]);
  });

  it("moves an event to the end", () => {
    expect(idsAfterMove(timeline, "b", "d")).toEqual(["a", "c", "d", "b"]);
  });

  it("is a no-op when the event already follows the anchor", () => {
    expect(idsAfterMove(timeline, "b", "a")).toEqual(["a", "b", "c", "d"]);
  });

  it("always returns a contiguous 1..n assignment", () => {
    const assignments = moveEventInOrder(timeline, "a", "c");

    expect(assignments.map((a) => a.sortOrder)).toEqual([1, 2, 3, 4]);
  });

  it("normalizes a drifted ordering rather than preserving its numbers", () => {
    // Duplicates and gaps are both reachable — there is no unique constraint,
    // and a concurrent create can collide. A move is also the repair.
    const drifted: EventOrderEntry[] = [
      { id: "a", sortOrder: 7 },
      { id: "b", sortOrder: 7 },
      { id: "c", sortOrder: 40 },
    ];

    expect(moveEventInOrder(drifted, "c", null)).toEqual([
      { id: "c", sortOrder: 1 },
      { id: "a", sortOrder: 2 },
      { id: "b", sortOrder: 3 },
    ]);
  });

  it("handles a single-event timeline", () => {
    const single = [{ id: "only", sortOrder: 1 }];

    expect(moveEventInOrder(single, "only", null)).toEqual([
      { id: "only", sortOrder: 1 },
    ]);
  });

  it("rejects an event that is not on this timeline", () => {
    expect(() => moveEventInOrder(timeline, "missing", "a")).toThrow(
      ValidationError,
    );
  });

  it("rejects an anchor that is not on this timeline", () => {
    expect(() => moveEventInOrder(timeline, "a", "missing")).toThrow(
      "Anchor event is not part of this campaign's timeline.",
    );
  });

  it("rejects anchoring an event to itself", () => {
    expect(() => moveEventInOrder(timeline, "a", "a")).toThrow(
      "An event cannot be moved after itself.",
    );
  });
});

describe("changedAssignments", () => {
  it("returns only the rows a move actually renumbered", () => {
    // Moving 'd' after 'b' shifts d and c; a and b keep their numbers and
    // must not be written back.
    const after = moveEventInOrder(timeline, "d", "b");

    expect(changedAssignments(timeline, after)).toEqual([
      { id: "d", sortOrder: 3 },
      { id: "c", sortOrder: 4 },
    ]);
  });

  it("returns nothing when the ordering did not change", () => {
    const after = moveEventInOrder(timeline, "b", "a");

    expect(changedAssignments(timeline, after)).toEqual([]);
  });

  it("returns every row when a drifted ordering is normalized", () => {
    const drifted: EventOrderEntry[] = [
      { id: "a", sortOrder: 10 },
      { id: "b", sortOrder: 20 },
    ];
    const after = moveEventInOrder(drifted, "a", null);

    expect(changedAssignments(drifted, after)).toHaveLength(2);
  });
});
