import type { LucideIcon } from "lucide-react";

import type { LayoutMap } from "../hooks/useDesktopLayout";
import { isOnBoard } from "../hooks/useDesktopLayout";
import type { TaskbarItem } from "../components/Taskbar";
import type { WindowCatalogEntry } from "./windowCatalog";
import type { DynamicWindowEntry } from "./DesktopWindowsContext";

export interface TaskbarSource {
  layout: LayoutMap;
  catalog: WindowCatalogEntry[];
  dynamicWindows: Record<string, DynamicWindowEntry>;
}

// The focused window is simply the top of the stack, which is what
// bringToFront already maintains — there is no separate "focused id" to keep
// in sync with it. Returns null when nothing is on the board.
//
// `canShow` narrows that to windows this shell can actually draw. A layout
// can hold ids that resolve to nothing here: a dynamic window opened on
// another device arrives through the workspace sync without its content, and
// a catalog window hidden on mobile stays on the board across a breakpoint
// change. Picked as "active", either one left the mobile shell on a blank app
// screen with no way back but Home.
export function activeWindowId({
  layout,
  canShow,
}: Pick<TaskbarSource, "layout"> & { canShow?: (id: string) => boolean }) {
  return (
    Object.entries(layout)
      .filter(([id, window]) => isOnBoard(window) && (canShow?.(id) ?? true))
      .sort(([, a], [, b]) => a.z - b.z)
      .at(-1)?.[0] ?? null
  );
}

// One button per *open* window — closed catalog windows (hidden) aren't on
// the taskbar at all, minimized ones are. Catalog order first so the six
// world windows keep a stable position, then dynamic windows in the order
// they were opened, so a button doesn't jump around under the pointer.
export function buildTaskbarItems({
  layout,
  catalog,
  dynamicWindows,
}: TaskbarSource): TaskbarItem[] {
  const entries: { id: string; title: string; icon?: LucideIcon }[] = [
    ...catalog.map((entry) => ({
      id: entry.id,
      title: entry.title,
      icon: entry.icon,
    })),
    ...Object.entries(dynamicWindows).map(([id, entry]) => ({
      id,
      title: entry.title,
    })),
  ];

  // Only a window that has a button can be the active one. A layout entry
  // nothing draws (a disabled window, a dynamic window with no content in
  // this browser) used to win the z comparison, so no button showed active.
  const shown = new Set(entries.map((entry) => entry.id));
  const active = activeWindowId({ layout, canShow: (id) => shown.has(id) });

  return entries
    .filter((entry) => {
      const window = layout[entry.id];
      return Boolean(window) && !window.hidden;
    })
    .map((entry) => ({
      ...entry,
      state: layout[entry.id].minimized
        ? ("minimized" as const)
        : entry.id === active
          ? ("active" as const)
          : ("open" as const),
    }));
}
