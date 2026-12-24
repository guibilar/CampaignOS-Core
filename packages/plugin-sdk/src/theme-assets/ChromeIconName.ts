// Named chrome-level icon slots a theme can restyle — window controls and
// other desktop-chrome glyphs, not domain/character-sheet icons (those stay
// out of scope for theming; see the plan). Not a closed union, same
// reasoning as PluginUISlot: a name a theme declares that packages/ui's
// ChromeIcon lookup doesn't recognize simply never resolves to anything.
export const ChromeIconName = {
  WINDOW_MINIMIZE: "windowMinimize",
  WINDOW_MAXIMIZE: "windowMaximize",
  WINDOW_CLOSE: "windowClose",
  WINDOW_REFRESH: "windowRefresh",
  WINDOW_COPY: "windowCopy",
} as const;

export type ChromeIconName =
  (typeof ChromeIconName)[keyof typeof ChromeIconName] | (string & {});
