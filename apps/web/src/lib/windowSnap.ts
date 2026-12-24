// Pure geometry for the desktop shell's window arrangement: edge snapping
// during a drag, maximize, and the tile/cascade commands. Kept DOM-free (the
// caller measures the board and passes its size in) so every rule here is
// unit-testable without a layout engine — same split as graphLayout.ts.

export type SnapZone =
  | "max"
  | "left"
  | "right"
  | "topLeft"
  | "topRight"
  | "bottomLeft"
  | "bottomRight";

export interface BoardSize {
  width: number;
  height: number;
}

export interface WindowGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

// How close to an edge the pointer has to get before a drag arms a snap.
// Deliberately small: a window dragged to sit flush against the left edge is
// a normal thing to want, and shouldn't silently become a half-screen snap.
export const SNAP_EDGE_PX = 8;

// How far down from the top (or up from the bottom) a pointer already on a
// side edge still counts as being in a corner. A fraction of the board rather
// than a pixel count so the corners stay reachable on a short window and don't
// swallow the whole side edge on a tall one. The top band is deliberately
// smaller than the bottom one: the top edge also has to leave room for the
// full-width maximize strip, which is the older and more-used gesture.
const CORNER_TOP_FRACTION = 0.15;
const CORNER_BOTTOM_FRACTION = 0.25;

// Smallest a window is allowed to get. Lives here rather than in
// useDesktopLayout so the resize gesture and clampToBoard below can't drift
// apart on what "too small" means.
export const MIN_WINDOW_WIDTH = 200;
export const MIN_WINDOW_HEIGHT = 150;

// Windows whose own chrome needs more room than the global floor leaves.
//
// The floor above is what a window can be dragged down to, and for a window
// that is nothing but a scrolling list it is fine — the list shrinks to
// nothing and the window is merely useless, not broken. A window with fixed
// furniture pinned to the *bottom* of its column fails differently: the
// furniture keeps its height (`flex: none`), the scroller collapses to zero,
// and the overflow is clipped off the bottom edge, where nothing can scroll
// it back into view.
//
// Chat is the case that forced this. `<Window>` spends 75px on title bar,
// borders and body padding, and the composer below the feed needs ~120px of
// its own (controls 36 + field row 55 + gaps + its top rule). At the 150px
// floor that left the message field and the Send button *outside* the
// window, with no way to reach them short of resizing again. 260 keeps the
// composer whole with ~65px — about three lines — of conversation above it.
// Dice Rolls fails the same way, with the column inverted: its furniture is
// pinned to the TOP (the session line, the character notice when it shows,
// and the composer above the rule) rather than the bottom, so the composer
// survives and the feed is what collapses. At the 150px floor, less the same
// 75px of chrome, the scroll area is left with nothing — the window becomes a
// roll button with no log, which is half the feature. 250 keeps the composer,
// one hint line and about two rolls; a second hint line eats one of them
// rather than the whole list.
const MIN_WINDOW_HEIGHT_OVERRIDES: Record<string, number> = {
  chat: 260,
  diceRolls: 250,
};

// The floor for one window, by id.
//
// Every function below that hands the desktop a height takes it as an optional
// trailing `minHeight`, and useDesktopLayout passes this value at each of those
// call sites: the resize gesture, clampToBoard, the snap zones, Tile, Cascade
// and the un-maximize fallback. That is the whole point — a floor honoured by
// the resize gesture alone is a floor the Tile command walks straight past, and
// the resulting geometry is persisted, so nothing ever takes it back. The
// parameter defaults to the global MIN_WINDOW_HEIGHT so the pure-geometry
// callers that have no window id in hand behave exactly as they did.
export function minWindowHeight(id: string): number {
  return MIN_WINDOW_HEIGHT_OVERRIDES[id] ?? MIN_WINDOW_HEIGHT;
}

const TILE_GAP = 8;
const CASCADE_STEP = 30;
const CASCADE_ORIGIN = 32;
const CASCADE_WIDTH = 420;
const CASCADE_HEIGHT = 320;
// Width-only floor for the arrange commands. Heights are floored at the
// window's own minWindowHeight instead, which starts at MIN_WINDOW_HEIGHT and
// so is never below this anyway.
const MIN_TILE = 120;

