import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "urql";
import { Button, EmptyState, Link } from "@campaignos/ui";

import { CampaignDocument, MeDocument } from "../gql/graphql";
import { AppCommandPalette } from "../components/AppCommandPalette";
import { DesktopBoard } from "../components/DesktopBoard";
import { DiceRollFeedbackListener } from "../components/DiceRollFeedbackListener";
import { RoundClockAutoAdvance } from "../components/RoundClockAutoAdvance";
import { TimerCompletionListener } from "../components/TimerCompletionListener";
import { CampaignAccessEndedListener } from "../components/CampaignAccessEndedListener";
import type { DashboardNoticeState } from "../components/CampaignAccessEndedListener";
import { isTransientError } from "../lib/lastGoodData";
import { accessEndedNotice } from "../lib/campaignAccess";
import { leaveBackGuard } from "../lib/mobileBackGuard";
import { ForceOpenEntityListener } from "../components/ForceOpenEntityListener";
import { ForceOpenEventListener } from "../components/ForceOpenEventListener";
import { ForceSyncViewportListener } from "../components/ForceSyncViewportListener";
import { ForceOpenImageListener } from "../components/ForceOpenImageListener";
import { SoundboardWidget } from "../components/SoundboardWidget";
import type { SoundboardWidgetHandle } from "../components/SoundboardWidget";
import { TimerTrayWidget } from "../components/TimerTrayWidget";
import type {
  TimerTrayState,
  TimerTrayWidgetHandle,
} from "../components/TimerTrayWidget";
import { MobileDesktop } from "../components/MobileDesktop";
import type { MobileSheet } from "../components/MobileDesktop";
import { StartMenu } from "../components/StartMenu";
import { Taskbar } from "../components/Taskbar";
import {
  useConnectionStatus,
  useConnectionWatch,
} from "../hooks/useConnectionStatus";
import { WindowAnnouncer } from "../components/WindowAnnouncer";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useCampaignTheme } from "../hooks/useCampaignTheme";
import { useDesktopWindowsController } from "../hooks/useDesktopWindowsController";
import { useShortcutsWindow } from "../hooks/useShortcutsWindow";
import { useWindowShortcuts } from "../hooks/useWindowShortcuts";
import { useWorkspaceStateSync } from "../hooks/useWorkspaceStateSync";
import { useExplorerPreferences } from "../hooks/useExplorerPreferences";
import { ExplorerPreferencesContext } from "../lib/ExplorerPreferencesContext";
import { isWritingRole } from "../hooks/useCampaignRole";
import { resolveAvatarUrl } from "../lib/apiOrigin";
import { MOBILE_MEDIA_QUERY } from "../lib/breakpoints";
import { CampaignContext } from "../lib/CampaignContext";
import { ChatFeedContext, useChatFeedState } from "../lib/ChatFeedContext";
import {
  LiveUpdatesContext,
  useCampaignLiveUpdates,
  useLiveRefresh,
} from "../lib/LiveUpdatesContext";
import type { CampaignContextValue } from "../lib/CampaignContext";
import { DesktopWindowsContext } from "../lib/DesktopWindowsContext";
import { SearchQueryContext } from "../lib/SearchQueryContext";
import { MapFocusContext, useMapFocusState } from "../lib/MapFocusContext";
import {
  SCENARIO_HIDDEN_WINDOW_IDS,
  systemUnavailableWindowIds,
  visibleWindowCatalog,
} from "../lib/windowCatalog";
import { activeWindowId, buildTaskbarItems } from "../lib/taskbarItems";
import styles from "./CampaignDesktopPage.module.css";

// Remounts the whole desktop when the route's campaign changes. Everything
// below seeds its state lazily from `campaignId` — useDesktopLayout's
// useState initialiser reads that campaign's localStorage exactly once, and
// useDesktopWindowsController does the same for its dynamic windows — so
// without a key a navigation straight from /campaigns/A to /campaigns/B
// would reuse the component instance and leave A's windows on screen under
// B's data. Today every route into a campaign goes via /dashboard, which
// unmounts this anyway; the key is what stops that from being load-bearing.
export function CampaignDesktopPage() {
  const { id } = useParams<{ id: string }>();
  return <LiveDesktop key={id} campaignId={id ?? ""} />;
}

