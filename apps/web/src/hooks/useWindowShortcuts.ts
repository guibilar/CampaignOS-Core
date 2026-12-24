import { useEffect, useRef } from "react";

import { matchShortcut } from "../lib/shortcuts";
import type { ShortcutId } from "../lib/shortcuts";
import { activeWindowId } from "../lib/taskbarItems";
import { cycleTargetId } from "../lib/windowStack";
import type { DesktopWindowsApi } from "../lib/DesktopWindowsContext";

export interface WindowShortcutsOptions {
  // False on mobile, where MobileDesktop replaces the window shell entirely
  // and there's nothing for these bindings to act on.
  enabled: boolean;
  startOpen: boolean;
  onStartToggle: () => void;
  // Whether the shell can actually draw a window id — the same filter the
  // mobile shell hands activeWindowId. A layout entry for a window whose
  // feature was switched off, or one this browser has no content for, sits
  // in the z-stack too; without the filter, snap/maximize/minimize/close and
  // the cycle acted on that invisible window instead of the one on screen.
  canShow?: (id: string) => boolean;
}

// Whether a keystroke belongs to whatever the user is typing into rather than
// to the shell. Alt-modified keys mostly don't produce text, but Alt+Arrow is
// a word-wise caret move in a text field on several platforms, and hijacking
// that inside a note editor would be worse than having no shortcut at all.
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

// True while a modal overlay owns the keyboard: the command palette's panel
// carries aria-modal="true", and the shared Modal is a native <dialog> (the
// image cropper, every confirm) with no such attribute — so an open dialog
// counts too. Windows themselves are deliberately non-modal (see
// focusTrap.ts) and are marked aria-modal="false", so they don't match.
function modalOverlayOpen(): boolean {
  return document.querySelector('[aria-modal="true"], dialog[open]') !== null;
}

// Keyboard equivalents for the window operations that were pointer-only:
// dragging a title bar, double-clicking it, the title-bar buttons and the
// right-click menu.
//
// The bindings themselves live in lib/shortcuts.ts, not here — that's what
// lets the shortcuts window and the command palette list them without a
// hand-copied second definition that goes stale. This hook only says what each
// declared id *does*. The "palette" id is declared there for listing purposes
// but handled by AppCommandPalette, which owns the palette's open state.
//
// Takes the controller as an argument rather than reading it from
// DesktopWindowsContext because it's called from CampaignDesktopPage, which
// owns the controller and renders the provider — the same reason
// useWorkspaceStateSync takes its target explicitly.
export function useWindowShortcuts(
  desktop: DesktopWindowsApi,
  { enabled, startOpen, onStartToggle, canShow }: WindowShortcutsOptions,
) {
  // The handler is rebuilt whenever the layout changes — which is on every
  // window move — so it's held in a ref and the listener is registered once,
  // rather than being torn off and re-added to `window` on each drag.
  const latest = useRef({
    desktop,
    enabled,
    startOpen,
    onStartToggle,
    canShow,
  });
  useEffect(() => {
    latest.current = { desktop, enabled, startOpen, onStartToggle, canShow };
  }, [desktop, enabled, startOpen, onStartToggle, canShow]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const current = latest.current;
      if (!current.enabled) {
        return;
      }

      const shortcut = matchShortcut(event);
      // Owned by AppCommandPalette, which has the open state; listed in the
      // table only so the help surfaces can show it.
      if (!shortcut || shortcut.id === "palette") {
        return;
      }

      if (
        (current.startOpen && !shortcut.binding.worksWhenStartMenuOpen) ||
        modalOverlayOpen() ||
        isTypingTarget(event.target)
      ) {
        return;
      }

      if (
        run(
          shortcut.id,
          current.desktop,
          current.onStartToggle,
          current.canShow,
        )
      ) {
        event.preventDefault();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}

// Performs a shortcut. Returns whether anything actually happened, so an
// unhandled combination (no window on the board to act on) still reaches the
// browser instead of being silently swallowed.
//
// Exported so the command palette can run the same actions from its rows
// without a second copy of this dispatch.
export function runShortcut(
  id: ShortcutId,
  desktop: DesktopWindowsApi,
  onStartToggle: () => void,
  canShow?: (id: string) => boolean,
): boolean {
  return run(id, desktop, onStartToggle, canShow);
}

function run(
  id: ShortcutId,
  desktop: DesktopWindowsApi,
  onStartToggle: () => void,
  canShow?: (id: string) => boolean,
): boolean {
  const {
    layout,
    bringToFront,
    minimize,
    restoreWindow,
    toggle,
    requestClose,
    focusWindow,
    toggleMaximize,
    snapWindow,
    getBoardSize,
  } = desktop;

  if (id === "startMenu") {
    onStartToggle();
    return true;
  }

  // Before the active-window lookup below, like startMenu and the cycles:
  // this addresses a window by name rather than acting on whichever one has
  // focus, so it has to work when nothing is focused at all.
  //
  // Open-or-surface rather than a plain toggle — the same three cases
  // MapAppearancesTab's "show me on the map" walks. A shortcut whose label
  // says "Open chat" should not close it on the second press, least of all
  // when the reason it was pressed is a message just arrived.
  if (id === "chat") {
    // A campaign with chat switched off has no chat window to draw: opening
    // its layout entry would put an invisible window on top of the stack.
    if (canShow && !canShow("chat")) {
      return false;
    }
    const chat = layout.chat;

    if (!chat || chat.hidden) {
      toggle("chat");
    } else if (chat.minimized) {
      restoreWindow("chat");
    } else {
      bringToFront("chat");
    }
    focusWindow("chat");

    return true;
  }

  if (id === "cycleForward" || id === "cycleBackward") {
    const target = cycleTargetId(
      layout,
      id === "cycleForward" ? "forward" : "backward",
      canShow,
    );
    if (!target) {
      return false;
    }
    bringToFront(target);
    focusWindow(target);
    return true;
  }

  const target = activeWindowId({ layout, canShow });
  if (!target) {
    return false;
  }

  switch (id) {
    case "snapLeft":
      snapWindow(target, "left", getBoardSize());
      return true;
    case "snapRight":
      snapWindow(target, "right", getBoardSize());
      return true;
    case "maximize":
      toggleMaximize(target, getBoardSize());
      return true;
    case "minimize":
      minimize(target);
      return true;
    case "close":
      // Through the window's own close request, so unsaved changes get the
      // same confirm the X button and Escape give them. (Catalog vs dynamic
      // close is decided there.)
      requestClose(target);
      return true;
    default:
      return false;
  }
}