// Which zone a pointer at (x, y) — board-relative — is arming, if any.
//
// The top strip stays "maximize" across the full width, including the very
// corners, because drag-to-top-to-maximize is the gesture people arrive with
// and quarters shouldn't quietly take it over. Below that strip, a pointer on
// a side edge picks a quarter near the top or bottom of the board and the
// full-height half everywhere in between.
export function zoneForPointer(
  x: number,
  y: number,
  board: BoardSize,
): SnapZone | null {
  if (y <= SNAP_EDGE_PX) {
    return "max";
  }

  const onLeft = x <= SNAP_EDGE_PX;
  const onRight = x >= board.width - SNAP_EDGE_PX;
  if (!onLeft && !onRight) {
    return null;
  }

  if (y <= board.height * CORNER_TOP_FRACTION) {
    return onLeft ? "topLeft" : "topRight";
  }
  if (y >= board.height * (1 - CORNER_BOTTOM_FRACTION)) {
    return onLeft ? "bottomLeft" : "bottomRight";
  }
  return onLeft ? "left" : "right";
}

export function geometryForZone(
  zone: SnapZone,
  board: BoardSize,
  // The window's own floor, from minWindowHeight(id) — see clampToBoard for
  // the same trailing-parameter shape and why it defaults to the global one.
  minHeight: number = MIN_WINDOW_HEIGHT,
): WindowGeometry {
  // Both splits give the leftover pixel of an odd dimension to the far pane,
  // so a left+right (or top+bottom) pair meets exactly with no strip of
  // wallpaper showing between them.
  const halfWidth = Math.round(board.width / 2);
  const halfHeight = Math.round(board.height / 2);

  // A quarter of a short board is under chat's floor from about 520px down,
  // which is an ordinary browser window with the devtools open — the corner
  // snaps were the one gesture that could hand a window a height its own
  // content cannot render. The floor beats the geometry here, exactly as it
  // does in clampToBoard: a quarter-snapped window a little taller than half
  // the board still reads as a corner snap, while one with its composer
  // clipped off the bottom edge is simply broken. The full-height zones take
  // the same treatment for consistency; on any board tall enough to render
  // this desktop at all it changes nothing.
  const fullHeight = Math.max(minHeight, board.height);
  const topHeight = Math.max(minHeight, halfHeight);
  const bottomHeight = Math.max(minHeight, board.height - halfHeight);
  // Pulled back up when the floor made the bottom pane too tall for its half,
  // so the window stays on the board rather than hanging off the bottom edge.
  const bottomY = Math.max(0, board.height - bottomHeight);

  switch (zone) {
    case "left":
      return { x: 0, y: 0, width: halfWidth, height: fullHeight };
    case "right":
      return {
        x: halfWidth,
        y: 0,
        width: board.width - halfWidth,
        height: fullHeight,
      };
    case "topLeft":
      return { x: 0, y: 0, width: halfWidth, height: topHeight };
    case "topRight":
      return {
        x: halfWidth,
        y: 0,
        width: board.width - halfWidth,
        height: topHeight,
      };
    case "bottomLeft":
      return {
        x: 0,
        y: bottomY,
        width: halfWidth,
        height: bottomHeight,
      };
    case "bottomRight":
      return {
        x: halfWidth,
        y: bottomY,
        width: board.width - halfWidth,
        height: bottomHeight,
      };
    default:
      return { x: 0, y: 0, width: board.width, height: fullHeight };
  }
}

// Grid placement for the "Tile" command. Columns come from the square root so
// the grid stays roughly square (3 windows → 2x2 with one gap, 5 → 3x2),
// which reads better than a single long row once more than two are open.
//
// The cell is not the last word on a window's height. The grid comes from the
// count, so a table with a dozen-and-a-half windows open on a laptop board
// gets four rows of a little over 200px each — under chat's floor, i.e. the
// clipped-composer state minWindowHeight exists to prevent, and worse here
// than in a resize because nothing checks the geometry afterwards: `arrange`
// writes it straight to localStorage, where it survives every reload until the
// board happens to be resized.
//
// So the floor wins, and a tile that needs more than its cell is simply
// allowed to overlap its neighbour. That trade is deliberate: a window sitting
// over the row below is untidy and the user can drag it, whereas a window
// whose Send button is outside its own frame cannot be fixed from inside the
// window at all. Rebalancing the grid so every row clears its occupants'
// floors is a layout solver, and Tile is a convenience command — it is not
// worth one. `y` is only pulled back up when the extra height would push a
// bottom-row tile off the board, the same shrink-then-move order clampToBoard
// uses to keep a title bar reachable.
export function tileGeometry(
  index: number,
  count: number,
  board: BoardSize,
  // The window's own floor, from minWindowHeight(id). Defaults to the global
  // one so pure-geometry callers (and their tests) are unaffected.
  minHeight: number = MIN_WINDOW_HEIGHT,
): WindowGeometry {
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / columns));
  const cellWidth = board.width / columns;
  const cellHeight = board.height / rows;
  const height = Math.max(minHeight, Math.round(cellHeight - TILE_GAP));
  const row = Math.floor(index / columns);

  return {
    x: Math.round((index % columns) * cellWidth + TILE_GAP / 2),
    y: Math.max(
      0,
      Math.min(
        Math.round(row * cellHeight + TILE_GAP / 2),
        board.height - height,
      ),
    ),
    width: Math.max(MIN_TILE, Math.round(cellWidth - TILE_GAP)),
    height,
  };
}

