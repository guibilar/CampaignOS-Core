import { describe, expect, it } from "vitest";

import {
  buildEntityRoot,
  entityBreadcrumb,
  entityItemsFor,
  isEntityNodeId,
} from "./entityExplorerSource";
import type { EntitySummary } from "../components/EntityWindow";

const ENTITIES = [
  { id: "e1", name: "Wren", type: "PC", category: "CHARACTER" },
  { id: "e2", name: "Goblin King", type: "NPC", category: "CHARACTER" },
  { id: "e3", name: "Kestrel Hall", type: "Manor", category: "LOCATION" },
  // A plugin is free to put a colon in its own type string, and the node id
  // has to survive the round trip.
  { id: "e4", name: "Sigil", type: "rune:minor", category: "ITEM" },
] as EntitySummary[];

describe("buildEntityRoot", () => {
  it("puts every category under one Entities root, counting the whole set", () => {
    const root = buildEntityRoot(ENTITIES);

    expect(root.id).toBe("entities");
    expect(root.count).toBe(4);
    expect(root.children.map((node) => node.label)).toEqual([
      "Characters",
      "Locations",
      "Organizations",
      "Items",
      "Other",
    ]);
  });

  it("keeps empty categories, as the tree always has", () => {
    const root = buildEntityRoot(ENTITIES);

    const organizations = root.children.find(
      (node) => node.label === "Organizations",
    );
    expect(organizations?.count).toBe(0);
    expect(organizations?.children).toEqual([]);
  });

  it("derives type subfolders per category", () => {
    const root = buildEntityRoot(ENTITIES);

    const characters = root.children[0];
    expect(characters.count).toBe(2);
    expect(characters.children.map((node) => node.id)).toEqual([
      "entities:CHARACTER:NPC",
      "entities:CHARACTER:PC",
    ]);
  });
});

describe("entityItemsFor", () => {
  it("lists everything at the root", () => {
    expect(entityItemsFor("entities", ENTITIES)).toHaveLength(4);
  });

  it("filters by category", () => {
    expect(
      entityItemsFor("entities:CHARACTER", ENTITIES).map((row) => row.id),
    ).toEqual(["e1", "e2"]);
  });

  it("filters by category and type", () => {
    expect(
      entityItemsFor("entities:CHARACTER:NPC", ENTITIES).map((row) => row.id),
    ).toEqual(["e2"]);
  });

  it("keeps a colon inside a type name intact", () => {
    expect(
      entityItemsFor("entities:ITEM:rune:minor", ENTITIES).map((row) => row.id),
    ).toEqual(["e4"]);
  });

  it("returns nothing for a node id belonging to another source", () => {
    expect(entityItemsFor("notes:n1", ENTITIES)).toEqual([]);
  });
});

describe("isEntityNodeId", () => {
  it("matches the root and its descendants only", () => {
    expect(isEntityNodeId("entities")).toBe(true);
    expect(isEntityNodeId("entities:ITEM")).toBe(true);
    expect(isEntityNodeId("notes")).toBe(false);
  });
});

describe("entityBreadcrumb", () => {
  const labels = (crumbs: { label: string }[]) =>
    crumbs.map((crumb) => crumb.label);

  it("names the category and type", () => {
    expect(labels(entityBreadcrumb("entities:CHARACTER:NPC"))).toEqual([
      "Entities",
      "Characters",
      "NPC",
    ]);
    expect(labels(entityBreadcrumb("entities:CHARACTER"))).toEqual([
      "Entities",
      "Characters",
    ]);
    expect(labels(entityBreadcrumb("entities"))).toEqual(["Entities"]);
  });

  it("carries the node id each step leads back to", () => {
    expect(entityBreadcrumb("entities:CHARACTER:NPC").map((c) => c.id)).toEqual(
      ["entities", "entities:CHARACTER", "entities:CHARACTER:NPC"],
    );
  });

  it("keeps a colon inside a type name in the last step", () => {
    // Only the first two separators are structural — the rest belong to the
    // type, and a path that split them would lead back to a folder that
    // does not exist.
    const crumbs = entityBreadcrumb("entities:OTHER:ritual:blood");
    expect(crumbs[crumbs.length - 1]).toEqual({
      id: "entities:OTHER:ritual:blood",
      label: "ritual:blood",
    });
  });
});
