import type { LayoutMap, WindowLayout } from "../hooks/useDesktopLayout";

export interface LayoutDiff {
  patch: LayoutMap;
  removedWindowIds: string[];
}

function sameGeometry(
  a: WindowLayout["restore"],
  b: WindowLayout["restore"],
): boolean {
  if (!a || !b) {
    return !a && !b;
  }
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

// Two entries describe the same window state. Compared by value, not by
// reference: the baseline is rebuilt from the server's JSON on load, so an
// unchanged window is never the same object as the one on the board, and a
// reference check re-sent the whole layout on the first save after every
// load. `minimized`/`maximized` absent and false mean the same thing, as
// they do everywhere else these flags are read.
export function sameWindowLayout(
  a: WindowLayout | undefined,
  b: WindowLayout | undefined,
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.z === b.z &&
    a.hidden === b.hidden &&
    Boolean(a.minimized) === Boolean(b.minimized) &&
    Boolean(a.maximized) === Boolean(b.maximized) &&
    sameGeometry(a.restore, b.restore)
  );
}

// The entries of `current` that differ from `previous`, plus the ids
// `previous` had that `current` no longer does (KAN-183).
export function diffLayout(
  previous: LayoutMap,
  current: LayoutMap,
): LayoutDiff {
  const patch: LayoutMap = {};
  for (const [id, window] of Object.entries(current)) {
    if (!sameWindowLayout(previous[id], window)) {
      patch[id] = window;
    }
  }

  const removedWindowIds = Object.keys(previous).filter(
    (id) => !(id in current),
  );

  return { patch, removedWindowIds };
}
