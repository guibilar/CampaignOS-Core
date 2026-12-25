import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

import { useCrossTabStorage } from "../lib/crossTabStorage";
import { markLocalWorkspaceWrite } from "../lib/workspaceClock";
import { sameWindowLayout } from "../lib/workspaceStateDiff";
import {
  cascadeGeometry,
  clampToBoard,
  geometryForZone,
  minWindowHeight,
  MIN_WINDOW_WIDTH,
  restoreGeometry,
  tileGeometry,
  zoneForPointer,
} from "../lib/windowSnap";
import type { BoardSize, SnapZone, WindowGeometry } from "../lib/windowSnap";
import { compactZ, isTopmost, nextZ, raiseToFront } from "../lib/windowStack";
import { isSamePointer } from "../lib/samePointer";

export interface WindowLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  // Closed. Catalog windows stay in the layout when closed so reopening them
  // lands where they were; `minimized` below is the different state of being
  // open but not drawn.
  hidden: boolean;
  z: number;
  // Open, but rolled down to the taskbar rather than drawn on the board.
  minimized?: boolean;
  maximized?: boolean;
  // Geometry captured before a maximize/snap, so un-maximizing has somewhere
  // to go back to. All three are optional so a layout persisted before these
  // states existed — in localStorage or in the server's workspace-state JSON
  // — still parses, with `undefined` reading as "not minimized/maximized".
  restore?: WindowGeometry;
}

export type LayoutMap = Record<string, WindowLayout>;

export type ArrangeMode = "tile" | "cascade";

// The server refuses a save holding more than this many named layouts
// (packages/domain's WorkspaceState MAX_PRESETS) — and it refuses the whole
// save, so the client stops at the same number instead of finding out.
export const MAX_LAYOUT_PRESETS = 20;

function storageKey(campaignId: string): string {
  return `campaignos:desktop:${campaignId}`;
}

function presetsKey(campaignId: string): string {
  return `campaignos:desktop:${campaignId}:presets`;
}

function isWindowLayout(value: unknown): value is WindowLayout {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    ["x", "y", "width", "height", "z"].every((key) =>
      Number.isFinite(entry[key]),
    ) && typeof entry.hidden === "boolean"
  );
}

// Keeps only entries that are actually window layouts. The blob comes from
// localStorage (hand-edited, written by an older build) or another device's
// saved workspace, and was spread in unchecked: one `null` entry crashed
// `toggle` (`current[id].hidden`) the first time that window was touched.
export function sanitizeLayout(value: unknown): LayoutMap {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => isWindowLayout(entry))
      .map(([id, entry]) => [id, sanitizeOptionalState(entry as WindowLayout)]),
  ) as LayoutMap;
}

function isGeometry(value: unknown): value is WindowGeometry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const geometry = value as Record<string, unknown>;
  return ["x", "y", "width", "height"].every((key) =>
    Number.isFinite(geometry[key]),
  );
}

// The three optional window-manager fields, checked rather than trusted: a
// `restore` of `{}` reached clampToBoard on the next un-maximize and turned
// into NaN geometry, which was then persisted. An invalid field is dropped,
// which reads as "not minimized / not maximized / nothing to restore".
function sanitizeOptionalState(entry: WindowLayout): WindowLayout {
  const { minimized, maximized, restore, ...rest } = entry;
  const next: WindowLayout = { ...rest };
  if (typeof minimized === "boolean") next.minimized = minimized;
  if (isGeometry(restore)) {
    next.restore = {
      x: restore.x,
      y: restore.y,
      width: restore.width,
      height: restore.height,
    };
  }
  // Maximized without a restore point is still a usable state — un-maximize
  // falls back to a default size — so only the flag's type is checked.
  if (typeof maximized === "boolean") next.maximized = maximized;
  return next;
}

// Storage writes can throw — blocked site data raises a SecurityError, a
// full quota a QuotaExceededError — and these run inside state updaters, so
// an unguarded one crashed the desktop on the first window action. Losing
// persistence is the right failure: the layout still works for the session.
function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // Not persisted; the in-memory layout is unaffected.
  }
}

function loadLayout(campaignId: string, defaults: LayoutMap): LayoutMap {
  try {
    const raw = localStorage.getItem(storageKey(campaignId));
    if (!raw) {
      return defaults;
    }
    return { ...defaults, ...sanitizeLayout(JSON.parse(raw)) };
  } catch {
    return defaults;
  }
}

// Same check for a whole presets blob, whether it came from localStorage or
// from another device's saved workspace: a preset that isn't an object is
// dropped, and each one that is keeps only its valid window entries.
export function sanitizePresets(value: unknown): Record<string, LayoutMap> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([, preset]) =>
          typeof preset === "object" &&
          preset !== null &&
          !Array.isArray(preset),
      )
      .map(([name, preset]) => [name, sanitizeLayout(preset)]),
  );
}

function loadPresets(campaignId: string): Record<string, LayoutMap> {
  try {
    const raw = localStorage.getItem(presetsKey(campaignId));
    if (!raw) {
      return {};
    }
    return sanitizePresets(JSON.parse(raw));
  } catch {
    return {};
  }
}

