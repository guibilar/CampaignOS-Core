import { useCallback, useState } from "react";
import type { KeyboardEvent } from "react";

export type RovingOrientation = "horizontal" | "vertical" | "both";

export interface RovingTabIndexOptions {
  // Ids in the order they're rendered. Changing the list keeps the focused
  // item if it's still present and falls back to the first if it isn't.
  ids: string[];
  orientation?: RovingOrientation;
}

const PREVIOUS_KEYS: Record<RovingOrientation, string[]> = {
  horizontal: ["ArrowLeft"],
  vertical: ["ArrowUp"],
  both: ["ArrowLeft", "ArrowUp"],
};

const NEXT_KEYS: Record<RovingOrientation, string[]> = {
  horizontal: ["ArrowRight"],
  vertical: ["ArrowDown"],
  both: ["ArrowRight", "ArrowDown"],
};

// A composite widget — a toolbar, a grid of desktop icons — should be one stop
// in the tab order, with the arrow keys moving between its items. Without it,
// tabbing through the shell walks every open window's taskbar button and every
// desktop icon one press at a time before reaching anything else.
//
// Returns the tabIndex to put on each item plus a keydown handler for the
// container. Focus is moved by looking the element up from the container by
// `data-roving-id`, so callers don't have to keep a ref per item.
export function useRovingTabIndex({
  ids,
  orientation = "horizontal",
}: RovingTabIndexOptions) {
  const [requestedId, setRequestedId] = useState<string | null>(null);

  // A taskbar button disappears when its window closes, and the desktop icon
  // list changes with role and campaign settings. If the tab stop went with
  // it, the whole widget would drop out of the tab order — so the id is
  // resolved against the current list on every render rather than stored and
  // patched up afterwards.
  const focusedId =
    requestedId !== null && ids.includes(requestedId)
      ? requestedId
      : (ids[0] ?? null);

  const move = useCallback((container: HTMLElement, id: string) => {
    setRequestedId(id);
    container
      .querySelector<HTMLElement>(`[data-roving-id="${CSS.escape(id)}"]`)
      ?.focus();
  }, []);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (ids.length === 0) {
        return;
      }
      const container = event.currentTarget;
      const index = focusedId === null ? -1 : ids.indexOf(focusedId);
      const from = index === -1 ? 0 : index;

      if (PREVIOUS_KEYS[orientation].includes(event.key)) {
        event.preventDefault();
        move(container, ids[(from - 1 + ids.length) % ids.length]);
        return;
      }
      if (NEXT_KEYS[orientation].includes(event.key)) {
        event.preventDefault();
        move(container, ids[(from + 1) % ids.length]);
        return;
      }
      if (event.key === "Home") {
        event.preventDefault();
        move(container, ids[0]);
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        move(container, ids[ids.length - 1]);
      }
    },
    [ids, focusedId, orientation, move],
  );

  // Clicking an item makes it the tab stop, so tabbing away and back returns
  // to where the user last was rather than to the start of the list.
  const itemProps = useCallback(
    (id: string) => ({
      "data-roving-id": id,
      tabIndex: id === focusedId ? 0 : -1,
      onFocus: () => setRequestedId(id),
    }),
    [focusedId],
  );

  return { handleKeyDown, itemProps, focusedId };
}
