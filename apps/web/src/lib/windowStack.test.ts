import { describe, expect, it } from "vitest";

import type { LayoutMap } from "../hooks/useDesktopLayout";
import {
  compactZ,
  cycleTargetId,
  isTopmost,
  maxZ,
  needsCompaction,
  nextZ,
  onBoardIdsByZ,
  raiseToFront,
  Z_CEILING,
} from "./windowStack";

function layoutWithZ(zByStackId: Record<string, number>): LayoutMap {
  return Object.fromEntries(
    Object.entries(zByStackId).map(([id, z]) => [
      id,
      { x: 0, y: 0, width: 300, height: 200, hidden: false, z },
    ]),
  );
}

describe("compactZ", () => {
  it("renumbers to 1..N while preserving relative order", () => {
    const compacted = compactZ(layoutWithZ({ a: 900, b: 12, c: 4001 }));

    expect(compacted.b.z).toBe(1);
    expect(compacted.a.z).toBe(2);
    expect(compacted.c.z).toBe(3);
  });

  it("leaves untouched entries referentially identical", () => {
    const layout = layoutWithZ({ a: 1, b: 2 });
    const compacted = compactZ(layout);

    expect(compacted.a).toBe(layout.a);
    expect(compacted.b).toBe(layout.b);
  });

  it("handles an empty layout", () => {
    expect(compactZ({})).toEqual({});
  });
});

describe("raiseToFront", () => {
  it("puts the target above every other window", () => {
    const raised = raiseToFront(layoutWithZ({ a: 5, b: 9, c: 3 }), "c");

    expect(raised.c.z).toBeGreaterThan(raised.a.z);
    expect(raised.c.z).toBeGreaterThan(raised.b.z);
  });

  it("returns the layout unchanged for an unknown id", () => {
    const layout = layoutWithZ({ a: 1 });

    expect(raiseToFront(layout, "missing")).toBe(layout);
  });

  // The whole reason this helper exists: `maxZ + 1` at each call site let a
  // long session push a window's inline z-index past --z-window-focused (500)
  // and then --z-overlay (1000), painting an ordinary window over the media
  // widget, the Start Menu and every dropdown.
  it("never escapes the token layer scale, however many raises happen", () => {
    let layout = layoutWithZ({ a: 1, b: 2, c: 3, d: 4 });
    const ids = Object.keys(layout);

    for (let i = 0; i < 5000; i += 1) {
      layout = raiseToFront(layout, ids[i % ids.length]);
      expect(maxZ(layout)).toBeLessThan(Z_CEILING + ids.length);
    }
  });

  it("keeps the stacking order across a compaction", () => {
    let layout = layoutWithZ({ a: Z_CEILING, b: Z_CEILING - 1, c: 1 });
    layout = raiseToFront(layout, "c");

    expect(layout.c.z).toBeGreaterThan(layout.a.z);
    expect(layout.a.z).toBeGreaterThan(layout.b.z);
  });
});

describe("onBoardIdsByZ", () => {
  it("lists the drawn windows bottom-first", () => {
    expect(onBoardIdsByZ(layoutWithZ({ a: 3, b: 1, c: 2 }))).toEqual([
      "b",
      "c",
      "a",
    ]);
  });

  it("leaves out closed and minimized windows", () => {
    const layout = layoutWithZ({ a: 1, b: 2, c: 3 });
    layout.b = { ...layout.b, hidden: true };
    layout.c = { ...layout.c, minimized: true };

    expect(onBoardIdsByZ(layout)).toEqual(["a"]);
  });
});

describe("cycleTargetId", () => {
  it("rotates the stack by raising the bottom window going forward", () => {
    expect(cycleTargetId(layoutWithZ({ a: 1, b: 2, c: 3 }))).toBe("a");
  });

  it("flips to the previously-focused window going backward", () => {
    expect(cycleTargetId(layoutWithZ({ a: 1, b: 2, c: 3 }), "backward")).toBe(
      "b",
    );
  });

  it("has nowhere to go with fewer than two windows on the board", () => {
    expect(cycleTargetId(layoutWithZ({ a: 1 }))).toBeNull();
    expect(cycleTargetId({})).toBeNull();
  });

  // The reason forward raises the bottom rather than the second-from-top:
  // repeated presses have to reach every window instead of bouncing between
  // the same two and stranding whatever is underneath them.
  it("reaches every window over repeated forward presses", () => {
    let layout = layoutWithZ({ a: 1, b: 2, c: 3 });
    const visited: string[] = [];

    for (let i = 0; i < 3; i += 1) {
      const target = cycleTargetId(layout);
      if (!target) {
        break;
      }
      visited.push(target);
      layout = raiseToFront(layout, target);
    }

    expect(new Set(visited).size).toBe(3);
  });
});

describe("nextZ / needsCompaction / isTopmost", () => {
  it("nextZ sits one above the current top", () => {
    expect(nextZ(layoutWithZ({ a: 7, b: 2 }))).toBe(8);
  });

  it("needsCompaction only once the ceiling is reached", () => {
    expect(needsCompaction(layoutWithZ({ a: Z_CEILING - 1 }))).toBe(false);
    expect(needsCompaction(layoutWithZ({ a: Z_CEILING }))).toBe(true);
  });

  it("isTopmost identifies the top of the stack and nothing else", () => {
    const layout = layoutWithZ({ a: 1, b: 2 });

    expect(isTopmost(layout, "b")).toBe(true);
    expect(isTopmost(layout, "a")).toBe(false);
    expect(isTopmost(layout, "missing")).toBe(false);
  });
});