// The campaign's "something changed" stream, opened once for the whole desktop
// and mounted *above* it rather than inside — the shell's own queries (the
// campaign row, its theme) have to re-read on a change too, and a provider
// nested inside CampaignDesktop would be invisible to them. See
// lib/LiveUpdatesContext for what travels on it.
function LiveDesktop({ campaignId }: { campaignId: string }) {
  // Cached: the desktop below runs the same query.
  const [{ data: meData }] = useQuery({ query: MeDocument });
  const liveUpdates = useCampaignLiveUpdates(campaignId, meData?.me?.id);

  return (
    <LiveUpdatesContext.Provider value={liveUpdates}>
      <CampaignDesktop />
    </LiveUpdatesContext.Provider>
  );
}

function CampaignDesktop() {
  const { id } = useParams<{ id: string }>();
  const wantsMobile = useMediaQuery(MOBILE_MEDIA_QUERY);
  // Whether a window in the current shell holds unsaved work (reported up by
  // DesktopBoard / MobileAppScreen).
  const [hasUnsavedWindows, setHasUnsavedWindows] = useState(false);
  // The shell actually rendered. It follows the media query except while a
  // window holds unsaved work: the two shells are different component trees,
  // so swapping remounts every window and silently drops its draft — which a
  // tablet rotation mid-edit (iPad portrait gets the mobile shell, landscape
  // the desktop) used to do. The swap happens as soon as the draft is saved
  // or discarded. Adjust-during-render, same as lastIsMobile below.
  const [isMobile, setIsMobile] = useState(wantsMobile);
  if (wantsMobile !== isMobile && !hasUnsavedWindows) {
    setIsMobile(wantsMobile);
  }
  // Leaving the page (reload, closing the tab, typing a URL) would drop the
  // same drafts; the browser's own prompt is the only one allowed there.
  useEffect(() => {
    if (!hasUnsavedWindows) {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedWindows]);

  // Owned here (not inside DesktopBoard) so the taskbar and start menu —
  // siblings of DesktopBoard, not descendants — open and toggle the same
  // windows. `id` is available synchronously from the route; the campaign
  // data it names may still be loading below.
  const desktopWindows = useDesktopWindowsController(id ?? "");
  // The subscription socket's health, for the tray pill. Owned here rather than
  // in either shell because both bars render it and only one of them is mounted
  // at a time; `useConnectionWatch` is the wake-up probe, and belongs to the one
  // page where a live socket is expected at all.
  useConnectionWatch();
  const connection = useConnectionStatus();
  // The campaign's search text, shared by the ⌘K palette and the Search
  // window so "see all results" carries the query across rather than
  // reopening an empty box. Owned here because the two are siblings.
  const [searchText, setSearchText] = useState("");
  const searchQuery = useMemo(
    () => ({ query: searchText, setQuery: setSearchText }),
    [searchText],
  );
  // KAN-227: "show me on the map" — an entity's Map Appearances tab and the
  // Maps window are siblings under this same provider, same as
  // desktopWindows above.
  const mapFocus = useMapFocusState();
  const [
    { data: campaignData, fetching, error: campaignError },
    reexecuteCampaign,
  ] = useQuery({
    query: CampaignDocument,
    variables: { id: id ?? "" },
    pause: !id,
  });

  // The shell's own row, live: a Storyteller turning a window off, switching
  // combat mode or requiring sheet approval changes what every member's
  // desktop offers, and none of it should wait for a reload. Not narrowed by
  // id — the only CAMPAIGN change that can reach this campaign's stream is
  // this campaign's.
  useLiveRefresh(
    ["CAMPAIGN"],
    useCallback(
      () => reexecuteCampaign({ requestPolicy: "network-only" }),
      [reexecuteCampaign],
    ),
  );

  // KAN-142: resolves the campaign owner's default theme against this
  // member's personal override and applies both to the document; the
  // override itself rides along in the same synced workspace-state blob
  // as layout/recentIds below, rather than a separate round trip. Handed the
  // campaign's system so a plugin theme from another system never applies.
  const campaignTheme = useCampaignTheme(
    id ?? "",
    campaignData?.campaign?.systemId,
  );
  // The Explorer's view mode, sort and open folder. Owned here for the same
  // reason the theme override is: its window's content is unmounted whenever
  // the window isn't in the foreground, and it rides the same synced blob
  // rather than a round trip of its own.
  const explorerPreferences = useExplorerPreferences(id ?? "");
  // KAN-104: loads any previously-saved server state on mount and
  // debounce-syncs local changes back up — on top of, not instead of, the
  // localStorage persistence useDesktopWindowsController already does.
  useWorkspaceStateSync(id ?? "", {
    layout: desktopWindows.layout,
    recentIds: desktopWindows.recentIds,
    theme: campaignTheme.override,
    presets: desktopWindows.presets,
    preferences: explorerPreferences.preferences,
    hydrateFromServer: (
      layout,
      recentEntityIds,
      theme,
      presets,
      preferences,
    ) => {
      // Undefined fields are ones this browser holds an unsent change to.
      const applied = desktopWindows.hydrateFromServer(
        layout,
        recentEntityIds,
        presets,
      );
      if (theme !== undefined) {
        campaignTheme.hydrateFromServer(theme);
      }
      if (preferences !== undefined) {
        explorerPreferences.hydrateFromServer(preferences);
      }
      return applied;
    },
  });
  const [startOpen, setStartOpen] = useState(false);
  // KAN-206: the shortcuts panel is a tray button rather than a catalog
  // window, so it doesn't claim a desktop icon and a start-menu tile for what
  // is only a help panel.
  const shortcuts = useShortcutsWindow(desktopWindows);
  // KAN-203: the window operations that were pointer-only until now — cycle,
  // snap, maximize, minimize, close — plus a way into the start menu. Lives
  // up here rather than in DesktopBoard because it drives the start menu too,
  // and because the listener should be alive regardless of which window (if
  // any) has focus.
  // KAN-142/143's media player widget renders its collapsed tray icon
  // through Taskbar rather than as its own fixed element — this is the
  // handle/visibility pair that connects the two siblings.
  const soundboardRef = useRef<SoundboardWidgetHandle>(null);
  const [soundboardVisible, setSoundboardVisible] = useState(false);
  // Same handle/state pair for the timer pill: the widget owns the data and
  // the panel, the taskbar (or mobile status bar) owns the pill.
  const timerTrayRef = useRef<TimerTrayWidgetHandle>(null);
  const [timerTray, setTimerTray] = useState<TimerTrayState | null>(null);
  // Which mobile top sheet (dice drawer / media player / timers) is pulled
  // down. Owned here rather than in MobileDesktop because the media and
  // timer widgets are siblings of the shell, not descendants — and a single
  // value is what makes "only one sheet at a time" true by construction.
  const [mobileSheet, setMobileSheet] = useState<MobileSheet>(null);
  // Adjust-during-render rather than an effect (same pattern as
  // DiceRollsWindow's pagination reset): crossing the breakpoint
  // mid-session (tablet rotation) swaps the whole shell, and a stale value
  // here would reopen a sheet on the next flip back.
  const [lastIsMobile, setLastIsMobile] = useState(isMobile);
  if (isMobile !== lastIsMobile) {
    setLastIsMobile(isMobile);
    if (!isMobile) {
      setMobileSheet(null);
    }
  }

  const [{ data: meData }] = useQuery({ query: MeDocument });

  const currentUserId = meData?.me?.id;

  // The viewer's own role lives on the campaign's member list, so a change to
  // *their* membership — promoted, demoted — has to re-read the campaign too.
  // Otherwise a demoted Storyteller kept the writer desktop until a reload,
  // and a promoted Player never got the Storyteller windows. Narrowed to this
  // user: other members' changes don't move what this desktop offers.
  useLiveRefresh(
    ["MEMBER"],
    useCallback(
      () => reexecuteCampaign({ requestPolicy: "network-only" }),
      [reexecuteCampaign],
    ),
    { id: currentUserId ?? null },
  );

  const campaign = campaignData?.campaign;
  // An archived campaign is read-only on the server, and the dashboard no
  // longer lists it. Reaching it anyway — a bookmark, browser history, a tab
  // reopened after the archive — sends the reader home with the same notice
  // an open desktop gets when the archive happens (CampaignAccessEndedListener).
  const navigate = useNavigate();
  const archived = Boolean(campaign?.archivedAt);
  useEffect(() => {
    if (!archived) {
      return;
    }
    const state: DashboardNoticeState = {
      notice: accessEndedNotice("ARCHIVED"),
    };
    // Off the mobile Back guard first, as CampaignAccessEndedListener does:
    // replacing the guard itself would leave the campaign entry under the
    // dashboard, and every Back would land on it and redirect again.
    leaveBackGuard(() => navigate("/dashboard", { replace: true, state }));
  }, [archived, navigate]);
  const role = campaign?.members.find(
    (member) => member.userId === currentUserId,
  )?.role;
  const isScenario = campaign?.kind === "SCENARIO";
  // In a scenario workspace the player-facing windows are force-hidden on
  // top of the owner's own toggles; folding them in here (the single
  // source every shell surface reads) keeps DesktopBoard, StartMenu and
  // the mobile shells in agreement for free.
  const disabledWindows = useMemo(() => {
    const base = [
      ...(campaign?.disabledWindows ?? []),
      ...systemUnavailableWindowIds(campaign?.systemId),
    ];
    return [
      ...new Set(isScenario ? [...base, ...SCENARIO_HIDDEN_WINDOW_IDS] : base),
    ];
  }, [campaign?.disabledWindows, campaign?.systemId, isScenario]);

  // Owned here rather than inside ChatWindow: DesktopBoard unmounts a
  // minimized window's content, so a chat that held its own subscription went
  // deaf the moment it was rolled down to the taskbar. Same placement and same
  // reason as the widgets and listeners at the bottom of this file.
  const chatFeed = useChatFeedState({
    campaignId: id ?? "",
    enabled: Boolean(id) && !disabledWindows.includes("chat"),
    currentUserId,
  });

  // The one identity derivation every window reads via useCampaignContext()
  // (see lib/CampaignContext). Memoized so context consumers don't re-render
  // on every render of this page.
  const campaignContextValue = useMemo<CampaignContextValue>(
    () => ({
      campaignId: id ?? "",
      role,
      isWriter: isWritingRole(role),
      isScenario,
      disabledWindows,
      systemId: campaign?.systemId,
    }),
    [id, role, isScenario, disabledWindows, campaign?.systemId],
  );

  const { layout, dynamicWindows, minimize, restoreWindow, bringToFront } =
    desktopWindows;
  const catalog = useMemo(
    () => visibleWindowCatalog(role, disabledWindows, isMobile),
    [role, disabledWindows, isMobile],
  );
  const taskbarItems = useMemo(
    () => buildTaskbarItems({ layout, catalog, dynamicWindows }),
    [layout, catalog, dynamicWindows],
  );
  // What the shell can actually draw: a catalog window this campaign shows,
  // or a dynamic window this browser has content for. The shortcuts act only
  // on these — see WindowShortcutsOptions.canShow.
  const canShowWindow = useCallback(
    (windowId: string) =>
      catalog.some((entry) => entry.id === windowId) ||
      windowId in dynamicWindows,
    [catalog, dynamicWindows],
  );
  useWindowShortcuts(desktopWindows, {
    enabled: !isMobile,
    startOpen,
    onStartToggle: () => setStartOpen((current) => !current),
    canShow: canShowWindow,
  });
  // Covers closed windows too, which drop out of taskbarItems — the announcer
  // still has to name one when it closes.
  const windowTitles = useMemo(
    () =>
      Object.fromEntries([
        ...catalog.map((entry) => [entry.id, entry.title]),
        ...Object.entries(dynamicWindows).map(([id, entry]) => [
          id,
          entry.title,
        ]),
      ]) as Record<string, string>,
    [catalog, dynamicWindows],
  );

  // Taskbar click follows the convention every desktop shares: restore a
  // minimized window, roll down the one you're already looking at, raise
  // anything else.
  function handleTaskClick(windowId: string) {
    const window = layout[windowId];
    if (!window) {
      return;
    }
    if (window.minimized) {
      restoreWindow(windowId);
      desktopWindows.focusWindow(windowId);
      return;
    }
    if (windowId === activeWindowId({ layout, canShow: canShowWindow })) {
      minimize(windowId);
      return;
    }
    bringToFront(windowId);
    desktopWindows.focusWindow(windowId);
  }

  // Only the first load: a live CAMPAIGN ping re-runs this query
  // network-only, and urql can report fetching while still holding the
  // previous result — gating on `fetching` alone unmounted every window, the
  // taskbar and the start menu on each refetch, drafts included.
  if (fetching && !campaignData) {
    return (
      <main>
        <p>Loading campaign…</p>
      </main>
    );
  }

  // Neither shell mounts for an archived campaign: the mobile one would push
  // its Back guard before the redirect above runs (child effects first).
  if (archived) {
    return null;
  }

  // Only an answer can say the campaign isn't there. A request that failed
  // says nothing about it, so it offers a retry instead.
  if (!campaign && isTransientError(campaignError)) {
    return (
      <main>
        <EmptyState
          variant="panel"
          role="alert"
          title="Couldn't load the campaign."
          action={
            <Button
              variant="primary"
              onClick={() =>
                reexecuteCampaign({ requestPolicy: "network-only" })
              }
            >
              Try again
            </Button>
          }
        >
          Check your connection and try again.
        </EmptyState>
      </main>
    );
  }

  if (!campaign) {
    return (
      <main>
        <p>Campaign not found.</p>
        <Link as={RouterLink} to="/dashboard">
          Back to dashboard
        </Link>
      </main>
    );
  }

  return (
    <main
      className={
        isMobile ? `${styles.shell} ${styles.shellMobile}` : styles.shell
      }
    >
      <CampaignContext.Provider value={campaignContextValue}>
        <DesktopWindowsContext.Provider value={desktopWindows}>
          <MapFocusContext.Provider value={mapFocus}>
            {/* Owns the chat subscription for the whole desktop rather
            than letting ChatWindow own it — DesktopBoard unmounts a
            minimized window's content, so a chat that held its own
            stream went deaf the moment it was rolled down to the
            taskbar. Same placement and same reason as the widgets and
            listeners below. */}
            <ChatFeedContext.Provider value={chatFeed}>
              {/* The campaign's search text, shared by the ⌘K palette and
              Explorer so "see all results" carries the query across
              instead of reopening an empty box. Mounted here rather than
              inside either one because they are siblings, not nested. */}
              <SearchQueryContext.Provider value={searchQuery}>
                {/* Mounted beside the search text, and there for a sharper
                version of the same problem: the Explorer's view mode, sort
                and open folder have to survive its own window being
                unmounted, which both shells do the moment it stops being
                the foreground app. */}
                <ExplorerPreferencesContext.Provider
                  value={explorerPreferences}
                >
                  {isMobile ? (
                    <MobileDesktop
                      campaignId={campaign.id}
                      campaignName={campaign.name}
                      role={role}
                      disabledWindows={disabledWindows}
                      userDisplayName={meData?.me?.displayName}
                      userAvatarUrl={resolveAvatarUrl(meData?.me?.avatarUrl)}
                      personalThemeOverride={campaignTheme.override}
                      onPersonalThemeOverrideChange={campaignTheme.setOverride}
                      systemId={campaign?.systemId}
                      sheet={mobileSheet}
                      onSheetChange={setMobileSheet}
                      soundboardVisible={soundboardVisible}
                      onSoundboardToggle={() => setMobileSheet("soundboard")}
                      timerTray={timerTray}
                      connection={connection}
                      onTimerTrayToggle={() => setMobileSheet("timers")}
                      hasUnsavedChanges={hasUnsavedWindows}
                      onUnsavedChange={setHasUnsavedWindows}
                    />
                  ) : (
                    <>
                      <div className={styles.desk}>
                        {isScenario ? (
                          <div className={styles.scenarioBanner} role="status">
                            Scenario setup — build your prep here, then start
                            campaigns from it on the dashboard.
                          </div>
                        ) : null}
                        <DesktopBoard
                          campaignId={campaign.id}
                          role={role}
                          disabledWindows={disabledWindows}
                          onUnsavedChange={setHasUnsavedWindows}
                        />
                      </div>

                      {startOpen ? (
                        <StartMenu
                          campaignId={campaign.id}
                          campaignName={campaign.name}
                          role={role}
                          disabledWindows={disabledWindows}
                          userDisplayName={meData?.me?.displayName}
                          userAvatarUrl={resolveAvatarUrl(
                            meData?.me?.avatarUrl,
                          )}
                          hasUnsavedChanges={hasUnsavedWindows}
                          onClose={() => setStartOpen(false)}
                        />
                      ) : null}

                      <Taskbar
                        items={taskbarItems}
                        role={role}
                        startOpen={startOpen}
                        onStartToggle={() =>
                          setStartOpen((current) => !current)
                        }
                        onTaskClick={handleTaskClick}
                        onShowDesktop={desktopWindows.showDesktop}
                        personalThemeOverride={campaignTheme.override}
                        onPersonalThemeOverrideChange={
                          campaignTheme.setOverride
                        }
                        systemId={campaign?.systemId}
                        soundboardVisible={soundboardVisible}
                        onSoundboardToggle={() =>
                          soundboardRef.current?.expand()
                        }
                        timerTray={timerTray}
                        onTimerTrayToggle={() => timerTrayRef.current?.expand()}
                        shortcutsOpen={shortcuts.isOpen}
                        onShortcutsToggle={shortcuts.toggleShortcutsWindow}
                        connection={connection}
                      />
                    </>
                  )}

                  {/* KAN-204: window state changes are otherwise purely visual — this
            is the polite live region that narrates open/close/minimize/
            maximize. Outside the isMobile branch because MobileDesktop drives
            the same layout through its own recents strip. */}
                  <WindowAnnouncer layout={layout} titles={windowTitles} />

                  <AppCommandPalette
                    campaignId={campaign.id}
                    role={role}
                    onStartToggle={() => setStartOpen((current) => !current)}
                    disabledWindows={disabledWindows}
                    canShow={canShowWindow}
                  />
                  {/* KAN-133 side A: always mounted regardless of which window has
            focus, same as AppCommandPalette above — every campaign member
            needs to receive a Storyteller's force-open broadcast, not just
            whoever's looking at a particular window. */}
                  {/* Sends the reader home, saying why, when the server ends
            their access to this campaign (removed, or archived) — rather
            than leaving a desktop whose every channel just went quiet. */}
                  <CampaignAccessEndedListener campaignId={campaign.id} />
                  <ForceOpenEntityListener campaignId={campaign.id} />
                  {/* The timeline twin of the listener above, mounted here for the
            same reason. */}
                  <ForceOpenEventListener campaignId={campaign.id} />
                  {/* A Storyteller's synced map view, received here rather than
            in MapsWindow so it still lands while the map isn't showing. */}
                  <ForceSyncViewportListener
                    campaignId={campaign.id}
                    mapsEnabled={!disabledWindows.includes("maps")}
                  />
                  {/* The third: a bare image, pushed without anything that says
            which record it came from. */}
                  <ForceOpenImageListener campaignId={campaign.id} />
                  {/* KAN-195: plays the dice-roll sound for every roll in the
            campaign regardless of which window (if any) triggered it —
            same "always mounted" placement as the listener above, so a
            roll made from a character sheet is heard even when the Dice
            Rolls window itself isn't open. */}
                  <DiceRollFeedbackListener
                    campaignId={campaign.id}
                    systemId={campaign?.systemId}
                  />
                  {/* Rings the time's-up chime when a running countdown crosses
            zero. Same "always mounted" placement as the dice listener above —
            a timer the whole table is watching must ring even when the
            Timers window is closed. Detection is client-side because the
            server has no EXPIRED state; see the component's header. */}
                  <TimerCompletionListener campaignId={campaign.id} />
                  {/* Moves the combat turn on when a round clock set to
            autoAdvanceTurn reaches zero. Mounted here for the same reason as
            the listener above — a shot clock has to keep working with the
            Combat window minimized — and, like it, the detection is
            client-side because the server has no EXPIRED state. Which client
            acts is the subtle part; see the component's header. */}
                  <RoundClockAutoAdvance
                    campaignId={campaign.id}
                    systemId={campaign.systemId}
                  />
                  {/* The campaign soundscape. Mounted here, not as a windowCatalog
            entry, for exactly the reason the media player is: DesktopBoard
            unmounts a minimized window's content, which would tear down
            every audio element and cut the sound mid-scene. The DM's
            library and fader board is a separate ordinary window; this is
            the strip every role gets. */}
                  <SoundboardWidget
                    ref={soundboardRef}
                    campaignId={campaign.id}
                    role={role}
                    variant={isMobile ? "mobile" : "desktop"}
                    mobileOpen={mobileSheet === "soundboard"}
                    onMobileOpenChange={(open) =>
                      setMobileSheet((current) =>
                        open
                          ? "soundboard"
                          : current === "soundboard"
                            ? null
                            : current,
                      )
                    }
                    onTrayVisibleChange={setSoundboardVisible}
                  />
                  {/* Timers: mounted here rather than as a windowCatalog entry for the
            same reason as the media player — DesktopBoard unmounts a
            minimized window's content, and a countdown the whole table is
            watching must not disappear because one player rolled the Timers
            window down to the taskbar. */}
                  <TimerTrayWidget
                    ref={timerTrayRef}
                    campaignId={campaign.id}
                    variant={isMobile ? "mobile" : "desktop"}
                    mobileOpen={mobileSheet === "timers"}
                    onMobileOpenChange={(open) =>
                      setMobileSheet((current) =>
                        open ? "timers" : current === "timers" ? null : current,
                      )
                    }
                    onTrayChange={setTimerTray}
                  />
                </ExplorerPreferencesContext.Provider>
              </SearchQueryContext.Provider>
            </ChatFeedContext.Provider>
          </MapFocusContext.Provider>
        </DesktopWindowsContext.Provider>
      </CampaignContext.Provider>
    </main>
  );
}
