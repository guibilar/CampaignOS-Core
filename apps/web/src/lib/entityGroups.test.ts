import { describe, expect, it } from "vitest";

import {
  CATEGORY_ORDER,
  groupByCategoryAndType,
  groupByType,
} from "./entityGroups";
import type { EntitySummary } from "../components/EntityWindow";

function entity(overrides: Partial<EntitySummary>): EntitySummary {
  return {
    id: "e1",
    name: "Unnamed",
    description: null,
    type: "npc",
    category: "CHARACTER",
    isPlayerCharacter: false,
    ownerUserId: null,
    hiddenFromGraph: false,
    image: null,
    color: null,
    visibility: "PUBLIC",
    ...overrides,
  } as EntitySummary;
}

describe("groupByType", () => {
  it("groups and sorts alphabetically by type", () => {
    const entities = [
      entity({ id: "1", type: "npc" }),
      entity({ id: "2", type: "faction" }),
      entity({ id: "3", type: "npc" }),
    ];

    expect(groupByType(entities).map(([type]) => type)).toEqual([
      "faction",
      "npc",
    ]);
  });
});

describe("groupByCategoryAndType", () => {
  it("returns all 5 categories in fixed order, including empty ones", () => {
    const groups = groupByCategoryAndType([]);

    expect(groups.map((group) => group.category)).toEqual(CATEGORY_ORDER);
    expect(groups.every((group) => group.entities.length === 0)).toBe(true);
  });

  it("buckets entities by category then by type within it", () => {
    const entities = [
      entity({ id: "1", category: "CHARACTER", type: "pc" }),
      entity({ id: "2", category: "CHARACTER", type: "npc" }),
      entity({ id: "3", category: "CHARACTER", type: "pc" }),
      entity({ id: "4", category: "LOCATION", type: "city" }),
    ];

    const groups = groupByCategoryAndType(entities);
    const characters = groups.find((group) => group.category === "CHARACTER");
    const locations = groups.find((group) => group.category === "LOCATION");
    const items = groups.find((group) => group.category === "ITEM");

    expect(characters?.entities).toHaveLength(3);
    expect(characters?.typeGroups.map(([type]) => type)).toEqual(["npc", "pc"]);
    expect(locations?.entities).toHaveLength(1);
    expect(items?.entities).toHaveLength(0);
  });
});
