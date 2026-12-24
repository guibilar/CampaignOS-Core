// Every keyboard shortcut the desktop shell offers, declared once.
//
// This exists because the bindings used to live only as `switch` cases and
// prose comments inside useWindowShortcuts, which made them impossible to list
// anywhere without hand-copying — and a hand-copied list goes stale the first
// time a binding changes. Same reason breakpoints.ts owns the one breakpoint
// value and WINDOW_CATALOG owns each window's icon: the hook *matches against*
// this table rather than repeating the combos, so the shortcuts window and the
// command palette can render it and cannot disagree with what actually fires.

export type ShortcutId =
  | "palette"
  | "cycleForward"
  | "cycleBackward"
  | "snapLeft"
  | "snapRight"
  | "maximize"
  | "minimize"
  | "close"
  | "startMenu"
  | "chat";

export type ShortcutGroup = "Windows" | "Navigation";

export interface ShortcutBinding {
  // Which modifiers must be held. Anything not listed must NOT be held, so
  // Alt+ArrowLeft can't also fire on Ctrl+Alt+ArrowLeft.
  alt?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  // Matched against KeyboardEvent.key first, then .code — the backquote
  // reports differently across layouts, and `code` is the stable fallback.
  key?: string;
  code?: string;
  // True for the one binding that has to keep working while the start menu is
  // open, since it's what closes it again.
  worksWhenStartMenuOpen?: boolean;
  // ⌘K on macOS, Ctrl+K everywhere else — the palette has always accepted
  // either, so the binding does too and only the *label* differs by platform.
  metaOrCtrl?: boolean;
}

export interface Shortcut {
  id: ShortcutId;
  binding: ShortcutBinding;
  label: string;
  group: ShortcutGroup;
  // What the shortcuts window and palette print. `metaOrCtrl` entries get
  // their first key substituted per platform by `shortcutKeys` below.
  keys: string[];
}

export const SHORTCUTS: Shortcut[] = [
  {
    id: "palette",
    binding: { metaOrCtrl: true, key: "k" },
    label: "Open the command palette",
    group: "Navigation",
    keys: ["Mod", "K"],
  },
  {
    id: "startMenu",
    binding: { ctrl: true, key: "Escape", worksWhenStartMenuOpen: true },
    label: "Open the start menu",
    group: "Navigation",
    keys: ["Ctrl", "Esc"],
  },
  // Ctrl+Alt rather than a bare Ctrl+C, which is copy, or Alt+C, which opens a
  // menu on Windows. Joins the Ctrl+Alt family below, and is bound by no major
  // desktop or browser — see the note there about why that matters.
  {
    id: "chat",
    binding: { ctrl: true, alt: true, key: "c" },
    label: "Open chat",
    group: "Navigation",
    keys: ["Ctrl", "Alt", "C"],
  },
  // Deliberately NOT Alt+Backquote, the obvious choice: that is literally
  // GNOME's `switch-group` binding (`<Alt>Above_Tab`) and KDE's
  // walk-through-windows-of-this-app, and a window manager grabs a key before
  // the browser sees it — preventDefault never runs, so the shortcut would
  // simply be dead on most Linux desktops. Alt+Tab, Alt+Escape and
  // Ctrl+Alt+Escape are spoken for by the same WMs. Brackets are bound by no
  // major desktop or browser, and read as previous/next.
  {
    id: "cycleForward",
    binding: { ctrl: true, alt: true, key: "]", code: "BracketRight" },
    label: "Cycle through open windows",
    group: "Windows",
    keys: ["Ctrl", "Alt", "]"],
  },
  {
    id: "cycleBackward",
    binding: { ctrl: true, alt: true, key: "[", code: "BracketLeft" },
    label: "Switch back to the previous window",
    group: "Windows",
    keys: ["Ctrl", "Alt", "["],
  },
  {
    id: "snapLeft",
    binding: { alt: true, key: "ArrowLeft" },
    label: "Snap the window to the left half",
    group: "Windows",
    keys: ["Alt", "←"],
  },
  {
    id: "snapRight",
    binding: { alt: true, key: "ArrowRight" },
    label: "Snap the window to the right half",
    group: "Windows",
    keys: ["Alt", "→"],
  },
  {
    id: "maximize",
    binding: { alt: true, key: "ArrowUp" },
    label: "Maximize or restore the window",
    group: "Windows",
    keys: ["Alt", "↑"],
  },
  {
    id: "minimize",
    binding: { alt: true, key: "ArrowDown" },
    label: "Minimize the window",
    group: "Windows",
    keys: ["Alt", "↓"],
  },
  {
    id: "close",
    // Ctrl+Alt, not plain Ctrl+W — that closes the browser tab.
    binding: { ctrl: true, alt: true, key: "w" },
    label: "Close the window",
    group: "Windows",
    keys: ["Ctrl", "Alt", "W"],
  },
];

export const SHORTCUT_GROUPS: ShortcutGroup[] = ["Windows", "Navigation"];

function isMac(): boolean {
  return /mac/i.test(
    // userAgentData is the modern spelling; platform is deprecated but is what
    // every current browser still answers to. Neither is present under Node.
    (navigator as { userAgentData?: { platform?: string } }).userAgentData
      ?.platform ??
      navigator.platform ??
      "",
  );
}

// The keys as they should be printed on this machine. Only "Mod" varies.
export function shortcutKeys(shortcut: Shortcut): string[] {
  const mod = isMac() ? "⌘" : "Ctrl";
  return shortcut.keys.map((key) => (key === "Mod" ? mod : key));
}

export function formatShortcut(shortcut: Shortcut): string {
  return shortcutKeys(shortcut).join(" + ");
}

// Which shortcut a keystroke is, if any. Modifiers are matched exactly — a
// binding that doesn't ask for Ctrl must not fire when Ctrl is held, otherwise
// Alt+ArrowLeft would swallow Ctrl+Alt+ArrowLeft.
export function matchShortcut(event: {
  key: string;
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): Shortcut | null {
  return (
    SHORTCUTS.find(({ binding }) => {
      const keyMatches =
        (binding.key !== undefined &&
          binding.key.toLowerCase() === event.key.toLowerCase()) ||
        (binding.code !== undefined && binding.code === event.code);
      if (!keyMatches) {
        return false;
      }

      if (binding.metaOrCtrl) {
        // Either modifier, but not Alt on top of it.
        return (event.metaKey || event.ctrlKey) && !event.altKey;
      }

      return (
        event.altKey === Boolean(binding.alt) &&
        event.ctrlKey === Boolean(binding.ctrl) &&
        event.shiftKey === Boolean(binding.shift) &&
        !event.metaKey
      );
    }) ?? null
  );
}