// The layout as stored right now, or null when there is nothing usable.
function readStoredLayout(campaignId: string): LayoutMap | null {
  try {
    const raw = localStorage.getItem(storageKey(campaignId));
    return raw ? sanitizeLayout(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

// One entry fitted inside the board: a maximized window re-fills it, any
// other is clamped. Returns `window` itself when nothing moved.
function fitEntryToBoard(
  id: string,
  window: WindowLayout,
  board: BoardSize,
): WindowLayout {
  const geometry = window.maximized
    ? geometryForZone("max", board, minWindowHeight(id))
    : clampToBoard(geometryOf(window), board, minWindowHeight(id));
  if (
    geometry.x === window.x &&
    geometry.y === window.y &&
    geometry.width === window.width &&
    geometry.height === window.height
  ) {
    return window;
  }
  return { ...window, ...geometry };
}

function isMeasured(board: BoardSize | undefined): board is BoardSize {
  return !!board && board.width > 0 && board.height > 0;
}

// Pulls every on-board window back inside the board — see clampAll. Returns
// `layout` itself when nothing moved. Closed (hidden) windows keep their
// stored geometry untouched: they're fitted when they are next opened (see
// fitWindowToBoard), against whatever board exists then.
export function clampLayoutToBoard(
  layout: LayoutMap,
  board: BoardSize,
): LayoutMap {
  if (!isMeasured(board)) {
    return layout;
  }
  let changed = false;
  const next: LayoutMap = {};
  for (const [id, window] of Object.entries(layout)) {
    if (window.hidden) {
      next[id] = window;
      continue;
    }
    const fitted = fitEntryToBoard(id, window, board);
    if (fitted !== window) {
      changed = true;
    }
    next[id] = fitted;
  }
  return changed ? next : layout;
}

// Fits the one window `id` inside the board, if it is open. For the mutators
// that bring a window onto the board (open, reopen, restore): clampAll only
// runs on a resize and skips closed windows, so a window closed at x=1900 on
// a wide monitor otherwise reopened off-board on a laptop, and a tall form
// opened on a short board overflowed with its action row clipped. An
// unmeasured board (0x0) leaves it alone, as clampAll does.
export function fitWindowToBoard(
  layout: LayoutMap,
  id: string,
  board: BoardSize | undefined,
): LayoutMap {
  const window = layout[id];
  if (!window || window.hidden || !isMeasured(board)) {
    return layout;
  }
  const fitted = fitEntryToBoard(id, window, board);
  return fitted === window ? layout : { ...layout, [id]: fitted };
}

function geometryOf(window: WindowLayout): WindowGeometry {
  return {
    x: window.x,
    y: window.y,
    width: window.width,
    height: window.height,
  };
}

// Open and drawn: not closed, not rolled down to the taskbar. The set the
// arrange commands operate on, and what "show desktop" toggles.
export function isOnBoard(window: WindowLayout): boolean {
  return !window.hidden && !window.minimized;
}

export function useDesktopLayout(
  campaignId: string,
  defaults: LayoutMap,
  // The board's current pixel size, for fitting a window as it is opened,
  // restored, or placed by a preset/reset. Optional so a caller without a
  // board (tests, mostly) gets the old unfitted behaviour; the controller
  // passes the same measurement hydrateLayout is handed.
  getBoardSize?: () => BoardSize,
) {
  const [layout, setLayout] = useState<LayoutMap>(() =>
    loadLayout(campaignId, defaults),
  );
  // What this tab last wrote to the layout key. Each write applies only the
  // entries that changed since then to whatever is stored, rather than
  // writing this tab's whole map: with two tabs of one campaign open, a
  // whole-map write dropped every window the other tab had opened, and the
  // dynamic-window titles stored beside them were left describing windows
  // the layout no longer had.
  const lastWrittenRef = useRef<LayoutMap>(layout);
  const [presets, setPresets] = useState<Record<string, LayoutMap>>(() =>
    loadPresets(campaignId),
  );

  // Pointer gestures need the current entry (is it maximized? what was its
  // pre-maximize size?) at the moment the gesture starts, without making
  // startDrag depend on `layout` — that would rebuild the callback, and every
  // window's title-bar handler with it, on every drag-end.
  const layoutRef = useRef(layout);
  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  // Read through a ref so a caller passing an inline function doesn't rebuild
  // every mutator below on each render.
  const getBoardSizeRef = useRef(getBoardSize);
  useEffect(() => {
    getBoardSizeRef.current = getBoardSize;
  }, [getBoardSize]);
  const readBoard = useCallback(
    (): BoardSize | undefined => getBoardSizeRef.current?.(),
    [],
  );
  const fitLayout = useCallback(
    (next: LayoutMap): LayoutMap => {
      const board = readBoard();
      return isMeasured(board) ? clampLayoutToBoard(next, board) : next;
    },
    [readBoard],
  );

  // Writing localStorage inside the setLayout updater (rather than reading a
  // ref afterwards) guarantees the persisted value is the one React actually
  // committed, not a stale snapshot from before the update was scheduled.
  const persistLayout = useCallback(
    (
      next: LayoutMap,
      {
        stamp = true,
        replace = false,
      }: { stamp?: boolean; replace?: boolean } = {},
    ) => {
      const previous = lastWrittenRef.current;
      const stored = replace ? null : readStoredLayout(campaignId);
      let toWrite: LayoutMap = next;
      if (stored) {
        toWrite = { ...stored };
        for (const [id, entry] of Object.entries(next)) {
          if (!(id in toWrite) || !sameWindowLayout(previous[id], entry)) {
            toWrite[id] = entry;
          }
        }
        for (const id of Object.keys(previous)) {
          if (!(id in next)) {
            delete toWrite[id];
          }
        }
      }
      lastWrittenRef.current = next;
      writeStorage(storageKey(campaignId), JSON.stringify(toWrite));
      // Stamped on every local write so the server sync can tell a snapshot
      // that's genuinely newer from one that would roll this browser back.
      // Except the writes the app makes on its own (clamping to the board,
      // the mount-time form-window prune): those land before the server's
      // answer on every load, so stamping them read as "local is newer" and
      // skipped every snapshot saved on another device.
      if (stamp) {
        markLocalWorkspaceWrite(campaignId, "layout");
      }
      return next;
    },
    [campaignId],
  );

  const bringToFront = useCallback(
    (id: string) => {
      setLayout((current) => {
        // Every pointerdown anywhere inside a window calls this — typing in a
        // field, clicking a list row, starting a drag. Returning `current`
        // unchanged when the window is already on top lets React bail out of
        // the re-render entirely and skips a synchronous JSON.stringify of
        // the whole layout into localStorage on each of those interactions.
        if (!current[id] || isTopmost(current, id)) {
          return current;
        }
        return persistLayout(raiseToFront(current, id));
      });
    },
    [persistLayout],
  );

  // Opens a window for an id chosen at runtime (e.g. `entity:${id}`), not
  // just one predeclared in windowCatalog.ts. If the id is already in the
  // layout (still open, or closed-but-not-removed) it's brought to front at
  // its existing position/size instead of being reset to `defaults`.
  const openWindow = useCallback(
    (
      id: string,
      defaults: { x: number; y: number; width: number; height: number },
    ) => {
      setLayout((current) => {
        const existing = current[id];
        // Seeded with a placeholder z that raiseToFront immediately replaces —
        // routing every raise through that one helper is what keeps z inside
        // the token layer scale, so nothing here invents its own number.
        const seeded: LayoutMap = {
          ...current,
          [id]: existing
            ? {
                ...existing,
                hidden: false,
                // Re-opening something that was rolled down to the taskbar
                // should show it, not hand back an invisible window.
                minimized: false,
              }
            : { ...defaults, hidden: false, z: 0 },
        };
        return persistLayout(
          fitWindowToBoard(raiseToFront(seeded, id), id, readBoard()),
        );
      });
    },
    [persistLayout, readBoard],
  );

  // Removes a dynamically-opened window entirely, unlike `toggle` which only
  // hides a static catalog window (so the desktop nav can still reopen it).
  const closeWindow = useCallback(
    (id: string, { stamp = true }: { stamp?: boolean } = {}) => {
      setLayout((current) => {
        const rest = { ...current };
        delete rest[id];
        return persistLayout(rest, { stamp });
      });
    },
    [persistLayout],
  );

  const toggle = useCallback(
    (id: string) => {
      setLayout((current) => {
        // Callers toggle a catalog window they found missing from the layout
        // (`!layout[id] || layout[id].hidden`), which a layout saved before
        // that window existed can be. Seeded from its default entry; an id
        // with no default either has nothing to toggle.
        const entry = current[id] ?? defaults[id];
        if (!entry) {
          return current;
        }
        const wasHidden = entry.hidden;
        const next: LayoutMap = {
          ...current,
          [id]: {
            ...entry,
            hidden: !wasHidden,
            // Opening a window that was minimized when it was closed brings
            // it back to the board, not back to the taskbar.
            minimized: wasHidden ? false : entry.minimized,
          },
        };
        // Only opening raises; closing leaves the entry where it was in the
        // stack so reopening it later lands back in the same place.
        return persistLayout(
          wasHidden
            ? fitWindowToBoard(raiseToFront(next, id), id, readBoard())
            : next,
        );
      });
    },
    [defaults, persistLayout, readBoard],
  );

  const minimize = useCallback(
    (id: string) => {
      setLayout((current) => {
        const target = current[id];
        if (!target || target.minimized) {
          return current;
        }
        return persistLayout({
          ...current,
          [id]: { ...target, minimized: true },
        });
      });
    },
    [persistLayout],
  );

  const restoreWindow = useCallback(
    (id: string) => {
      setLayout((current) => {
        const target = current[id];
        if (!target) {
          return current;
        }
        return persistLayout(
          fitWindowToBoard(
            raiseToFront(
              {
                ...current,
                [id]: { ...target, minimized: false, hidden: false },
              },
              id,
            ),
            id,
            readBoard(),
          ),
        );
      });
    },
    [persistLayout, readBoard],
  );

  const toggleMaximize = useCallback(
    (id: string, board: BoardSize) => {
      setLayout((current) => {
        const target = current[id];
        if (!target) {
          return current;
        }

        if (target.maximized) {
          const geometry = restoreGeometry(
            target.restore,
            board,
            minWindowHeight(id),
          );
          return persistLayout({
            ...current,
            [id]: {
              ...target,
              ...geometry,
              maximized: false,
              restore: undefined,
            },
          });
        }

        return persistLayout(
          raiseToFront(
            {
              ...current,
              [id]: {
                ...target,
                ...geometryForZone("max", board, minWindowHeight(id)),
                maximized: true,
                restore: geometryOf(target),
              },
            },
            id,
          ),
        );
      });
    },
    [persistLayout],
  );

  // Applies a drag-to-edge snap. Half-snaps aren't a persistent mode the way
  // maximize is — the window is just moved and resized — but they still
  // capture `restore`, so maximizing a half-snapped window and un-maximizing
  // it returns to the half, not to wherever it was before all of this.
  const snapWindow = useCallback(
    (id: string, zone: SnapZone, board: BoardSize) => {
      setLayout((current) => {
        const target = current[id];
        if (!target) {
          return current;
        }
        return persistLayout(
          raiseToFront(
            {
              ...current,
              [id]: {
                ...target,
                ...geometryForZone(zone, board, minWindowHeight(id)),
                maximized: zone === "max",
                // The geometry from before the first snap or maximize, kept
                // across snapping from one edge to another — capturing the
                // current one again made un-maximizing a half-snapped window
                // return to the half rather than to its real size.
                restore: target.restore ?? geometryOf(target),
              },
            },
            id,
          ),
        );
      });
    },
    [persistLayout],
  );

  const arrange = useCallback(
    (mode: ArrangeMode, board: BoardSize) => {
      setLayout((current) => {
        const ids = Object.entries(current)
          .filter(([, window]) => isOnBoard(window))
          .sort(([, a], [, b]) => a.z - b.z)
          .map(([id]) => id);
        if (ids.length === 0) {
          return current;
        }

        const next = { ...current };
        const base = nextZ(current);
        ids.forEach((id, index) => {
          // Every window's own floor goes in, so a grid cell too short for
          // chat's composer produces a slightly overlapping chat rather than a
          // chat with its message field clipped off the bottom — see
          // tileGeometry for that trade. This matters more here than anywhere
          // else the floors are applied: arrange persists immediately, and
          // clampAll (the only other thing that would notice) doesn't run
          // again until the board is resized.
          const floor = minWindowHeight(id);
          const geometry =
            mode === "tile"
              ? tileGeometry(index, ids.length, board, floor)
              : cascadeGeometry(index, board, floor);
          next[id] = {
            ...next[id],
            ...geometry,
            maximized: false,
            restore: undefined,
            // Cascade only reads as a stack if the stacking order and the
            // stepping order agree.
            z: base + index,
          };
        });
        // Restacking every on-board window at once is the one place that adds
        // a whole stack's worth of z in a single step, so compact afterwards
        // rather than relying on the ceiling check to catch it later. Relative
        // order is preserved, so the cascade still reads as a staircase.
        return persistLayout(compactZ(next));
      });
    },
    [persistLayout],
  );

  // Taskbar "show desktop": rolls everything down, or brings everything back
  // if nothing is on the board. Symmetric rather than remembering which
  // windows this particular click minimized — after a peek, everything that
  // was up is minimized, so restoring all of them is the same set.
  const showDesktop = useCallback(() => {
    setLayout((current) => {
      const anyOnBoard = Object.values(current).some(isOnBoard);
      const next = Object.fromEntries(
        Object.entries(current).map(([id, window]) => [
          id,
          window.hidden ? window : { ...window, minimized: anyOnBoard },
        ]),
      );
      return persistLayout(next);
    });
  }, [persistLayout]);

  // Applies the geometry a whole drag/resize gesture produced in one update.
  // Splitting it out from the state setters is what lets those gestures cost
  // a single React render at the end instead of one per pointermove — see
  // startDrag for why that matters so much here.
  const commitGeometry = useCallback(
    (
      id: string,
      geometry: Partial<WindowGeometry>,
      extra?: Pick<WindowLayout, "maximized" | "restore">,
    ) => {
      setLayout((current) =>
        current[id]
          ? persistLayout({
              ...current,
              [id]: { ...current[id], ...geometry, ...extra },
            })
          : current,
      );
    },
    [persistLayout],
  );

  // "Reset layout" only resets the static catalog windows (the ones present
  // in `defaults`) back to their shipped positions — any dynamically-opened
  // windows (entity:*, etc) are left exactly as they are, since resetting
  // "the layout" isn't the same thing as closing whatever else is open.
  // Windows whose content reports unsaved changes, as told by the board.
  // A ref: only applyPreset and reset read it, at the moment they run.
  const unsavedRef = useRef(new Set<string>());
  const setWindowUnsaved = useCallback((id: string, unsaved: boolean) => {
    if (unsaved) {
      unsavedRef.current.add(id);
    } else {
      unsavedRef.current.delete(id);
    }
  }, []);

  // A window holding unsaved work stays open even when the arrangement being
  // applied has it closed: hiding a catalog window unmounts its content, and
  // doing that went around the close confirm and threw the draft away.
  const keepUnsavedOpen = useCallback(
    (current: LayoutMap, next: LayoutMap): LayoutMap => {
      let z = nextZ(next);
      for (const id of unsavedRef.current) {
        const open = current[id];
        if (open && !open.hidden && (!next[id] || next[id].hidden)) {
          next[id] = { ...open, z: z++ };
        }
      }
      return next;
    },
    [],
  );

  const reset = useCallback(() => {
    setLayout((current) => {
      const dynamicEntries = Object.fromEntries(
        Object.entries(current).filter(([id]) => !(id in defaults)),
      );
      // Still a user edit when it comes out equal to the defaults: without
      // the mark, a reload before the debounced save landed hydrated the old
      // server layout and undid the reset.
      return persistLayout(
        fitLayout(
          compactZ(
            keepUnsavedOpen(current, { ...defaults, ...dynamicEntries }),
          ),
        ),
      );
    });
  }, [defaults, fitLayout, keepUnsavedOpen, persistLayout]);

  // Snapshots the *entire current layout* — static catalog windows and any
  // open dynamic (entity:*) windows alike — under a named preset. Only the
  // position data is captured (same limitation as the layout itself): a
  // dynamic window's title/content lives in useDesktopWindowsController, not
  // here, so applying a preset later only re-renders a dynamic window whose
  // content is already registered (i.e. it's currently open) — the position
  // still round-trips either way, it just doesn't resurrect closed windows.
  const persistPresets = useCallback(
    (
      next: Record<string, LayoutMap>,
      { stamp = true }: { stamp?: boolean } = {},
    ) => {
      writeStorage(presetsKey(campaignId), JSON.stringify(next));
      // Marks presets as holding a change the server doesn't have yet — but
      // not when the write *is* the server's copy (hydratePresets), which
      // would make every later load treat the server's own presets as an
      // unsent local edit.
      if (stamp) {
        markLocalWorkspaceWrite(campaignId, "presets");
      }
      return next;
    },
    [campaignId],
  );

  // False when the save was refused: a new name past MAX_LAYOUT_PRESETS.
  // Replacing an existing one is always allowed.
  const savePreset = useCallback(
    (name: string): boolean => {
      if (
        !(name in presets) &&
        Object.keys(presets).length >= MAX_LAYOUT_PRESETS
      ) {
        return false;
      }
      setPresets((current) => {
        if (
          !(name in current) &&
          Object.keys(current).length >= MAX_LAYOUT_PRESETS
        ) {
          return current;
        }
        // Re-saving a layout over itself changes nothing, and marking it
        // anyway left a "local change" behind that let this browser's copy
        // win over another device's on the next load.
        if (
          name in current &&
          JSON.stringify(current[name]) === JSON.stringify(layout)
        ) {
          return current;
        }
        return persistPresets({ ...current, [name]: layout });
      });
      return true;
    },
    [layout, presets, persistPresets],
  );

  const renamePreset = useCallback(
    (from: string, to: string) => {
      setPresets((current) => {
        if (!(from in current) || from === to) {
          return current;
        }
        // Renaming onto an existing name would collapse the two entries in
        // the rebuild below and silently destroy one of them. LayoutPresets-
        // Window already refuses this with a message; bailing here means the
        // data can't be lost through any other caller either.
        if (to in current) {
          return current;
        }
        // Rebuilt in order rather than spread-and-delete so the renamed
        // preset keeps its position in the list instead of jumping to the end.
        const next = Object.fromEntries(
          Object.entries(current).map(([name, preset]) =>
            name === from ? [to, preset] : [name, preset],
          ),
        );
        return persistPresets(next);
      });
    },
    [persistPresets],
  );

  const deletePreset = useCallback(
    (name: string) => {
      setPresets((current) => {
        if (!(name in current)) {
          return current;
        }
        const next = { ...current };
        delete next[name];
        return persistPresets(next);
      });
    },
    [persistPresets],
  );

  // Server-fetched presets (KAN-205), the counterpart to hydrateLayout. Unlike
  // the layout these arrive whole rather than as a patch — they're small and
  // only change when the user saves, renames or deletes one.
  const hydratePresets = useCallback(
    (serverPresets: Record<string, LayoutMap>) => {
      // Checked like the local copy is: another device's blob (or an older
      // build's) can hold entries that aren't layouts at all.
      const next = sanitizePresets(serverPresets);
      setPresets(() => persistPresets(next, { stamp: false }));
    },
    [persistPresets],
  );

  // Another tab of this campaign saved, renamed or deleted a preset. Adopted
  // here so this tab's copy — which a later save of its own sends whole —
  // isn't the stale one that overwrites it. Not marked: the tab that made the
  // change owns sending it.
  useCrossTabStorage(
    presetsKey(campaignId),
    useCallback(() => {
      setPresets(loadPresets(campaignId));
    }, [campaignId]),
  );

  const applyPreset = useCallback(
    (name: string) => {
      setLayout((current) => {
        const preset = presets[name];
        if (!preset) {
          return current;
        }
        // Merge over `defaults` (not `current`) so any static catalog
        // window the preset doesn't mention still has a valid entry,
        // mirroring reset()'s safety net.
        const next: LayoutMap = { ...defaults };
        // A dynamic window (an entity, a note, a form — anything not in the
        // static catalog) is only drawable while it is open now: its content
        // lives with the opener, not in the preset. So the preset positions
        // the ones that are open and drops the rest, which would otherwise
        // be layout entries nothing draws.
        for (const [id, entry] of Object.entries(preset)) {
          if (id in defaults || id in current) {
            next[id] = entry;
          }
        }
        // And an open dynamic window the preset doesn't mention stays open,
        // raised above the arrangement. Dropping it unmounted it — a dirty
        // form without its close-confirm, and the Layouts window that had
        // just applied the preset.
        let z = nextZ(next);
        for (const [id, entry] of Object.entries(current)) {
          if (!(id in defaults) && !(id in preset)) {
            next[id] = { ...entry, z: z++ };
          }
        }
        // Fitted as it is applied: a preset saved on a wider screen holds
        // geometry this board can't show.
        return persistLayout(
          fitLayout(compactZ(keepUnsavedOpen(current, next))),
        );
      });
    },
    [presets, defaults, fitLayout, keepUnsavedOpen, persistLayout],
  );

  // Overwrites the layout wholesale with server-fetched data (KAN-104) —
  // same shape as applying a preset, but the source is myWorkspaceState
  // instead of a local named snapshot. Merges over `defaults` for the same
  // reason applyPreset does: a server snapshot saved before a since-added
  // static window shouldn't leave that window without a valid entry.
  //
  // Returns the layout actually installed, which is what the server sync
  // takes as its baseline: sanitized, compacted and — given a board — pulled
  // inside it. Clamping here rather than in a later clampAll keeps a
  // fit-to-this-screen adjustment out of the next save, where it would have
  // rewritten the positions a wider screen saved.
  const hydrateLayout = useCallback(
    (serverLayout: LayoutMap, board?: BoardSize): LayoutMap => {
      // Compacted on the way in because a snapshot written by a client from
      // before the z ceiling existed can carry arbitrarily large values.
      // Not stamped: this is the server's copy, not an edit of this browser.
      const merged = compactZ({ ...defaults, ...sanitizeLayout(serverLayout) });
      const installed = board ? clampLayoutToBoard(merged, board) : merged;
      setLayout(() =>
        persistLayout(installed, { stamp: false, replace: true }),
      );
      return installed;
    },
    [defaults, persistLayout],
  );

  // Pulls every window back inside the board. Called when the board resizes
  // (and once on mount), since geometry is absolute pixels: a layout saved on
  // a wider screen, or one the user just shrank the browser out from under,
  // otherwise leaves windows stranded where their title bar can't be grabbed.
  // Maximized windows are re-fitted rather than clamped so they keep filling
  // the board at its new size.
  const clampAll = useCallback(
    (board: BoardSize) => {
      if (board.width <= 0 || board.height <= 0) {
        return;
      }
      setLayout((current) => {
        const next = clampLayoutToBoard(current, board);
        // A resize that moved nothing (the common case — most boards get wider,
        // not narrower) must not re-render the board or write localStorage.
        return next !== current
          ? persistLayout(next, { stamp: false })
          : current;
      });
    },
    [persistLayout],
  );

  const startDrag = useCallback(
    (
      id: string,
      event: ReactPointerEvent,
      boardEl: HTMLElement,
      windowEl: HTMLElement,
      // Fires as the pointer arms or disarms an edge zone, so the board can
      // show a snap preview. The zone itself is applied here on pointerup.
      onSnapZoneChange?: (zone: SnapZone | null) => void,
      // Fires once the gesture is fully torn down (detach + final DOM
      // writes), in the same synchronous handler as commitGeometry/
      // snapWindow below — so the caller's "gesture over" state update
      // batches into the same commit as the geometry change instead of
      // landing from an independently-registered pointerup listener that
      // could fire before or after this one.
      onGestureEnd?: () => void,
    ) => {
      bringToFront(id);
      const { pointerId } = event;
      const boardRect = boardEl.getBoundingClientRect();
      const board: BoardSize = {
        width: boardRect.width,
        height: boardRect.height,
      };
      const windowRect = windowEl.getBoundingClientRect();
      const startedMaximized = Boolean(layoutRef.current[id]?.maximized);
      const restore = layoutRef.current[id]?.restore;
      // Board-relative origin the transform below is measured from — where
      // the window sits before the gesture starts.
      const originX = windowRect.left - boardRect.left;
      const originY = windowRect.top - boardRect.top;
      // Cached instead of read back off the element on every move. Reading
      // offsetWidth/offsetHeight after having written to the element's style
      // forces the browser to flush layout synchronously, once per
      // pointermove, for a subtree that can be a whole Leaflet map or force
      // graph. The size is fixed for the whole drag apart from the
      // un-maximize step below, which updates these itself.
      let width = windowRect.width;
      let height = windowRect.height;
      let offsetX = event.clientX - windowRect.left;
      let offsetY = event.clientY - windowRect.top;
      let unmaximized = false;
      let latest: { x: number; y: number } | null = null;
      let zone: SnapZone | null = null;

      // Hints that this element is about to move every frame, so the browser
      // can give it its own compositor layer for the duration instead of
      // repainting the windows underneath it. Cleared when the gesture ends —
      // a permanent will-change would cost a layer per window, all the time.
      windowEl.style.willChange = "transform";

      // The gesture drives the DOM directly and only commits to React state
      // on pointerup. Calling a state setter per pointermove instead
      // re-rendered the whole board — and with it every open window's
      // content, Leaflet map and relationship graph included — at pointer
      // event rate, which is what made dragging anything feel sluggish once
      // a few windows were up.
      function handleMove(moveEvent: PointerEvent) {
        if (!isSamePointer(moveEvent, pointerId)) {
          return;
        }
        // Dragging a maximized window pulls it back down to its restored
        // size under the cursor, the way every real window manager does.
        if (startedMaximized && !unmaximized) {
          unmaximized = true;
          const geometry = restoreGeometry(restore, board, minWindowHeight(id));
          windowEl.style.width = `${geometry.width}px`;
          windowEl.style.height = `${geometry.height}px`;
          width = geometry.width;
          height = geometry.height;
          offsetX = geometry.width / 2;
          offsetY = Math.min(offsetY, 24);
        }

        const rawX = moveEvent.clientX - boardRect.left - offsetX;
        const rawY = moveEvent.clientY - boardRect.top - offsetY;
        const x = Math.max(0, Math.min(rawX, board.width - width));
        const y = Math.max(0, Math.min(rawY, board.height - height));
        latest = { x, y };
        // Moved with a transform rather than by writing left/top: changing
        // left/top makes the browser lay the window out again on every frame
        // of the drag, and paint it and everything under it; a translate is
        // handled by the compositor with no layout at all. The real
        // coordinates are applied once, on pointerup, when they're committed.
        windowEl.style.transform = `translate3d(${x - originX}px, ${y - originY}px, 0)`;

        const nextZone = zoneForPointer(
          moveEvent.clientX - boardRect.left,
          moveEvent.clientY - boardRect.top,
          board,
        );
        if (nextZone !== zone) {
          zone = nextZone;
          onSnapZoneChange?.(zone);
        }
      }

      // Drops the gesture's own inline styles so the element is back to
      // being described entirely by the geometry React renders. Width/height
      // are restored rather than cleared: React owns those through the style
      // prop, so blanking them would leave the window unsized until its next
      // commit.
      function clearGestureStyles() {
        windowEl.style.transform = "";
        windowEl.style.willChange = "";
        if (unmaximized) {
          const committed = layoutRef.current[id];
          if (committed) {
            windowEl.style.width = `${committed.width}px`;
            windowEl.style.height = `${committed.height}px`;
          }
        }
      }

      function detach() {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleCancel);
        onGestureEnd?.();
      }

      function endGesture() {
        detach();
        clearGestureStyles();
      }

      // The OS can take a gesture away mid-drag — an edge swipe, palm
      // rejection, the browser deciding the touch was a scroll. That fires
      // pointercancel and *no* pointerup, so without this the listeners stay
      // attached for the rest of the session and the window keeps tracking a
      // pointer that isn't pressed. Nothing is committed, and dropping the
      // gesture's transform puts the window straight back where its last
      // committed geometry says it is — the same "the gesture didn't happen"
      // result the user is expecting.
      function handleCancel(cancelEvent: PointerEvent) {
        if (!isSamePointer(cancelEvent, pointerId)) {
          return;
        }
        endGesture();
        onSnapZoneChange?.(null);
      }

      function handleUp(upEvent: PointerEvent) {
        if (!isSamePointer(upEvent, pointerId)) {
          return;
        }
        detach();
        onSnapZoneChange?.(null);

        if (zone) {
          // clearGestureStyles() only drops transform/willChange, which
          // would leave left/top at their pre-drag values for the frame
          // before React's snapped-geometry render lands — the window
          // blinking back to where the drag started. Writing the snapped
          // geometry to the element here keeps the DOM and the about-to-
          // arrive React state in lockstep, the same trick the plain-move
          // branch below already relies on.
          // Same floor snapWindow will apply a few lines down: these style
          // writes exist precisely so the DOM matches the state that is about
          // to arrive, and a different height here would undo that.
          const snapped = geometryForZone(zone, board, minWindowHeight(id));
          clearGestureStyles();
          windowEl.style.left = `${snapped.x}px`;
          windowEl.style.top = `${snapped.y}px`;
          windowEl.style.width = `${snapped.width}px`;
          windowEl.style.height = `${snapped.height}px`;
          // Forces the browser to recompute style/layout right now, while
          // data-gesturing (still "true" until React's next render) keeps
          // the transition off. Without this, the write above and the
          // transition coming back on both land in the *same* style
          // recalculation — and the transition-start algorithm compares
          // against the last-painted left/top (the pre-drag position, since
          // the drag itself only ever touched transform), so it animates
          // from there anyway despite being "disabled" moments earlier.
          void windowEl.offsetHeight;
          snapWindow(id, zone, board);
          return;
        }
        // Null when the pointer never moved (a plain title-bar click), where
        // committing would mean a pointless render and localStorage write.
        if (!latest) {
          clearGestureStyles();
          return;
        }

        // The restored size, but at the position the drag ended — dragging a
        // maximized window down is what pulled it back to that size, and the
        // point of the gesture was to move it somewhere else.
        const restored = restoreGeometry(restore, board, minWindowHeight(id));
        const committed = unmaximized
          ? { ...latest, width: restored.width, height: restored.height }
          : { ...latest, width, height };
        // Swapping the transform for the equivalent left/top in the same tick
        // as the commit below keeps the two in lockstep: the element never
        // renders a frame at its pre-drag coordinates while React catches up,
        // and never double-counts the offset by keeping the transform.
        windowEl.style.transform = "";
        windowEl.style.willChange = "";
        windowEl.style.left = `${committed.x}px`;
        windowEl.style.top = `${committed.y}px`;
        windowEl.style.width = `${committed.width}px`;
        windowEl.style.height = `${committed.height}px`;
        // See the zone branch above: bakes this position in as the
        // transition's baseline while it's still disabled, so re-enabling
        // it a moment later (once gesturing flips off) has nothing to
        // animate — the value it'd compare against is already current.
        void windowEl.offsetHeight;

        if (unmaximized) {
          commitGeometry(id, committed, {
            maximized: false,
            restore: undefined,
          });
          return;
        }
        // A plain move is the user placing the window by hand: whatever it was
        // snapped from no longer describes it, so the next snap captures where
        // it is now rather than un-snapping it back to a pre-drag size.
        commitGeometry(id, latest, { restore: undefined });
      }

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleCancel);

      // Handed back so a caller that unmounts mid-gesture (the board being
      // torn down while a window is being dragged) can drop the listeners
      // rather than leaving them bound to a detached element.
      return endGesture;
    },
    [bringToFront, commitGeometry, snapWindow],
  );

  const startResize = useCallback(
    (
      id: string,
      event: ReactPointerEvent,
      boardEl: HTMLElement,
      windowEl: HTMLElement,
      // See startDrag: fires once detach() runs, in the same synchronous
      // handler as commitGeometry, so "gesture over" batches into the same
      // commit as the geometry change.
      onGestureEnd?: () => void,
    ) => {
      bringToFront(id);
      const { pointerId } = event;
      const boardRect = boardEl.getBoundingClientRect();
      const windowRect = windowEl.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const startWidth = windowRect.width;
      const startHeight = windowRect.height;
      let latest: { width: number; height: number } | null = null;

      // Same DOM-first approach as startDrag, and it matters even more here:
      // a resize changes each window's content layout, so a state update per
      // pointermove made every open window re-flow on every frame.
      function handleMove(moveEvent: PointerEvent) {
        if (!isSamePointer(moveEvent, pointerId)) {
          return;
        }
        const rawWidth = startWidth + (moveEvent.clientX - startX);
        const rawHeight = startHeight + (moveEvent.clientY - startY);
        const width = Math.max(
          MIN_WINDOW_WIDTH,
          Math.min(rawWidth, boardRect.right - windowRect.left),
        );
        const height = Math.max(
          minWindowHeight(id),
          Math.min(rawHeight, boardRect.bottom - windowRect.top),
        );
        latest = { width, height };
        windowEl.style.width = `${width}px`;
        windowEl.style.height = `${height}px`;
      }

      function detach() {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleCancel);
        onGestureEnd?.();
      }

      function handleUp(upEvent: PointerEvent) {
        if (!isSamePointer(upEvent, pointerId)) {
          return;
        }
        detach();
        if (latest) {
          // Resizing a maximized window is the user sizing it by hand, so it
          // stops being maximized rather than keeping a flag that no longer
          // describes its geometry.
          commitGeometry(id, latest, { maximized: false, restore: undefined });
        }
      }

      // See startDrag: a cancelled gesture never fires pointerup, so without
      // this the listeners outlive it. Nothing is committed — and the
      // inline size handleMove wrote has to be put back by hand: React diffs
      // the previous style prop against the next, not against the DOM, and
      // with width/height unchanged in state it never rewrites them.
      function handleCancel(cancelEvent: PointerEvent) {
        if (!isSamePointer(cancelEvent, pointerId)) {
          return;
        }
        detach();
        const committed = layoutRef.current[id];
        if (committed) {
          windowEl.style.width = `${committed.width}px`;
          windowEl.style.height = `${committed.height}px`;
        }
      }

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleCancel);

      return detach;
    },
    [bringToFront, commitGeometry],
  );

  // Every field here is already individually stable (layout/presets are
  // useState values, the rest are useCallback'd) — memoizing the wrapper
  // object means a consumer that only cares about e.g. `layout` doesn't
  // re-render just because this hook's caller re-rendered for an unrelated
  // reason. See WindowChromeHost.tsx for the same pattern and why it matters:
  // an unmemoized context value forces every consumer to re-render.
  return useMemo(
    () => ({
      layout,
      bringToFront,
      toggle,
      minimize,
      restoreWindow,
      toggleMaximize,
      snapWindow,
      arrange,
      showDesktop,
      clampAll,
      commitGeometry,
      startDrag,
      startResize,
      reset,
      openWindow,
      closeWindow,
      presets,
      savePreset,
      applyPreset,
      renamePreset,
      deletePreset,
      hydratePresets,
      hydrateLayout,
      setWindowUnsaved,
    }),
    [
      layout,
      bringToFront,
      toggle,
      minimize,
      restoreWindow,
      toggleMaximize,
      snapWindow,
      arrange,
      showDesktop,
      clampAll,
      commitGeometry,
      startDrag,
      startResize,
      reset,
      openWindow,
      closeWindow,
      presets,
      savePreset,
      applyPreset,
      renamePreset,
      deletePreset,
      hydratePresets,
      hydrateLayout,
      setWindowUnsaved,
    ],
  );
}
