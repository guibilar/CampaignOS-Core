import { describe, expect, it } from "vitest";

import {
  cascadeGeometry,
  clampToBoard,
  geometryForZone,
  MIN_WINDOW_HEIGHT,
  minWindowHeight,
  MIN_WINDOW_WIDTH,
  restoreGeometry,
  SNAP_EDGE_PX,
  tileGeometry,
  zoneForPointer,
} from "./windowSnap";

const BOARD = { width: 1000, height: 600 };

describe("zoneForPointer", () => {
  it("arms nothing in the middle of the board", () => {
    expect(zoneForPointer(500, 300, BOARD)).toBeNull();
  });

  it("arms max at the top edge", () => {
    expect(zoneForPointer(500, SNAP_EDGE_PX, BOARD)).toBe("max");
  });

  it("arms left and right at the side edges", () => {
    expect(zoneForPointer(0, 300, BOARD)).toBe("left");
    expect(zoneForPointer(BOARD.width, 300, BOARD)).toBe("right");
  });

  // The corners are the ambiguous case: a pointer at 0,0 is on both the top
  // and the left edge, and "maximize" is the gesture people mean there.
  it("prefers max over a side zone in the corners", () => {
    expect(zoneForPointer(0, 0, BOARD)).toBe("max");
    expect(zoneForPointer(BOARD.width, 0, BOARD)).toBe("max");
  });

  it("arms a quarter on a side edge near the top or bottom", () => {
    const nearTop = BOARD.height * 0.1;
    const nearBottom = BOARD.height * 0.9;

    expect(zoneForPointer(0, nearTop, BOARD)).toBe("topLeft");
    expect(zoneForPointer(BOARD.width, nearTop, BOARD)).toBe("topRight");
    expect(zoneForPointer(0, nearBottom, BOARD)).toBe("bottomLeft");
    expect(zoneForPointer(BOARD.width, nearBottom, BOARD)).toBe("bottomRight");
  });

  // The quarter bands must not eat the whole side edge — the full-height half
  // is still the common case, so it owns the middle of the edge.
  it("still arms a full half in the middle of a side edge", () => {
    expect(zoneForPointer(0, BOARD.height / 2, BOARD)).toBe("left");
    expect(zoneForPointer(BOARD.width, BOARD.height / 2, BOARD)).toBe("right");
  });

  it("arms nothing away from an edge, however near the top band", () => {
    expect(zoneForPointer(500, BOARD.height * 0.1, BOARD)).toBeNull();
  });
});

describe("geometryForZone", () => {
  it("fills the board for max", () => {
    expect(geometryForZone("max", BOARD)).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 600,
    });
  });

  it("splits the board into halves that meet exactly", () => {
    const left = geometryForZone("left", BOARD);
    const right = geometryForZone("right", BOARD);

    expect(left.x + left.width).toBe(right.x);
    expect(right.x + right.width).toBe(BOARD.width);
    expect(left.height).toBe(BOARD.height);
  });

  // Rounding a half of an odd width down for the left pane would leave a
  // one-pixel strip of wallpaper between the two snapped windows.
  it("leaves no gap on an odd-width board", () => {
    const odd = { width: 999, height: 600 };
    const left = geometryForZone("left", odd);
    const right = geometryForZone("right", odd);

    expect(left.width + right.width).toBe(odd.width);
  });

  it("tiles the four quarters over the whole board with no gap or overlap", () => {
    const odd = { width: 999, height: 601 };
    const quarters = (
      ["topLeft", "topRight", "bottomLeft", "bottomRight"] as const
    ).map((zone) => geometryForZone(zone, odd));

    const area = quarters.reduce(
      (total, quarter) => total + quarter.width * quarter.height,
      0,
    );
    expect(area).toBe(odd.width * odd.height);

    for (const quarter of quarters) {
      expect(quarter.x + quarter.width).toBeLessThanOrEqual(odd.width);
      expect(quarter.y + quarter.height).toBeLessThanOrEqual(odd.height);
    }
  });

  // A quarter of a board this short is 200px, under chat's 260 floor — the
  // corner snaps used to hand that straight to the window, which is the
  // clipped-composer failure minWindowHeight exists to prevent.
  it("gives a corner snap on a short board the window's own floor", () => {
    const short = { width: 1000, height: 400 };

    expect(
      geometryForZone("topLeft", short, minWindowHeight("chat")).height,
    ).toBe(minWindowHeight("chat"));
    expect(
      geometryForZone("bottomRight", short, minWindowHeight("chat")).height,
    ).toBe(minWindowHeight("chat"));
  });

  // The bottom pane grows upward rather than off the bottom edge, so the
  // window that just got taller is still entirely on the board.
  it("pulls a floored bottom corner back onto the board", () => {
    const short = { width: 1000, height: 400 };
    const corner = geometryForZone(
      "bottomLeft",
      short,
      minWindowHeight("chat"),
    );

    expect(corner.y).toBe(short.height - corner.height);
    expect(corner.y).toBeGreaterThanOrEqual(0);
  });

  // The floor is opt-in per window: everything without an override still gets
  // the plain half-of-the-board geometry, on a short board as much as a tall.
  it("leaves an ordinary window's corner geometry alone", () => {
    const short = { width: 1000, height: 400 };

    expect(geometryForZone("bottomLeft", short)).toEqual({
      x: 0,
      y: 200,
      width: 500,
      height: 200,
    });
  });

  it("stacks a top and bottom quarter into the matching half", () => {
    const top = geometryForZone("topLeft", BOARD);
    const bottom = geometryForZone("bottomLeft", BOARD);
    const half = geometryForZone("left", BOARD);

    expect(top.y + top.height).toBe(bottom.y);
    expect(top.height + bottom.height).toBe(half.height);
    expect(top.width).toBe(half.width);
  });
});

