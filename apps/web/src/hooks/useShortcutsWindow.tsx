import { useCallback } from "react";

import { ShortcutsWindow } from "../components/ShortcutsWindow";
import type { DesktopWindowsApi } from "../lib/DesktopWindowsContext";

// Contains a colon, so the shell treats it as a dynamic window rather than a
// catalog one. Deliberately not in WINDOW_CATALOG: that would give it a
// desktop icon and a start-menu tile alongside the windows people actually
// work in, and a help panel shouldn't take up that room. It's reached from the
// taskbar tray and the command palette instead.
export const SHORTCUTS_WINDOW_ID = "shortcuts:main";

// Opens the keyboard-shortcuts panel, or closes it if it's already up — the
// tray button is a toggle, not a "keep opening more" button. Shared by the
// taskbar and the palette so both land on the same window.
//
// Takes the controller explicitly rather than reading DesktopWindowsContext,
// because CampaignDesktopPage calls this above the provider it renders — the
// same reason useWindowShortcuts takes it as an argument.
export function useShortcutsWindow(desktop: DesktopWindowsApi) {
  const { layout, openWindow, closeWindow } = desktop;
  const isOpen = Boolean(layout[SHORTCUTS_WINDOW_ID]);

  const toggleShortcutsWindow = useCallback(() => {
    if (layout[SHORTCUTS_WINDOW_ID]) {
      closeWindow(SHORTCUTS_WINDOW_ID);
      return;
    }
    openWindow({
      id: SHORTCUTS_WINDOW_ID,
      title: "Keyboard shortcuts",
      render: () => <ShortcutsWindow />,
      x: 300,
      y: 120,
      width: 420,
      height: 400,
    });
  }, [layout, openWindow, closeWindow]);

  return { isOpen, toggleShortcutsWindow };
}
