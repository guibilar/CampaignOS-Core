import { describe, expect, it } from "vitest";
import { WorkspaceState } from "./WorkspaceState";
import { WorkspaceStateId } from "./WorkspaceStateId";

const validProps = {
  userId: "user-1",
  campaignId: "campaign-1",
  layout: {
    npcs: { x: 28, y: 24, width: 310, height: 280, hidden: false, z: 2 },
  },
  recentEntityIds: ["entity-1", "entity-2"],
  theme: null,
};

describe("WorkspaceState", () => {
  it("creates a workspace state with the given layout and recents", () => {
    const state = WorkspaceState.create(validProps);

    expect(state.UserId).toBe(validProps.userId);
    expect(state.CampaignId).toBe(validProps.campaignId);
    expect(state.Layout).toEqual(validProps.layout);
    expect(state.RecentEntityIds).toEqual(validProps.recentEntityIds);
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = WorkspaceStateId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const state = WorkspaceState.rehydrate({
      id,
      ...validProps,
      createdAt,
      updatedAt,
    });

    expect(state.Id.equals(id)).toBe(true);
    expect(state.CreatedAt).toBe(createdAt);
    expect(state.UpdatedAt).toBe(updatedAt);
  });

  it("rejects an oversized layout", () => {
    const hugeLayout: Record<string, unknown> = {};
    for (let i = 0; i < 5000; i += 1) {
      hugeLayout[`window-${i}`] = { x: i, y: i, width: 100, height: 100 };
    }

    expect(() =>
      WorkspaceState.create({ ...validProps, layout: hugeLayout }),
    ).toThrow("Layout is too large to save.");
  });

  it("rejects too many recent entity ids", () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => `entity-${i}`);

    expect(() =>
      WorkspaceState.create({ ...validProps, recentEntityIds: tooMany }),
    ).toThrow("Too many recent entities to save.");
  });

  it("applyLayoutPatch merges the patch into the existing layout and bumps updatedAt", () => {
    const state = WorkspaceState.create(validProps);
    const originalUpdatedAt = state.UpdatedAt;

    const patch = { notes: { x: 1, y: 2, width: 3, height: 4 } };
    const newTheme = { presetKey: "midnight" };
    state.applyLayoutPatch(patch, [], ["entity-3"], newTheme);

    expect(state.Layout).toEqual({ ...validProps.layout, ...patch });
    expect(state.RecentEntityIds).toEqual(["entity-3"]);
    expect(state.Theme).toEqual(newTheme);
    expect(state.UpdatedAt.getTime()).toBeGreaterThanOrEqual(
      originalUpdatedAt.getTime(),
    );
  });

  it("applyLayoutPatch overwrites entries the patch names and leaves others untouched", () => {
    const state = WorkspaceState.create({
      ...validProps,
      layout: {
        npcs: { x: 28, y: 24, width: 310, height: 280, hidden: false, z: 2 },
        notes: { x: 1, y: 1, width: 1, height: 1, hidden: true, z: 1 },
      },
    });

    state.applyLayoutPatch(
      { npcs: { x: 99, y: 24, width: 310, height: 280, hidden: false, z: 2 } },
      [],
      [],
      null,
    );

    expect(state.Layout).toEqual({
      npcs: { x: 99, y: 24, width: 310, height: 280, hidden: false, z: 2 },
      notes: { x: 1, y: 1, width: 1, height: 1, hidden: true, z: 1 },
    });
  });

  it("applyLayoutPatch deletes entries named in removedWindowIds", () => {
    const state = WorkspaceState.create({
      ...validProps,
      layout: {
        npcs: { x: 28, y: 24, width: 310, height: 280, hidden: false, z: 2 },
        "entity:abc": { x: 1, y: 1, width: 1, height: 1, hidden: false, z: 3 },
      },
    });

    state.applyLayoutPatch({}, ["entity:abc"], [], null);

    expect(state.Layout).toEqual({
      npcs: { x: 28, y: 24, width: 310, height: 280, hidden: false, z: 2 },
    });
  });

  it("applyLayoutPatch validates the merged state the same way create does", () => {
    const state = WorkspaceState.create(validProps);
    const tooMany = Array.from({ length: 51 }, (_, i) => `entity-${i}`);

    expect(() => state.applyLayoutPatch({}, [], tooMany, null)).toThrow(
      "Too many recent entities to save.",
    );
  });

  it("applyLayoutPatch rejects when the merged layout is too large", () => {
    const state = WorkspaceState.create(validProps);
    const hugePatch: Record<string, unknown> = {};
    for (let i = 0; i < 5000; i += 1) {
      hugePatch[`window-${i}`] = { x: i, y: i, width: 100, height: 100 };
    }

    expect(() => state.applyLayoutPatch(hugePatch, [], [], null)).toThrow(
      "Layout is too large to save.",
    );
  });

  it("keeps preferences handed to create, and copies them on read", () => {
    const preferences = { explorer: { sort: "name-asc" } };
    const state = WorkspaceState.create({ ...validProps, preferences });

    // Mutating the copy must not reach the aggregate, same as Layout/Theme.
    const copy = state.Preferences;
    expect(copy).toEqual(preferences);
    if (copy) {
      copy.explorer = "clobbered";
    }
    expect(state.Preferences).toEqual(preferences);
  });

  it("applyLayoutPatch replaces preferences outright rather than merging", () => {
    const state = WorkspaceState.create({
      ...validProps,
      preferences: { explorer: { sort: "name-asc" }, stale: true },
    });

    state.applyLayoutPatch({}, [], [], null, null, {
      explorer: { sort: "updated-desc" },
    });

    expect(state.Preferences).toEqual({ explorer: { sort: "updated-desc" } });
  });

  it("rejects oversized preferences", () => {
    const huge = { explorer: { nodeId: "x".repeat(10_001) } };

    expect(() =>
      WorkspaceState.create({ ...validProps, preferences: huge }),
    ).toThrow("Preferences are too large to save.");
  });

  it("rejects an oversized theme, on create and on patch", () => {
    const huge = { presetKey: "x".repeat(2_000) };

    expect(() => WorkspaceState.create({ ...validProps, theme: huge })).toThrow(
      "Theme is too large to save.",
    );
    const state = WorkspaceState.create(validProps);
    expect(() => state.applyLayoutPatch({}, [], [], huge, null, null)).toThrow(
      "Theme is too large to save.",
    );
  });

  it("accepts a normal theme override", () => {
    const state = WorkspaceState.create({
      ...validProps,
      theme: { presetKey: "lantern-dusk" },
    });

    expect(state.Theme).toEqual({ presetKey: "lantern-dusk" });
  });

  it("rejects an overlong recent entity id", () => {
    expect(() =>
      WorkspaceState.create({
        ...validProps,
        recentEntityIds: ["x".repeat(101)],
      }),
    ).toThrow("A recent entity id is too long to save.");
  });

  it("defaults Preferences to null when not provided", () => {
    const state = WorkspaceState.create(validProps);

    expect(state.Preferences).toBeNull();
  });

  it("defaults Theme to null when not provided", () => {
    const state = WorkspaceState.create({
      userId: "user-1",
      campaignId: "campaign-1",
      layout: {},
      recentEntityIds: [],
    });

    expect(state.Theme).toBeNull();
  });

  it("applyLayoutPatch keeps every whole-blob field passed as undefined", () => {
    const state = WorkspaceState.create({
      ...validProps,
      recentEntityIds: ["entity-1"],
      theme: { presetKey: "forest" },
      presets: { Combat: {} },
      preferences: { explorer: { sort: "name" } },
    });

    state.applyLayoutPatch(
      { notes: { x: 1, y: 2, width: 3, height: 4 } },
      [],
      undefined,
      undefined,
      undefined,
      undefined,
    );

    expect(state.RecentEntityIds).toEqual(["entity-1"]);
    expect(state.Theme).toEqual({ presetKey: "forest" });
    expect(state.Presets).toEqual({ Combat: {} });
    expect(state.Preferences).toEqual({ explorer: { sort: "name" } });
  });

  it("applyLayoutPatch clears a whole-blob field passed as null", () => {
    const state = WorkspaceState.create({
      ...validProps,
      theme: { presetKey: "forest" },
      presets: { Combat: {} },
    });

    state.applyLayoutPatch({}, [], undefined, null, null, undefined);

    expect(state.Theme).toBeNull();
    expect(state.Presets).toBeNull();
  });
});
