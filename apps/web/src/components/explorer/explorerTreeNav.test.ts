import { describe, expect, it } from "vitest";

import { treeKeyAction, visibleRows } from "./explorerTreeNav";
import type { ExplorerNode } from "./explorerTypes";

function node(
  id: string,
  children: ExplorerNode[] = [],
  label = id,
): ExplorerNode {
  return { id, label, count: children.length, children };
}

// entities > characters > npc, plus a leaf beside it — the two shapes the
// window actually produces, one nesting and one not.
const ROOTS: ExplorerNode[] = [
  node("entities", [node("characters", [node("npc")]), node("items")]),
  node("notes", [node("notes:a", [node("notes:b")])]),
];

describe("visibleRows", () => {
  it("flattens in render order, depth first", () => {
    expect(visibleRows(ROOTS, new Set()).map((row) => row.node.id)).toEqual([
      "entities",
      "characters",
      "npc",
      "items",
      "notes",
      "notes:a",
      "notes:b",
    ]);
  });

  it("keeps a collapsed branch's own row and drops its descendants", () => {
    // The list the roving tab index moves through has to agree with what is
    // rendered — a folded branch is one row, not none and not four.
    expect(
      visibleRows(ROOTS, new Set(["characters"])).map((row) => row.node.id),
    ).toEqual([
      "entities",
      "characters",
      "items",
      "notes",
      "notes:a",
      "notes:b",
    ]);
  });

  it("drops a whole subtree when the branch above it is folded", () => {
    expect(
      visibleRows(ROOTS, new Set(["entities"])).map((row) => row.node.id),
    ).toEqual(["entities", "notes", "notes:a", "notes:b"]);
  });

  it("reports depth and parent, which the indent and ArrowLeft need", () => {
    const rows = visibleRows(ROOTS, new Set());
    const npc = rows.find((row) => row.node.id === "npc");
    expect(npc).toMatchObject({
      depth: 2,
      parentId: "characters",
      hasChildren: false,
      expanded: false,
    });
    expect(rows[0]).toMatchObject({ depth: 0, parentId: null, expanded: true });
  });

  it("does not call a collapsed branch expanded", () => {
    const rows = visibleRows(ROOTS, new Set(["entities"]));
    expect(rows[0]).toMatchObject({ hasChildren: true, expanded: false });
  });
});

describe("treeKeyAction", () => {
  const rows = visibleRows(ROOTS, new Set());
  const collapsedRows = visibleRows(ROOTS, new Set(["entities"]));
  const row = (id: string, from = rows) =>
    from.find((candidate) => candidate.node.id === id);

  it("unfolds a folded branch on ArrowRight", () => {
    expect(treeKeyAction("ArrowRight", row("entities", collapsedRows))).toEqual(
      {
        type: "expand",
      },
    );
  });

  it("steps into the first child once the branch is already open", () => {
    expect(treeKeyAction("ArrowRight", row("entities"))).toEqual({
      type: "focus",
      nodeId: "characters",
    });
  });

  it("does nothing on ArrowRight at a leaf", () => {
    expect(treeKeyAction("ArrowRight", row("npc"))).toEqual({ type: "none" });
  });

  it("folds an open branch on ArrowLeft", () => {
    expect(treeKeyAction("ArrowLeft", row("entities"))).toEqual({
      type: "collapse",
    });
  });

  it("climbs to the parent from a leaf", () => {
    expect(treeKeyAction("ArrowLeft", row("npc"))).toEqual({
      type: "focus",
      nodeId: "characters",
    });
  });

  it("climbs from an already-folded branch rather than folding it twice", () => {
    expect(
      treeKeyAction("ArrowLeft", row("characters", collapsedRows)),
    ).toEqual({ type: "none" });
  });

  it("stays put at a root rather than wrapping somewhere surprising", () => {
    expect(treeKeyAction("ArrowLeft", row("entities", collapsedRows))).toEqual({
      type: "none",
    });
  });

  it("leaves the vertical keys to the roving tab index", () => {
    // One implementation of up/down/Home/End for every composite widget in
    // the app; a second one here is where the two would drift.
    for (const key of ["ArrowUp", "ArrowDown", "Home", "End"]) {
      expect(treeKeyAction(key, row("entities"))).toEqual({ type: "none" });
    }
  });

  it("survives a key press with nothing focused", () => {
    expect(treeKeyAction("ArrowRight", undefined)).toEqual({ type: "none" });
  });
});
