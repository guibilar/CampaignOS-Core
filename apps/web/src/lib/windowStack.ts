// Pure stacking-order rules for the desktop shell's windows. Kept DOM-free and
// separate from windowSnap.ts (which owns geometry) so the one invariant that
// matters here — a window's z never escapes the layer scale in tokens.css — is
// enforced in a single place and unit-testable on its own.

import { isOnBoard } from "../hooks/useDesktopLayout";
import type { LayoutMap, WindowLayout } from "../hooks/useDesktopLayout";

// Windows paint between --z-window-base (10) and --z-window-focused (500), and
// everything above that scale — SoundboardWidget, the Start Menu at
// --z-overlay (1000), the command palette at --z-palette (2000) — has to stay
// on top no matter how long a session runs. Raising a window used to be a plain
// `maxZ + 1`, which is persisted to localStorage and the server, so a few
// hundred focus events were enough for an ordinary window to climb past those
// layers and cover the UI meant to sit above it. Compacting at this ceiling
// keeps the whole stack well inside the scale.
export const Z_CEILING = 400;

export function maxZ(layout: LayoutMap): number {
  return Math.max(0, ...Object.values(layout).map((window) => window.z));
}

// Renumbers the stack to 1..N, preserving relative order. Ties keep their
// existing insertion order, which only happens for layouts written before this
// existed (nothing here ever produces two windows with the same z).
export function compactZ(layout: LayoutMap): LayoutMap {
  const ordered = Object.entries(layout).sort(([, a], [, b]) => a.z - b.z);
  const next: LayoutMap = {};
  ordered.forEach(([id, window], index) => {
    next[id] = window.z === index + 1 ? window : { ...window, z: index + 1 };
  });
  return next;
}

// The single way a window gets raised. Compacts first when the top of the stack
// has drifted toward the ceiling, so the returned z is always well inside the
// token scale. Returns `layout` unchanged when the id isn't present, matching
// how the mutators in useDesktopLayout already guard on a missing entry.
export function raiseToFront(layout: LayoutMap, id: string): LayoutMap {
  if (!layout[id]) {
    return layout;
  }
  const base = maxZ(layout) >= Z_CEILING ? compactZ(layout) : layout;
  return { ...base, [id]: { ...base[id], z: maxZ(base) + 1 } };
}

// The z a window would get from raiseToFront, for the callers that build the
// rest of the entry themselves (openWindow's brand-new window, arrange's
// sequential restack) rather than patching an existing one.
export function nextZ(layout: LayoutMap): number {
  return maxZ(layout) + 1;
}

// Whether the stack is close enough to the ceiling that it should be compacted
// before anything else is layered on top of it.
export function needsCompaction(layout: LayoutMap): boolean {
  return maxZ(layout) >= Z_CEILING;
}

// Ids of the windows actually drawn on the desk, bottom of the stack first.
// Closed and minimized windows are excluded: cycling should walk what's in
// front of you, not silently raise something that was rolled down.
//
// `canShow` drops ids the shell can't actually draw (a window whose feature
// was switched off, a layout entry with no content in this browser) — the
// same filter activeWindowId takes, so a cycle never raises an invisible
// window.
export function onBoardIdsByZ(
  layout: LayoutMap,
  canShow?: (id: string) => boolean,
): string[] {
  return Object.entries(layout)
    .filter(([id, window]) => isOnBoard(window) && (canShow?.(id) ?? true))
    .sort(([, a], [, b]) => a.z - b.z)
    .map(([id]) => id);
}

// Which window an Alt+Backquote press should raise.
//
// Every press commits — there's no "hold Alt and keep tapping" state to track
// — so the two directions are the two things that behavior can usefully mean:
//
// Forward raises the *bottom* window, rotating the stack. Repeated presses
// reach every window and come back around. (Raising the second-from-top
// instead only ever flips between the top two, leaving anything below them
// unreachable.)
//
// Backward raises the second-from-top, which is that deliberate flip-flop:
// bounce to the window you were just looking at and back again.
//
// Returns null when there's nothing to switch to — an empty desk, or a single
// window that's already on top.
export function cycleTargetId(
  layout: LayoutMap,
  direction: "forward" | "backward" = "forward",
  canShow?: (id: string) => boolean,
): string | null {
  const ids = onBoardIdsByZ(layout, canShow);
  if (ids.length < 2) {
    return null;
  }
  return direction === "forward" ? ids[0] : ids[ids.length - 2];
}

// True when `id` is already the topmost window, i.e. raising it would be a
// no-op. bringToFront leans on this to bail out of a state update (and the
// synchronous localStorage write behind it) on every pointerdown inside the
// window that already has focus.
export function isTopmost(layout: LayoutMap, id: string): boolean {
  const target: WindowLayout | undefined = layout[id];
  return Boolean(target) && target.z === maxZ(layout);
}