describe("tileGeometry", () => {
  it("lays two windows out side by side", () => {
    const first = tileGeometry(0, 2, BOARD);
    const second = tileGeometry(1, 2, BOARD);

    expect(second.x).toBeGreaterThan(first.x);
    expect(first.y).toBe(second.y);
  });

  it("wraps onto a second row once the columns are full", () => {
    const third = tileGeometry(2, 4, BOARD);

    expect(third.x).toBe(tileGeometry(0, 4, BOARD).x);
    expect(third.y).toBeGreaterThan(tileGeometry(0, 4, BOARD).y);
  });

  it("keeps every tile inside the board", () => {
    for (let index = 0; index < 5; index += 1) {
      const tile = tileGeometry(index, 5, BOARD);

      expect(tile.x + tile.width).toBeLessThanOrEqual(BOARD.width);
      expect(tile.y + tile.height).toBeLessThanOrEqual(BOARD.height);
    }
  });

  // Nine windows on this board is a 3x3 grid of 200px cells — under chat's
  // floor. Tiling used to hand the cell over as the window's size and persist
  // it, so the composer stayed clipped until the browser was next resized.
  it("gives a tile too short for its window the window's own floor", () => {
    const tile = tileGeometry(0, 9, BOARD, minWindowHeight("chat"));

    expect(tile.height).toBe(minWindowHeight("chat"));
  });

  // The floored tile is allowed to overlap the row below it — that's the
  // trade — but a bottom-row one is pulled up rather than off the board,
  // where its resize grip would be unreachable.
  it("keeps a floored bottom-row tile on the board", () => {
    const tile = tileGeometry(6, 9, BOARD, minWindowHeight("chat"));

    expect(tile.y + tile.height).toBeLessThanOrEqual(BOARD.height);
  });

  // The same grid, for a window with nothing special about it: the raw cell
  // (600 / 3 rows, less the gutter) and not a pixel more, floor or no floor.
  it("leaves an ordinary window with the raw cell height", () => {
    const tile = tileGeometry(0, 9, BOARD);

    expect(tile.height).toBe(192);
    expect(tile.height).toBeLessThan(minWindowHeight("chat"));
  });
});

describe("cascadeGeometry", () => {
  it("steps each window down and to the right", () => {
    const first = cascadeGeometry(0, BOARD);
    const second = cascadeGeometry(1, BOARD);

    expect(second.x).toBeGreaterThan(first.x);
    expect(second.y).toBeGreaterThan(first.y);
    expect(second.width).toBe(first.width);
  });

  it("stops stepping instead of marching off the board", () => {
    const far = cascadeGeometry(50, BOARD);

    expect(far.x + far.width).toBeLessThanOrEqual(BOARD.width);
    expect(far.y + far.height).toBeLessThanOrEqual(BOARD.height);
  });

  // Only reachable on a board too short to hold the cascade's own 320px, which
  // is barely a desktop at all — but which arrange command was used is no
  // basis for whether chat keeps its composer.
  it("gives a squeezed cascade the window's own floor", () => {
    const short = { width: 600, height: 290 };

    expect(cascadeGeometry(0, short, minWindowHeight("chat")).height).toBe(
      minWindowHeight("chat"),
    );
    expect(cascadeGeometry(0, short).height).toBe(250);
  });
});

