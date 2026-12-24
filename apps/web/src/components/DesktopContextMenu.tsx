import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { OverflowMenuItem } from "@campaignos/ui";
import {
  Grid2x2,
  Layers,
  MonitorDown,
  RotateCcw,
  Shapes,
  StickyNote,
} from "lucide-react";

import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { canAuthorNotes, isWritingRole } from "../hooks/useCampaignRole";
import { useQuickCreateWindows } from "../hooks/useQuickCreateWindows";
import type { CampaignRole } from "../gql/graphql";
import { placeOnAxis } from "../lib/menuPlacement";
import styles from "./DesktopContextMenu.module.css";

export interface DesktopContextMenuProps {
  boardRef: RefObject<HTMLDivElement | null>;
  campaignId: string;
  role?: CampaignRole;
  // The campaign's switched-off features; "New note" goes with "notes".
  disabledWindows?: readonly string[];
}

interface MenuPosition {
  x: number;
  y: number;
}

// Right-click menu for the desk itself — window arrangement plus the two
// create actions. Right-clicking inside a window is left to the browser, the
// same way a real desktop leaves an application's own context menu alone.
export function DesktopContextMenu({
  boardRef,
  campaignId,
  role,
  disabledWindows = [],
}: DesktopContextMenuProps) {
  const { arrange, showDesktop, reset, getBoardSize } = useDesktopWindows();
  const { openCreateEntityWindow, openCreateNoteWindow } =
    useQuickCreateWindows(campaignId);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const isWriter = isWritingRole(role);
  // CREATE_NOTE, not a writer action: Players author notes too.
  const canCreateNote =
    canAuthorNotes(role) && !disabledWindows.includes("notes");

  useEffect(() => {
    const board = boardRef.current;
    if (!board) {
      return;
    }

    function handleContextMenu(event: MouseEvent) {
      const target = event.target as HTMLElement;
      if (target.closest("[data-window]")) {
        return;
      }
      event.preventDefault();
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      setPosition({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    }

    board.addEventListener("contextmenu", handleContextMenu);
    return () => board.removeEventListener("contextmenu", handleContextMenu);
  }, [boardRef]);

  // The menu opens at the click point, but the board clips its overflow, so
  // a right-click near the bottom or right edge (just above the taskbar)
  // cut "Show desktop" and "Reset layout" off. Measured before paint: flip
  // to the other side of the pointer when it won't fit, then clamp inside.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const board = boardRef.current;
    if (!position || !menu || !board) {
      return;
    }
    menu.style.left = `${placeOnAxis(position.x, menu.offsetWidth, board.clientWidth)}px`;
    menu.style.top = `${placeOnAxis(position.y, menu.offsetHeight, board.clientHeight)}px`;
  }, [position, boardRef]);

  useEffect(() => {
    if (!position) {
      return;
    }
    const close = (event: PointerEvent) => {
      // A pointerdown on the menu itself is the user picking an item; closing
      // here would unmount the button before its click ever landed.
      if (menuRef.current?.contains(event.target as Node)) {
        return;
      }
      setPosition(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPosition(null);
      }
    };
    // Opening with the keyboard (or with the pointer, then reaching for the
    // arrows) has to land somewhere: without this the menu opens with focus
    // still out on the desk and the arrow keys below have no starting point.
    menuRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]')
      ?.focus({ preventScroll: true });

    // Capture, so a click landing on a window — whose own handlers may stop
    // propagation — still dismisses the menu.
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [position]);

  if (!position) {
    return null;
  }

  function run(action: () => void) {
    setPosition(null);
    action();
  }

  // role="menu" promises arrow-key navigation; without this the menu
  // announced as one and then behaved like a plain stack of buttons. Items
  // are read out of the DOM rather than tracked in state because which ones
  // exist depends on role, and they're all rendered inline right below.
  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    );
    if (items.length === 0) {
      return;
    }
    const from = items.indexOf(document.activeElement as HTMLElement);

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        items[(from + 1) % items.length].focus();
        return;
      case "ArrowUp":
        event.preventDefault();
        items[(from - 1 + items.length) % items.length].focus();
        return;
      case "Home":
        event.preventDefault();
        items[0].focus();
        return;
      case "End":
        event.preventDefault();
        items[items.length - 1].focus();
        return;
      default:
    }
  }

  return (
    <div
      className={styles.menu}
      ref={menuRef}
      role="menu"
      aria-label="Desktop"
      // Programmatically focusable, as the menu role requires. Focus lands
      // on the first menuitem when the menu opens (see the effect above);
      // this makes the container itself a valid landing spot too rather
      // than an interactive role nothing can focus.
      tabIndex={-1}
      style={{ left: position.x, top: position.y }}
      onKeyDown={handleKeyDown}
    >
      {canCreateNote || isWriter ? (
        <>
          {canCreateNote ? (
            <OverflowMenuItem
              icon={StickyNote}
              onClick={() =>
                run(() =>
                  openCreateNoteWindow(
                    isWriter ? {} : { visibility: "PRIVATE" },
                  ),
                )
              }
            >
              New note
            </OverflowMenuItem>
          ) : null}
          {isWriter ? (
            <OverflowMenuItem
              icon={Shapes}
              onClick={() => run(() => openCreateEntityWindow())}
            >
              New entity
            </OverflowMenuItem>
          ) : null}
          <hr />
        </>
      ) : null}

      <OverflowMenuItem
        icon={Grid2x2}
        onClick={() => run(() => arrange("tile", getBoardSize()))}
      >
        Tile windows
      </OverflowMenuItem>
      <OverflowMenuItem
        icon={Layers}
        onClick={() => run(() => arrange("cascade", getBoardSize()))}
      >
        Cascade windows
      </OverflowMenuItem>
      <OverflowMenuItem icon={MonitorDown} onClick={() => run(showDesktop)}>
        Show desktop
      </OverflowMenuItem>
      <hr />
      <OverflowMenuItem icon={RotateCcw} onClick={() => run(reset)}>
        Reset layout
      </OverflowMenuItem>
    </div>
  );
}
