import { describe, expect, it } from "vitest";

import {
  DEFAULT_EXPLORER_SORT,
  EXPLORER_SORTS,
  isExplorerSort,
  sortExplorerRows,
} from "./explorerSort";
import type { ExplorerSortable } from "./explorerSort";

const ROWS: ExplorerSortable[] = [
  {
    name: "Wren Ashgrave",
    type: "PC",
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
  },
  {
    name: "Goblin King",
    type: "NPC",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
  },
  {
    name: "Aldric Vane",
    type: "NPC",
    createdAt: "2026-02-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
  },
];

function names(sort: Parameters<typeof sortExplorerRows>[1]): string[] {
  return sortExplorerRows(ROWS, sort, (row) => row).map((row) => row.name);
}

describe("sortExplorerRows", () => {
  it("orders by name in both directions", () => {
    expect(names("name-asc")).toEqual([
      "Aldric Vane",
      "Goblin King",
      "Wren Ashgrave",
    ]);
    expect(names("name-desc")).toEqual([
      "Wren Ashgrave",
      "Goblin King",
      "Aldric Vane",
    ]);
  });

  it("orders by creation date in both directions", () => {
    expect(names("created-desc")).toEqual([
      "Wren Ashgrave",
      "Aldric Vane",
      "Goblin King",
    ]);
    expect(names("created-asc")).toEqual([
      "Goblin King",
      "Aldric Vane",
      "Wren Ashgrave",
    ]);
  });

  it("puts the most recently touched row first, which is not the newest one", () => {
    expect(names("updated-desc")).toEqual([
      "Goblin King",
      "Wren Ashgrave",
      "Aldric Vane",
    ]);
  });

  it("groups by type, then by name inside each type", () => {
    expect(names("type")).toEqual([
      "Aldric Vane",
      "Goblin King",
      "Wren Ashgrave",
    ]);
  });

  it("falls back to the name order for rows with no type — notes have none", () => {
    const notes: ExplorerSortable[] = [
      { name: "Session Prep" },
      { name: "Lore" },
    ];

    expect(
      sortExplorerRows(notes, "type", (row) => row).map((row) => row.name),
    ).toEqual(["Lore", "Session Prep"]);
  });

  it("sorts rows with no timestamp to the end rather than to whichever end undefined lands on", () => {
    const mixed: ExplorerSortable[] = [
      { name: "Undated" },
      { name: "Dated", createdAt: "2026-01-01T00:00:00.000Z" },
    ];

    expect(
      sortExplorerRows(mixed, "created-desc", (row) => row).map(
        (row) => row.name,
      ),
    ).toEqual(["Dated", "Undated"]);
    expect(
      sortExplorerRows(mixed, "created-asc", (row) => row).map(
        (row) => row.name,
      ),
    ).toEqual(["Dated", "Undated"]);
  });

  it("does not mutate the array it was handed", () => {
    const rows = [...ROWS];

    sortExplorerRows(rows, "name-desc", (row) => row);

    expect(rows).toEqual(ROWS);
  });
});

describe("isExplorerSort", () => {
  it("accepts every option the menu offers and nothing else", () => {
    for (const option of EXPLORER_SORTS) {
      expect(isExplorerSort(option.value)).toBe(true);
    }
    expect(isExplorerSort(DEFAULT_EXPLORER_SORT)).toBe(true);
    expect(isExplorerSort("by-vibes")).toBe(false);
    expect(isExplorerSort(undefined)).toBe(false);
  });
});
