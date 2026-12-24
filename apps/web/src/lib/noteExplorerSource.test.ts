import { describe, expect, it } from "vitest";

import {
  buildNoteRoot,
  isNoteNodeId,
  noteBreadcrumb,
  noteItemsFor,
  noteMoveTargets,
  noteNodeId,
} from "./noteExplorerSource";
import type { ExplorerNoteRow } from "./noteExplorerSource";

const NOTES: ExplorerNoteRow[] = [
  { id: "n1", title: "Session Prep", parentNoteId: null },
  { id: "n2", title: "Act II", parentNoteId: "n1" },
  { id: "n3", title: "The reveal", parentNoteId: "n2" },
  { id: "n4", title: "Act I", parentNoteId: "n1" },
  { id: "n5", title: "Lore", parentNoteId: null },
];

describe("buildNoteRoot", () => {
  it("counts the root notes on the Notes root", () => {
    const root = buildNoteRoot(NOTES);

    expect(root.id).toBe("notes");
    expect(root.label).toBe("Notes");
    expect(root.count).toBe(2);
  });

  it("makes a note a folder only when it has children", () => {
    const root = buildNoteRoot(NOTES);

    // Session Prep has children; Lore doesn't, so it's an item only.
    expect(root.children.map((node) => node.label)).toEqual(["Session Prep"]);
  });

  it("nests to arbitrary depth", () => {
    const root = buildNoteRoot(NOTES);

    const prep = root.children[0];
    // Both acts are children, but only Act II is itself a folder.
    expect(prep.count).toBe(2);
    expect(prep.children.map((node) => node.label)).toEqual(["Act II"]);
    // Act II holds "The reveal", which is itself childless.
    expect(prep.children[0].count).toBe(1);
    expect(prep.children[0].children).toEqual([]);
  });

  it("sorts siblings by title", () => {
    const root = buildNoteRoot([
      { id: "a", title: "Zephyr", parentNoteId: null },
      { id: "b", title: "Zephyr child", parentNoteId: "a" },
      { id: "c", title: "Alder", parentNoteId: null },
      { id: "d", title: "Alder child", parentNoteId: "c" },
    ]);

    expect(root.children.map((node) => node.label)).toEqual([
      "Alder",
      "Zephyr",
    ]);
  });

  it("treats a note whose parent the viewer can't read as a root", () => {
    // n1 is filtered out server-side; n2 must not vanish with it.
    const visible = NOTES.filter((note) => note.id !== "n1");
    const root = buildNoteRoot(visible);

    expect(root.count).toBe(3); // Act II, Act I, Lore
    expect(root.children.map((node) => node.label)).toEqual(["Act II"]);
  });

  it("does not hang on a self-parented note", () => {
    const root = buildNoteRoot([
      { id: "loop", title: "Loop", parentNoteId: "loop" },
      { id: "ok", title: "Fine", parentNoteId: null },
    ]);

    expect(root.count).toBe(1);
    expect(root.children).toEqual([]);
  });

  it("does not hang on a two-note cycle", () => {
    const root = buildNoteRoot([
      { id: "a", title: "A", parentNoteId: "b" },
      { id: "b", title: "B", parentNoteId: "a" },
    ]);

    // Neither is reachable from the root, so the branch is simply empty —
    // what matters is that building it terminates.
    expect(root.children).toEqual([]);
  });
});

describe("noteMoveTargets", () => {
  it("leaves out the note itself", () => {
    expect(noteMoveTargets("n1", NOTES).map((note) => note.id)).not.toContain(
      "n1",
    );
  });

  it("leaves out everything filed below it, however deep", () => {
    // n1 holds n2 (holding n3) and n4, so only the unrelated root survives.
    // Moving a note into its own descendant is the cycle the server rejects;
    // offering it and then failing is a worse way to say no.
    expect(noteMoveTargets("n1", NOTES).map((note) => note.id)).toEqual(["n5"]);
  });

  it("keeps a sibling and everything above it", () => {
    expect(
      noteMoveTargets("n4", NOTES)
        .map((note) => note.id)
        .sort(),
    ).toEqual(["n1", "n2", "n3", "n5"]);
  });

  it("excludes a grandchild, not just the direct children", () => {
    expect(
      noteMoveTargets("n2", NOTES)
        .map((note) => note.id)
        .sort(),
    ).toEqual(["n1", "n4", "n5"]);
  });

  it("does not hang on a cycle, the way buildNoteRoot does not", () => {
    const cyclic = [
      { id: "a", title: "A", parentNoteId: "b" },
      { id: "b", title: "B", parentNoteId: "a" },
      { id: "c", title: "C", parentNoteId: null },
    ];

    expect(noteMoveTargets("a", cyclic).map((note) => note.id)).toEqual(["c"]);
  });
});

describe("noteItemsFor", () => {
  it("lists root notes for the Notes root", () => {
    expect(noteItemsFor("notes", NOTES).map((note) => note.title)).toEqual([
      "Lore",
      "Session Prep",
    ]);
  });

  it("lists a note's direct children, sorted", () => {
    expect(
      noteItemsFor(noteNodeId("n1"), NOTES).map((note) => note.title),
    ).toEqual(["Act I", "Act II"]);
  });

  it("returns nothing for a childless note", () => {
    expect(noteItemsFor(noteNodeId("n5"), NOTES)).toEqual([]);
  });

  it("returns nothing for a node id belonging to another source", () => {
    expect(noteItemsFor("entities:CHARACTER", NOTES)).toEqual([]);
  });
});

describe("isNoteNodeId", () => {
  it("matches the root and its descendants only", () => {
    expect(isNoteNodeId("notes")).toBe(true);
    expect(isNoteNodeId("notes:n1")).toBe(true);
    expect(isNoteNodeId("entities")).toBe(false);
    expect(isNoteNodeId("entities:CHARACTER:NPC")).toBe(false);
  });
});

describe("noteBreadcrumb", () => {
  // Segments rather than one joined string, so the shell can make every step
  // but the last a way back to that folder.
  const labels = (crumbs: { label: string }[]) =>
    crumbs.map((crumb) => crumb.label);

  it("walks the whole path back to the root", () => {
    expect(labels(noteBreadcrumb(noteNodeId("n3"), NOTES))).toEqual([
      "Notes",
      "Session Prep",
      "Act II",
      "The reveal",
    ]);
  });

  it("carries the node id each step leads back to", () => {
    expect(noteBreadcrumb(noteNodeId("n3"), NOTES).map((c) => c.id)).toEqual([
      "notes",
      noteNodeId("n1"),
      noteNodeId("n2"),
      noteNodeId("n3"),
    ]);
  });

  it("is just Notes at the root", () => {
    expect(noteBreadcrumb("notes", NOTES)).toEqual([
      { id: "notes", label: "Notes" },
    ]);
  });

  it("stops at a note whose parent is not visible", () => {
    const visible = NOTES.filter((note) => note.id !== "n1");
    expect(labels(noteBreadcrumb(noteNodeId("n2"), visible))).toEqual([
      "Notes",
      "Act II",
    ]);
  });
});