describe("clampToBoard", () => {
  it("leaves a window that already fits alone", () => {
    const inside = { x: 100, y: 50, width: 400, height: 300 };

    expect(clampToBoard(inside, BOARD)).toEqual(inside);
  });

  // The failure this exists for: a layout saved on a wide screen, reopened on
  // a narrow one, puts the title bar off the desk with no way to grab it.
  it("pulls a window that hangs off the right or bottom back inside", () => {
    const clamped = clampToBoard(
      { x: 1400, y: 900, width: 400, height: 300 },
      BOARD,
    );

    expect(clamped.x + clamped.width).toBeLessThanOrEqual(BOARD.width);
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(BOARD.height);
  });

  it("never pushes a window past the top-left corner", () => {
    const clamped = clampToBoard(
      { x: -200, y: -50, width: 400, height: 300 },
      BOARD,
    );

    expect(clamped.x).toBe(0);
    expect(clamped.y).toBe(0);
  });

  // Shrinking before moving is what stops an oversized window from being
  // shoved to 0,0 while still hanging off the far edge.
  it("shrinks a window larger than the board to fit it", () => {
    const clamped = clampToBoard(
      { x: 0, y: 0, width: 4000, height: 3000 },
      BOARD,
    );

    expect(clamped.width).toBe(BOARD.width);
    expect(clamped.height).toBe(BOARD.height);
  });

  it("respects the same minimum size the resize gesture enforces", () => {
    const tiny = { width: 40, height: 30 };
    const clamped = clampToBoard({ x: 0, y: 0, ...tiny }, BOARD);

    expect(clamped.width).toBe(MIN_WINDOW_WIDTH);
    expect(clamped.height).toBe(MIN_WINDOW_HEIGHT);
  });

  it("takes a taller floor for a window that asks for one", () => {
    const tiny = { width: 40, height: 30 };
    const clamped = clampToBoard(
      { x: 0, y: 0, ...tiny },
      BOARD,
      minWindowHeight("chat"),
    );

    expect(clamped.height).toBe(minWindowHeight("chat"));
  });
});

describe("minWindowHeight", () => {
  it("hands back the global floor for a window with nothing special about it", () => {
    expect(minWindowHeight("timeline")).toBe(MIN_WINDOW_HEIGHT);
    expect(minWindowHeight("a-dynamic-window-id")).toBe(MIN_WINDOW_HEIGHT);
  });

  // Chat is the window that forced per-window floors: its composer is pinned
  // below the feed with `flex: none`, so at the global 150px floor the feed
  // collapsed to nothing and the message field and Send button were clipped
  // off the bottom of the window, where nothing could scroll them back.
  it("gives chat room for its composer", () => {
    expect(minWindowHeight("chat")).toBeGreaterThan(MIN_WINDOW_HEIGHT);
  });

  // Dice Rolls is the same failure with the column the other way up: its
  // furniture sits above the feed, so the composer survives a squeeze and the
  // roll log is what disappears.
  it("gives dice rolls room for its feed", () => {
    expect(minWindowHeight("diceRolls")).toBeGreaterThan(MIN_WINDOW_HEIGHT);
  });
});

describe("restoreGeometry", () => {
  it("returns the captured geometry when there is one", () => {
    const captured = { x: 12, y: 34, width: 300, height: 200 };

    expect(restoreGeometry(captured, BOARD)).toEqual(captured);
  });

  // Captured on a wider board than the one the window is being restored to:
  // the browser was shrunk while it was maximized.
  it("pulls a captured geometry back onto a smaller board, keeping its size", () => {
    const captured = { x: 1400, y: 34, width: 500, height: 200 };

    expect(restoreGeometry(captured, BOARD)).toEqual({
      x: 500,
      y: 34,
      width: 500,
      height: 200,
    });
  });

  it("leaves a captured geometry alone on an unmeasured board", () => {
    const captured = { x: 1400, y: 34, width: 500, height: 200 };

    expect(restoreGeometry(captured, { width: 0, height: 0 })).toEqual(
      captured,
    );
  });

  // The invented default is a size this module picked, so it answers to the
  // window's floor the same way a tile or a corner snap does.
  it("gives the invented default the window's own floor", () => {
    const short = { width: 600, height: 300 };

    expect(
      restoreGeometry(undefined, short, minWindowHeight("chat")).height,
    ).toBe(minWindowHeight("chat"));
    expect(restoreGeometry(undefined, short).height).toBe(220);
  });

  // A layout persisted before maximize existed has no `restore` entry, so
  // un-maximizing has to invent something reachable rather than 0,0.
  it("centers a default when nothing was captured", () => {
    const fallback = restoreGeometry(undefined, BOARD);

    expect(fallback.x).toBeGreaterThan(0);
    expect(fallback.y).toBeGreaterThan(0);
    expect(fallback.x + fallback.width).toBeLessThanOrEqual(BOARD.width);
    expect(fallback.y + fallback.height).toBeLessThanOrEqual(BOARD.height);
  });
});
