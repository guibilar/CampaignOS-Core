import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";

import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { useEdgeSwipeBack } from "../hooks/useEdgeSwipeBack";
import { useSafeBottomLiftFix } from "../hooks/useSafeBottomLiftFix";
import {
  INTERACTIVE_SELECTOR,
  useTopSheetDrag,
} from "../hooks/useTopSheetDrag";
import { isOnBoard } from "../hooks/useDesktopLayout";
import { activeWindowId } from "../lib/taskbarItems";
import { visibleWindowCatalog } from "../lib/windowCatalog";
import type { CampaignRole } from "../gql/graphql";
import type { PersonalThemeOverride } from "../hooks/useCampaignTheme";
import { MobileAppScreen, SHELL_HEADING_ATTRIBUTE } from "./MobileAppScreen";
import { MobileDiceDrawer } from "./MobileDiceDrawer";
import { MobileHome } from "./MobileHome";
import { MobileNavBar } from "./MobileNavBar";
import { MobileRecents } from "./MobileRecents";
import { MobileStatusBar } from "./MobileStatusBar";
import type { ConnectionStatus } from "../lib/connectionStatus";
import type { TimerTrayState } from "./TimerTrayWidget";
import {
  BACK_GUARD_KEY,
  consumeSuppressedGuardPop,
  onBackGuardEntry,
  registerMobileShell,
} from "../lib/mobileBackGuard";
import styles from "./MobileDesktop.module.css";

// Which top sheet is pulled down over the shell, if any. Owned by
// CampaignDesktopPage (not here) because the media player and timer widgets
// — whose mobile faces are sheets too — are mounted outside the shell so
// their content survives shell swaps. One value means one sheet at a time
// by construction: opening the media sheet inherently closes the dice
// drawer, the way a phone's shade only ever shows one pull-down surface.
export type MobileSheet = "dice" | "soundboard" | "timers" | null;

export interface MobileDesktopProps {
  campaignId: string;
  campaignName: string;
  role?: CampaignRole;
  disabledWindows?: string[];
  userDisplayName?: string;
  userAvatarUrl?: string | null;
  personalThemeOverride?: PersonalThemeOverride | null;
  onPersonalThemeOverrideChange?: (next: PersonalThemeOverride | null) => void;
  // Forwarded straight to MobileStatusBar, same as timerTray below.
  systemId?: string | null;
  sheet: MobileSheet;
  onSheetChange: (next: MobileSheet) => void;
  soundboardVisible?: boolean;
  onSoundboardToggle?: () => void;
  // Forwarded straight to MobileStatusBar — see Taskbar for the
  // widget-owns-the-data / bar-owns-the-pill split.
  timerTray?: TimerTrayState | null;
  // Forwarded straight to MobileStatusBar, same as timerTray above.
  connection?: ConnectionStatus;
  onTimerTrayToggle?: () => void;
  // Whether an app holds unsaved work, and how MobileAppScreen reports it —
  // the state itself lives in CampaignDesktopPage (see useReportHasUnsaved).
  hasUnsavedChanges?: boolean;
  onUnsavedChange?: (hasUnsaved: boolean) => void;
}

// Ties the status bar's aria-controls to the drawer it opens.
const DRAWER_ID = "mobile-dice-drawer";

// The Dice Rolls entry in lib/windowCatalog.ts — the drawer's "open the
// full app" affordance foregrounds it.
const DICE_ROLLS_WINDOW_ID = "diceRolls";

