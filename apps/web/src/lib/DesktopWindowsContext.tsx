import { createContext, useContext } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";

import type { ArrangeMode, LayoutMap } from "../hooks/useDesktopLayout";
import type { BoardSize, SnapZone } from "./windowSnap";

export interface OpenWindowRequest {
  id: string;
  title: string;
  render: () => ReactNode;
  x: number;
  y: number;
  width: number;
  height: number;
  // By default, opening an id that is already open raises it and keeps the
  // content it has — tab, drafts and all — because the same window is
  // reachable from several openers that build its content differently (an
  // entity window from the start menu vs from a search hit), and swapping one
  // for the other remounted it. Set this when a re-open genuinely means "show
  // this other thing in that window", e.g. a replaced portrait.
  replaceContent?: boolean;
  // "if-idle": take keyboard focus on open only when nothing else has it.
  // For windows the user didn't open themselves — a Storyteller's push —
  // which otherwise pulled a player's typing out of the chat composer and
  // into the pushed window, where Enter or Space could press its first
  // button. Defaults to "steal": a window the user just opened gets focus.
  focus?: "steal" | "if-idle";
}

export interface DynamicWindowEntry {
  title: string;
  // The built element, not a function that builds one. Calling a render
  // function on every board render handed the window a brand-new element
  // tree each time, so opening or closing any one window re-rendered the
  // contents of every other open window — character sheets, note editors and
  // all — from scratch. Built once, when the window is opened (or restored),
  // and reused from then on.
  content: ReactNode;
  // See OpenWindowRequest.focus.
  focusIfIdle?: boolean;
}

// The full "desktop windows" state, owned once by CampaignDesktopPage (via
// useDesktopWindowsController) and shared with <DesktopBoard> (which renders
// windows), <Taskbar> and <StartMenu> (which open, raise and minimize them)
// — they're siblings, not ancestor/descendant, so this has to be a context
// rather than DesktopBoard-local state.
export interface DesktopWindowsApi {
  layout: LayoutMap;
  bringToFront: (id: string) => void;
  toggle: (id: string) => void;
  // Window states the taskbar and window chrome drive. `minimize` is open
  // but not drawn (distinct from `toggle`, which closes); the board's own
  // size is passed in for the ones that need it, since only the board knows
  // how big it currently is.
  minimize: (id: string) => void;
  restoreWindow: (id: string) => void;
  toggleMaximize: (id: string, board: BoardSize) => void;
  snapWindow: (id: string, zone: SnapZone, board: BoardSize) => void;
  arrange: (mode: ArrangeMode, board: BoardSize) => void;
  showDesktop: () => void;
  // Pulls stranded windows back inside the board after it resizes. Called by
  // DesktopBoard, which is the only component that measures the desk.
  clampAll: (board: BoardSize) => void;
  // DesktopBoard hands its desk element over on mount so siblings that need a
  // BoardSize — the keyboard shortcuts on CampaignDesktopPage — measure the
  // same element instead of each reaching for the DOM their own way.
  registerBoard: (el: HTMLElement | null) => void;
  getBoardSize: () => BoardSize;
  // Both return a teardown for the gesture they just started, so a caller
  // that unmounts mid-drag can drop the window-level pointer listeners
  // instead of leaving them bound to a detached element.
  startDrag: (
    id: string,
    event: ReactPointerEvent,
    boardEl: HTMLElement,
    windowEl: HTMLElement,
    onSnapZoneChange?: (zone: SnapZone | null) => void,
    onGestureEnd?: () => void,
  ) => () => void;
  startResize: (
    id: string,
    event: ReactPointerEvent,
    boardEl: HTMLElement,
    windowEl: HTMLElement,
    onGestureEnd?: () => void,
  ) => () => void;
  reset: () => void;
  dynamicWindows: Record<string, DynamicWindowEntry>;
  openWindow: (request: OpenWindowRequest) => void;
  // Renames an open dynamic window without raising it — see the controller.
  retitleWindow: (id: string, title: string) => void;
  closeWindow: (id: string) => void;
  // Closes a window the way its own X button does — through its
  // unsaved-changes confirm when it has one mounted — for closes that start
  // outside its chrome (the keyboard shortcut). Falls back to a plain close.
  requestClose: (id: string) => void;
  // A mounted window's chrome hands over its close request; returns the
  // unregister.
  registerCloseRequest: (id: string, requestClose: () => void) => () => void;
  // Moves keyboard focus into a window raised by keyboard or taskbar, which
  // bringToFront alone doesn't do.
  focusWindow: (id: string) => void;
  // Increments on each hydrateFromServer — see the controller.
  hydrationCount: number;
  // Most-recent-first entity ids opened via openWindow, capped at 10 — see
  // useRecentEntities.ts. Raw entity ids, not entity:{id} window ids.
  recentIds: string[];
  // Named, saved LayoutMap snapshots — see useDesktopLayout's savePreset for
  // the caveat on dynamic (entity:*) windows.
  presets: Record<string, LayoutMap>;
  savePreset: (name: string) => void;
  applyPreset: (name: string) => void;
  // Tells the layout which windows hold unsaved work, so applying a preset
  // keeps them open rather than unmounting the draft. Optional: only the
  // desktop board reports it.
  setWindowUnsaved?: (id: string, unsaved: boolean) => void;
  renamePreset: (from: string, to: string) => void;
  deletePreset: (name: string) => void;
  // Overwrites layout + recentIds + presets wholesale from server-fetched data
  // (KAN-104's useWorkspaceStateSync) — the frontend counterpart to KAN-103's
  // myWorkspaceState/saveWorkspaceState. `presets` arrives whole rather than
  // as a patch (KAN-205); null means the server has none saved. An undefined
  // field is left alone (this browser holds an unsent change to it). Returns
  // the layout actually applied — the server's minus windows this browser
  // can't draw — or undefined when the layout was left alone.
  hydrateFromServer: (
    layout: LayoutMap | undefined,
    recentEntityIds: string[] | undefined,
    presets: Record<string, LayoutMap> | null | undefined,
  ) => LayoutMap | undefined | void;
}

export const DesktopWindowsContext = createContext<DesktopWindowsApi | null>(
  null,
);

// The default-position stagger every dynamic-window opener applies, so
// opening several windows in a row doesn't stack them exactly on top of
// each other. openWindow itself restores the saved position instead of the
// caller's default if the window was already opened (and possibly moved)
// before, so this only matters the first time.
export function cascadeOffset(
  dynamicWindows: Record<string, DynamicWindowEntry>,
): number {
  return (Object.keys(dynamicWindows).length % 6) * 24;
}

// Lets any component under the provider (DesktopBoard, its catalog window
// content, or a sibling like the start menu) open a window for an id chosen
// at runtime, not just the static windowCatalog entries.
export function useDesktopWindows(): DesktopWindowsApi {
  const ctx = useContext(DesktopWindowsContext);
  if (!ctx) {
    throw new Error(
      "useDesktopWindows must be used within a DesktopWindowsContext.Provider",
    );
  }
  return ctx;
}
