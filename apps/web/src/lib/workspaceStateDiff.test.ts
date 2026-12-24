import { describe, expect, it } from "vitest";

import { diffLayout } from "./workspaceStateDiff";
import type { WindowLayout } from "../hooks/useDesktopLayout";

function win(overrides: Partial<WindowLayout> = {}): WindowLayout {
  return {
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    hidden: false,
    z: 1,
    ...overrides,
  };
}

describe("diffLayout", () => {
  it("returns an empty patch and no removals when nothing changed", () => {
    const layout = { members: win() };
    expect(diffLayout(layout, layout)).toEqual({
      patch: {},
      removedWindowIds: [],
    });
  });

  it("includes an entry whose object reference changed", () => {
    const previous = { members: win() };
    const current = { members: win({ z: 2 }) };

    expect(diffLayout(previous, current)).toEqual({
      patch: { members: current.members },
      removedWindowIds: [],
    });
  });

  it("leaves an untouched entry out of the patch even if its value looks identical", () => {
    // Same shape as previous.sessions, but a fresh object — this is what a
    // window mutator that doesn't reference `sessions` at all would never
    // produce (it carries the old reference forward), so this case
    // shouldn't come up in practice; the guarantee this test protects is
    // the inverse — an entry NOT recreated stays out of the patch.
    const sessions = win({ z: 3 });
    const previous = { members: win(), sessions };
    const current = { members: previous.members, sessions };

    expect(diffLayout(previous, current)).toEqual({
      patch: {},
      removedWindowIds: [],
    });
  });

  it("treats a brand-new window id as part of the patch", () => {
    const previous = { members: win() };
    const current = { members: previous.members, notes: win({ z: 5 }) };

    expect(diffLayout(previous, current)).toEqual({
      patch: { notes: current.notes },
      removedWindowIds: [],
    });
  });

  it("reports a window id present before but absent now as removed", () => {
    const previous = { members: win(), "entity:abc": win() };
    const current = { members: previous.members };

    expect(diffLayout(previous, current)).toEqual({
      patch: {},
      removedWindowIds: ["entity:abc"],
    });
  });

  it("treats an empty previous layout as every current entry being new", () => {
    const current = { members: win(), sessions: win({ z: 2 }) };

    expect(diffLayout({}, current)).toEqual({
      patch: current,
      removedWindowIds: [],
    });
  });

  it("compares entries by value, so a rebuilt but identical entry is not sent", () => {
    const previous = { members: win({ z: 3 }) };
    const current = { members: win({ z: 3 }) };

    expect(diffLayout(previous, current).patch).toEqual({});
  });

  it("treats absent and false window-manager flags as the same", () => {
    const previous = { members: win() };
    const current = {
      members: win({ minimized: false, maximized: false, restore: undefined }),
    };

    expect(diffLayout(previous, current).patch).toEqual({});
  });

  it("notices a changed restore point", () => {
    const previous = {
      members: win({ restore: { x: 0, y: 0, width: 10, height: 10 } }),
    };
    const current = {
      members: win({ restore: { x: 0, y: 0, width: 20, height: 10 } }),
    };

    expect(Object.keys(diffLayout(previous, current).patch)).toEqual([
      "members",
    ]);
  });
});