// The Android-style mobile shell: a status bar pinned on top, one of three
// screens in the middle (home / the foreground app / recents), a
// Back-Home-Recents nav bar on the bottom, and a dice roll drawer
// (MobileDiceDrawer) that drops down over all of it when the status bar is
// tapped or dragged down. `recentsOpen` is the only UI state this owns —
// which sheet is open lives in CampaignDesktopPage (see MobileSheet), and
// which app (if any) is in the foreground is read straight from the shared
// layout, same source DesktopBoard uses.
//
// The drawer's original hold-and-swipe-down gesture was removed because it
// started at the top of the viewport with a downward drag — exactly the
// browser's native pull-to-refresh — and a missed pull reloaded the app.
// Its replacement (useTopSheetDrag) is anchored to the status bar element,
// which declares touch-action: none, so the browser never starts a native
// scroll or refresh from it; the tap/keyboard paths remain unchanged.
export function MobileDesktop({
  campaignId,
  campaignName,
  role,
  disabledWindows = [],
  userDisplayName,
  userAvatarUrl,
  personalThemeOverride,
  onPersonalThemeOverrideChange,
  systemId,
  sheet,
  onSheetChange,
  soundboardVisible,
  onSoundboardToggle,
  timerTray,
  connection,
  onTimerTrayToggle,
  hasUnsavedChanges = false,
  onUnsavedChange,
}: MobileDesktopProps) {
  const {
    layout,
    dynamicWindows,
    minimize,
    toggle,
    restoreWindow,
    bringToFront,
  } = useDesktopWindows();
  const [recentsOpen, setRecentsOpen] = useState(false);
  // Which apps hold unsaved work, reported by MobileAppScreen for Recents' ×.
  const [unsavedIds, setUnsavedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const drawerOpen = sheet === "dice";
  // Corrects index.css's static --safe-bottom-lift clamp for Chrome's
  // phantom 3-button-nav report — see the hook for why a plain CSS clamp
  // can't tell that case apart from a genuine overlay on its own.
  useSafeBottomLiftFix();

  // Must agree with MobileAppScreen on which window is in front: an id this
  // shell can't draw would otherwise select the "app" screen for an app that
  // renders nothing.
  const disabledKey = disabledWindows.join(",");
  const catalogIds = useMemo(
    () =>
      new Set(
        visibleWindowCatalog(
          role,
          disabledKey ? disabledKey.split(",") : [],
          true,
        ).map((entry) => entry.id),
      ),
    [role, disabledKey],
  );
  const activeId = activeWindowId({
    layout,
    canShow: (id) => catalogIds.has(id) || id in dynamicWindows,
  });
  const screen = recentsOpen ? "recents" : activeId ? "app" : "home";
  // The drawer is a face of the Dice Rolls app: when the campaign has it
  // switched off (or a scenario workspace hides it) there is no drawer, no
  // status-bar opener and no quick-roll strip — otherwise the drawer rolled
  // into a feature the owner disabled, and "Open Dice Rolls app" toggled a
  // window this shell can't draw into the layout.
  const diceEnabled = catalogIds.has(DICE_ROLLS_WINDOW_ID);

  // True when the event came from one of the status bar's own controls
  // rather than from the bar. The currentTarget check matters because the
  // bar is itself a [role="button"], so it matches the selector too.
  function fromOwnControl(event: MouseEvent<HTMLDivElement>) {
    const interactive = (event.target as HTMLElement).closest(
      INTERACTIVE_SELECTOR,
    );
    return interactive !== null && interactive !== event.currentTarget;
  }

  function toggleDrawer(event: MouseEvent<HTMLDivElement>) {
    if (!diceEnabled || fromOwnControl(event)) {
      return;
    }
    onSheetChange(drawerOpen ? null : "dice");
  }

  // A sheet reads as sitting on top of everything else, same as Android's
  // notification shade — Back closes it before it ever considers Recents or
  // the foreground app. Any sheet, not just the dice drawer: the media and
  // timer sheets cover the shell the same way.
  function handleBack() {
    if (sheet) {
      onSheetChange(null);
      return;
    }
    if (recentsOpen) {
      setRecentsOpen(false);
      return;
    }
    if (activeId) {
      minimize(activeId);
    }
  }

  function handleHome() {
    onSheetChange(null);
    setRecentsOpen(false);
    // Minimize every on-board window, not just the topmost — with two or
    // more windows open, minimizing only `activeId` left the next one
    // underneath still on the board, so `screen` stayed "app" and Home
    // silently needed a second tap per window instead of going home in one.
    Object.entries(layout)
      .filter(([, window]) => isOnBoard(window))
      .forEach(([id]) => minimize(id));
  }

  // Deep link from the drawer's header into the full Dice Rolls app — same
  // open-restore-raise convention as useStartMenuContent's openWindowById.
  function openDiceApp() {
    const diceWindow = layout[DICE_ROLLS_WINDOW_ID];
    if (!diceWindow || diceWindow.hidden) {
      toggle(DICE_ROLLS_WINDOW_ID);
    } else if (diceWindow.minimized) {
      restoreWindow(DICE_ROLLS_WINDOW_ID);
    } else {
      bringToFront(DICE_ROLLS_WINDOW_ID);
    }
    onSheetChange(null);
    setRecentsOpen(false);
  }

  const backEnabled = sheet !== null || recentsOpen || Boolean(activeId);

  // Dice switched off while the drawer was down: nothing renders it any more,
  // so drop the sheet rather than leave Back closing an invisible drawer.
  useEffect(() => {
    if (!diceEnabled && drawerOpen) {
      onSheetChange(null);
    }
  }, [diceEnabled, drawerOpen, onSheetChange]);

  // A window newly raised from outside the shell's own navigation — a
  // Storyteller's force-open, the command palette — has to actually show.
  // `screen` prefers Recents over the app, and a sheet covers both, so
  // without this a player sitting in Recents (or with the dice drawer down)
  // never saw what was pushed to them. "Newly raised" means the previous
  // front window is still on the board: when it was minimized or closed
  // instead (Back, a close from Recents), the next one surfacing is not news
  // and Recents/the sheet stay put.
  const previousActiveIdRef = useRef(activeId);
  useEffect(() => {
    const previous = previousActiveIdRef.current;
    previousActiveIdRef.current = activeId;
    if (!activeId || activeId === previous) {
      return;
    }
    const previousWindow = previous ? layout[previous] : undefined;
    if (previous && !(previousWindow && isOnBoard(previousWindow))) {
      return;
    }
    setRecentsOpen(false);
    if (sheet) {
      onSheetChange(null);
    }
  }, [activeId, layout, sheet, onSheetChange]);

  // The phone's own Back. Without this, Android's Back button/gesture and
  // iOS Safari's edge swipe are plain history back: they popped
  // /campaigns/:id to the dashboard, unmounting the shell and every draft
  // MobileAppScreen was keeping alive, when the user meant "close this app".
  // While there is something to go back from, one marked entry sits on top
  // of the route; popping it runs the same handleBack the nav bar does, and
  // the entry is re-pushed if there is still more to go back from. The
  // entry copies the router's own state so React Router sees no index jump.
  const handleBackRef = useRef(handleBack);
  const backEnabledRef = useRef(backEnabled);
  const hasUnsavedRef = useRef(hasUnsavedChanges);
  useEffect(() => {
    handleBackRef.current = handleBack;
    backEnabledRef.current = backEnabled;
    hasUnsavedRef.current = hasUnsavedChanges;
  });
  // Bumped on every handled pop, so the push effect re-runs even when
  // backEnabled itself didn't change (sheet → Recents → app, each one Back).
  const [backPops, setBackPops] = useState(0);
  // Whether the guard is the current entry, so a pop can tell "the user left
  // our guard" from an ordinary router navigation. Seeded from history: a
  // guard left behind by an earlier visit (back from the dashboard lands on
  // it) still counts.
  const onGuardRef = useRef(onBackGuardEntry());
  // The guard also stands while a draft is kept alive behind Home, even with
  // nothing left to go back from inside the shell: that is the Back which
  // would leave the campaign, and the pop handler below asks before it does.
  const guardWanted = backEnabled || hasUnsavedChanges;
  useEffect(() => {
    if (!guardWanted || onBackGuardEntry()) {
      return;
    }
    const routerState: unknown = window.history.state;
    window.history.pushState(
      {
        ...(typeof routerState === "object" && routerState !== null
          ? routerState
          : {}),
        [BACK_GUARD_KEY]: true,
      },
      "",
    );
    onGuardRef.current = true;
  }, [guardWanted, backPops]);
  useEffect(() => {
    function onPopState() {
      if (consumeSuppressedGuardPop()) {
        // Our own step off the guard (leaveBackGuard / shell unmount), not
        // the reader pressing Back.
        onGuardRef.current = false;
        return;
      }
      if (onBackGuardEntry()) {
        // Arrived on a guard (Forward, or a pop between two guards) — ours.
        onGuardRef.current = true;
        return;
      }
      if (!onGuardRef.current) {
        return;
      }
      onGuardRef.current = false;
      if (backEnabledRef.current) {
        handleBackRef.current();
        setBackPops((count) => count + 1);
        return;
      }
      // Nothing left inside the shell (the nav bar's Back already emptied it
      // while the guard sat there), so this Back means "leave" — carry it on
      // to the previous page, unless that would drop an unsaved draft kept
      // alive behind Home.
      if (
        hasUnsavedRef.current &&
        !window.confirm("Leave this campaign? Unsaved changes will be lost.")
      ) {
        setBackPops((count) => count + 1);
        return;
      }
      window.history.back();
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(() => registerMobileShell(), []);

  // Swipe in from the left edge for the same Back the nav bar's button
  // runs — including its sheet-then-recents-then-app precedence, since it
  // is literally the same function. Bound to the screen container rather
  // than to MobileAppScreen so the gesture also backs out of Recents. It
  // can't dismiss a sheet: the drawer and sheet panels sit outside .screen,
  // so a touch on them never reaches this handler — their backdrop tap and
  // the nav bar's Back are the ways out.
  // An app bar's Back hides the very button that had focus, which dropped
  // focus to <body> — a screen reader lost its place and the next Tab started
  // from the top of the document. Once the screen behind has rendered, focus
  // its heading instead: the next app's title, or the home screen's.
  const screenRef = useRef<HTMLDivElement>(null);
  const focusAfterAppBackRef = useRef(false);
  useEffect(() => {
    if (!focusAfterAppBackRef.current) {
      return;
    }
    focusAfterAppBackRef.current = false;
    const headings =
      screenRef.current?.querySelectorAll<HTMLElement>(
        `[${SHELL_HEADING_ATTRIBUTE}]`,
      ) ?? [];
    const target = [...headings].find(
      (heading) => heading.closest("[hidden]") === null,
    );
    target?.focus({ preventScroll: true });
  });

  const swipeBack = useEdgeSwipeBack({
    onBack: handleBack,
    enabled: backEnabled,
  });

  // Drag the status bar down to pull the dice drawer open, and drag the
  // drawer's header/handle up to push it closed — the gesture twin of the
  // tap toggle above, additive only.
  const dicePanelRef = useRef<HTMLDivElement>(null);
  const sheetDrag = useTopSheetDrag({
    open: drawerOpen,
    onOpenChange: (open) => onSheetChange(open ? "dice" : null),
    panelRef: dicePanelRef,
  });

  return (
    <div className={styles.wrap}>
      {/* The keyboard and assistive-tech way to the drawer, as a sibling of
          the status bar rather than a role="button" wrapped around it: a
          button's children are presentational, so the wrapper flattened the
          bar's own controls (theme, preset menu, timer pill, soundboard) and
          its label replaced their names. Visually hidden until focused. */}
      {diceEnabled ? (
        <button
          type="button"
          className={styles.drawerToggle}
          aria-expanded={drawerOpen}
          aria-controls={DRAWER_ID}
          onClick={() => onSheetChange(drawerOpen ? null : "dice")}
        >
          Dice Rolls
        </button>
      ) : null}
      {/* Pointer-only: tap or drag anywhere on the bar that isn't one of its
          own controls. The button above is the keyboard path. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        className={styles.statusBarHandle}
        onClick={toggleDrawer}
        data-testid="status-bar-handle"
        {...(diceEnabled ? sheetDrag.openerProps : {})}
      >
        <MobileStatusBar
          campaignId={campaignId}
          role={role}
          personalThemeOverride={personalThemeOverride}
          onPersonalThemeOverrideChange={onPersonalThemeOverrideChange}
          systemId={systemId}
          soundboardVisible={soundboardVisible}
          onSoundboardToggle={onSoundboardToggle}
          timerTray={timerTray}
          connection={connection}
          onTimerTrayToggle={onTimerTrayToggle}
        />
      </div>

      {diceEnabled ? (
        <MobileDiceDrawer
          id={DRAWER_ID}
          campaignId={campaignId}
          systemId={systemId}
          open={drawerOpen}
          onClose={() => onSheetChange(null)}
          role={role}
          onOpenApp={openDiceApp}
          panelRef={dicePanelRef}
          handleProps={sheetDrag.handleProps}
        />
      ) : null}

      <div className={styles.screen} ref={screenRef} {...swipeBack}>
        {/* Always mounted, so an app holding unsaved work survives Home and
            Recents behind them; it draws nothing visible unless the app
            screen is the one showing. */}
        <MobileAppScreen
          role={role}
          disabledWindows={disabledWindows}
          visible={screen === "app"}
          onUnsavedChange={onUnsavedChange}
          onUnsavedIdsChange={setUnsavedIds}
          onAppBack={() => {
            focusAfterAppBackRef.current = true;
          }}
        />
        {screen === "recents" ? (
          <MobileRecents
            role={role}
            disabledWindows={disabledWindows}
            unsavedIds={unsavedIds}
            onSelect={() => setRecentsOpen(false)}
          />
        ) : screen === "app" ? null : (
          <MobileHome
            campaignId={campaignId}
            campaignName={campaignName}
            role={role}
            disabledWindows={disabledWindows}
            userDisplayName={userDisplayName}
            userAvatarUrl={userAvatarUrl}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        )}
      </div>

      <MobileNavBar
        backEnabled={backEnabled}
        recentsActive={recentsOpen}
        onBack={handleBack}
        onHome={handleHome}
        onRecents={() => setRecentsOpen(true)}
      />
    </div>
  );
}