// Staircase placement for the "Cascade" command. Every window gets the same
// size; only the offset changes, and it stops stepping once the next step
// would push a window off the board rather than marching off-screen.
//
// The cascade size only drops below a window's own floor on a board under
// ~300px tall, which is not a desktop anyone is really running — but the floor
// is applied here anyway, because "which arrange command did you use?" is a
// terrible thing for whether chat keeps its composer to depend on.
export function cascadeGeometry(
  index: number,
  board: BoardSize,
  // See tileGeometry.
  minHeight: number = MIN_WINDOW_HEIGHT,
): WindowGeometry {
  const width = Math.max(MIN_TILE, Math.min(CASCADE_WIDTH, board.width - 40));
  const height = Math.max(
    minHeight,
    Math.min(CASCADE_HEIGHT, board.height - 40),
  );
  const offset = index * CASCADE_STEP;

  return {
    x: Math.max(0, Math.min(CASCADE_ORIGIN + offset, board.width - width)),
    y: Math.max(0, Math.min(CASCADE_ORIGIN + offset, board.height - height)),
    width,
    height,
  };
}

// Pulls a window back inside the board. Geometry is stored as absolute pixels,
// so a layout saved on a wide screen — or one that was fine until the browser
// was resized — can leave a window partly or entirely off the desk, where its
// title bar is unreachable and the only way back is "Reset layout". Shrinks
// before it moves, so a window wider than the board ends up filling it rather
// than hanging off the right edge, and never shrinks past the same floors the
// resize gesture enforces (a board narrower than those floors is a phone-sized
// viewport, which renders MobileDesktop instead).
export function clampToBoard(
  geometry: WindowGeometry,
  board: BoardSize,
  // The window's own floor, from minWindowHeight(id). Defaults to the global
  // one so the pure-geometry callers (and their tests) stay unchanged; the
  // desktop passes the id-specific value.
  minHeight: number = MIN_WINDOW_HEIGHT,
): WindowGeometry {
  const width = Math.max(
    MIN_WINDOW_WIDTH,
    Math.min(geometry.width, board.width),
  );
  const height = Math.max(minHeight, Math.min(geometry.height, board.height));

  return {
    width,
    height,
    x: Math.max(0, Math.min(geometry.x, board.width - width)),
    y: Math.max(0, Math.min(geometry.y, board.height - height)),
  };
}

// Where a window should land when it stops being maximized. `restore` is the
// geometry captured before it was maximized/snapped; it can be missing (a
// layout persisted before this existed, or hand-edited state), in which case
// a centered default keeps the window reachable instead of at 0,0 under the
// title bar it was just dragged from. That invented default is a size this
// module chose, so it takes the window's floor like every other size this
// module chooses. A captured `restore` keeps its size, but is clamped to the
// board as it is NOW: it was captured on whatever board existed at maximize
// time, and a browser shrunk since (clampAll refits the maximized window but
// never touches `restore`) otherwise brought the window back entirely off
// screen. An unmeasured board (0x0) leaves it alone, as clampAll does.
export function restoreGeometry(
  restore: WindowGeometry | undefined,
  board: BoardSize,
  // See tileGeometry.
  minHeight: number = MIN_WINDOW_HEIGHT,
): WindowGeometry {
  if (restore) {
    return board.width > 0 && board.height > 0
      ? clampToBoard(restore, board, minHeight)
      : restore;
  }

  const width = Math.max(MIN_TILE, Math.min(CASCADE_WIDTH, board.width - 80));
  const height = Math.max(
    minHeight,
    Math.min(CASCADE_HEIGHT, board.height - 80),
  );

  return {
    x: Math.round((board.width - width) / 2),
    // Clamped at 0 for the board so short the floor no longer fits on it:
    // centering would then put the title bar above the top edge, which is the
    // one part of a window that must stay grabbable.
    y: Math.max(0, Math.round((board.height - height) / 2)),
    width,
    height,
  };
}
