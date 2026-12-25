import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState, Tabs } from "@campaignos/ui";
import type { TabItem } from "@campaignos/ui";

import { useCampaignRole } from "../hooks/useCampaignRole";
import { useCampaignContext } from "../lib/CampaignContext";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { findEntityExtension } from "../lib/pluginUI";
import {
  useWindowChromeSync,
  useWindowUnsavedChanges,
} from "../lib/WindowChromeContext";
import { EntityTitleBarAction } from "./entityWindow/EntityTitleBarAction";
import { MapAppearancesTab } from "./entityWindow/MapAppearancesTab";
import { NotesTab } from "./entityWindow/NotesTab";
import { OverviewTab } from "./entityWindow/OverviewTab";
import { RelationshipsTab } from "./entityWindow/RelationshipsTab";
import { RollsTab } from "./entityWindow/RollsTab";
import { SettingsTab } from "./entityWindow/SettingsTab";
import { TimelineTab } from "./entityWindow/TimelineTab";
import { useEntityDetails } from "./entityWindow/useEntityDetails";
import type { TabChromeSync } from "./entityWindow/tabChromeSync";
import type { EntitySummary, TabId } from "./entityWindow/types";
import styles from "./EntityWindow.module.css";

// Re-exported so the ~10 call sites that construct an EntitySummary (the
// start menu, the relationship graph, MapsWindow…) keep importing it from
// the window they hand it to, rather than reaching into entityWindow/.
export type { EntitySummary } from "./entityWindow/types";

export interface EntityWindowProps {
  entity: EntitySummary;
  campaignId: string;
  /**
   * Set when a Storyteller force-opened this window on a player's screen.
   * That push deliberately bypasses the visibility filter — the payload
   * carries an entity the player could not otherwise read — so the window's
   * own re-read is *expected* to be refused, and must not be mistaken for the
   * entity having been deleted or hidden mid-view. It used to be: the pushed
   * Storyteller-only NPC painted for one frame and then the window's first
   * read came back refused and replaced it with "This entity is no longer
   * available", which made the feature's headline case unusable.
   *
   * The API answers a hidden entity with NOT_FOUND, exactly as it answers a
   * deleted one (so a read cannot probe what exists), which means this window
   * cannot tell the two apart and keeps the pushed snapshot either way. A
   * revealed window over an entity deleted since is stale until closed —
   * the lesser failure, and the player can close it.
   */
  revealed?: boolean;
}

// A plugin-contributed character sheet (KAN-193) renders as part of
// Overview itself, not a separate tab — see OverviewTab. Keeping stats and
// the portrait/description/visibility that describe the same entity in one
// scroll avoids flipping tabs constantly during actual play.
function buildTabs(hasSettingsTab: boolean, mapsEnabled: boolean): TabItem[] {
  const tabs: TabItem[] = [{ id: "overview", label: "Overview" }];
  if (hasSettingsTab) {
    tabs.push({ id: "settings", label: "Settings" });
  }
  // The cross-link tabs stay in a fixed order and are always present, even
  // when empty — a tab that appears only once it has content moves every
  // other tab under the cursor as data loads.
  tabs.push(
    { id: "relationships", label: "Relationships" },
    { id: "notes", label: "Notes" },
    { id: "timeline", label: "Timeline" },
    { id: "rolls", label: "Rolls" },
  );
  // The one cross-link that leads into a feature an Owner can switch off: a
  // pin clicked here opens the Maps window, which the desktop never draws
  // while "maps" is disabled — so the click marked an invisible window open
  // and "in front" instead of showing anything.
  if (mapsEnabled) {
    tabs.push({ id: "maps", label: "Maps" });
  }
  return tabs;
}

export function EntityWindow({
  entity: snapshot,
  campaignId,
  revealed = false,
}: EntityWindowProps) {
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const { systemId, disabledWindows } = useCampaignContext();
  const mapsEnabled = !disabledWindows.includes("maps");
  const { members, isWriter, currentUserId, myRole, requireSheetApproval } =
    useCampaignRole(campaignId);
  const {
    details,
    fetching,
    error,
    missing: unreadable,
    refresh,
  } = useEntityDetails(snapshot.id);
  // A revealed window keeps showing what it was pushed when the read is
  // refused.
  const keepRevealedSnapshot = revealed && unreadable;
  const missing = unreadable && !keepRevealedSnapshot;
  // The prop is whatever its opener had to hand when the window opened, and
  // nothing ever replaces it — live refresh and the titlebar's refresh only
  // re-read `details`. So every tab is fed the snapshot overlaid with the
  // live read instead: before, Overview kept showing (and seeding its editors
  // from) a description someone else had since changed, a type change left
  // the old type's sheet on screen, and Settings showed a PC as an NPC
  // whenever its opener's summary carried no isPlayerCharacter. Keyed on the
  // fields' values rather than on `details` itself, which is a new object on
  // every re-read — the tabs resync local state when this changes, and a
  // no-op refresh must not reset a half-typed type field in Settings.
  // JSON drops a field the read left undefined, so only what the read
  // actually carried overrides the snapshot; an explicit null still clears.
  //
  // The snapshot itself is keyed the same way: EntityWindowById hands over
  // its own query's row, which is a new object on every one of its re-reads
  // too, and an identity change here resets every tab's local state.
  const snapshotKey = JSON.stringify(snapshot);
  const liveKey = details
    ? JSON.stringify({
        name: details.name,
        type: details.type,
        category: details.category,
        description: details.description,
        image: details.image,
        color: details.color,
        visibility: details.visibility,
        hiddenFromGraph: details.hiddenFromGraph,
        isPlayerCharacter: details.isPlayerCharacter,
        ownerUserId: details.ownerUserId,
      })
    : "";
  const entity = useMemo<EntitySummary>(
    () => ({
      ...(JSON.parse(snapshotKey) as EntitySummary),
      ...(liveKey ? (JSON.parse(liveKey) as Partial<EntitySummary>) : {}),
    }),
    [snapshotKey, liveKey],
  );
  // The owning player of a Player Character gets a writer-adjacent slice:
  // edit the sheet, description and portrait of their own PC (KAN-120's
  // "future permission ticket"). Derived from the window's own details read
  // — the EntitySummary prop doesn't reliably carry ownership. Only while
  // the owner is still a PLAYER, matching the server's canActAsCharacterOwner:
  // an owner demoted to OBSERVER keeps the link but not the edit rights, and
  // offering the controls anyway just produced refused saves.
  const isPcOwner = Boolean(
    myRole === "PLAYER" &&
    details?.isPlayerCharacter &&
    details.ownerUserId != null &&
    details.ownerUserId === currentUserId,
  );
  // Registered here rather than per-tab: the titlebar's refresh button used
  // to appear and vanish as the user switched tabs, because only
  // Relationships, Notes and the character sheet ever registered one. The
  // active tab reports its own query up through reportTabChrome so both are
  // covered by the chrome's single slot — see tabChromeSync.
  // The callback goes in a ref and only the boolean goes in state: a tab
  // re-reports whenever its refetch closure changes identity, and storing
  // that in state would re-render the tab, which re-reports, and so on.
  // Setting the same boolean twice is a no-op for React, so this settles.
  const tabChromeRef = useRef<TabChromeSync | null>(null);
  const [tabFetching, setTabFetching] = useState(false);
  const reportTabChrome = useCallback((sync: TabChromeSync | null) => {
    tabChromeRef.current = sync;
    setTabFetching(sync?.fetching ?? false);
  }, []);
  const refreshAll = useCallback(() => {
    refresh();
    tabChromeRef.current?.refresh();
  }, [refresh]);
  // Narrowed to this entity — the row itself, its portrait, its sheet.
  useLiveRefresh(["ENTITY"], refreshAll, { id: entity.id });
  // Deliberately NOT narrowed. The id on each of these belongs to the other end
  // of the association — a relationship's is the edge's, a backlink's is the
  // note's, a timeline appearance's is the event's, a map appearance's is the
  // map's — so none of them can be matched against this entity, and every one
  // of them is rendered by a tab of this window. Re-reading on any of them is
  // the cost of the tabs being right.
  //
  // EVENT and MAP were missing, so TimelineTab and MapAppearancesTab were the
  // two tabs here that never updated: an event this entity was attached to, or
  // a marker placed for it, showed up only when someone pressed refresh.
  useLiveRefresh(["RELATIONSHIP", "NOTE", "EVENT", "MAP"], refreshAll);
  // Only the first read blocks the window: every unrelated campaign ping
  // re-reads `details` in the background, and raising the blocking overlay
  // for each of those swallowed clicks mid-edit.
  useWindowChromeSync((fetching && !details) || tabFetching, refreshAll);
  const hasSettingsTab = isWriter;
  const hasCharacterSheet = Boolean(findEntityExtension(entity.type, systemId));
  const tabs = buildTabs(hasSettingsTab, mapsEnabled);
  const resolvedTab =
    (activeTab === "settings" && !hasSettingsTab) ||
    (activeTab === "maps" && !mapsEnabled)
      ? "overview"
      : activeTab;

  // Lifted up here (not owned by CharacterSheetSection, several components
  // down inside OverviewTab) because useWindowTitleBarAction is a single
  // window-chrome slot registered once from the window's top-level
  // component (see entityWindow/EntityTitleBarAction) — a second independent call
  // to it from deeper in the tree would silently clobber this one instead
  // of composing with it. sheetDirty/saveHandlerRef flow down through
  // OverviewTab -> CharacterSheetSection -> the plugin Component itself
  // (via onDirtyChange/onRegisterSave, CharacterSheetSlotProps), the same
  // prop-drilling precedent campaignId already uses along that same path.
  const [sheetDirty, setSheetDirty] = useState(false);
  const [draftDirty, setDraftDirty] = useState(false);
  const saveHandlerRef = useRef<(() => Promise<void>) | null>(null);
  // Also feeds WindowChromeHost's close-confirmation guard — closing this
  // window (X button/Escape) with unsaved edits prompts instead of silently
  // discarding them. Covers both a plugin character sheet and Overview's own
  // inline name/description editors.
  // Nothing is worth guarding once the entity itself is gone.
  useWindowUnsavedChanges(!missing && (sheetDirty || draftDirty));

  // A rename has to reach the window's titlebar, which is chrome the content
  // can't touch. Driven by the live name rather than only by this viewer's
  // own save, so a rename made by someone else retitles the window too —
  // without raising it, which re-opening it under its own id would do.
  const { retitleWindow } = useDesktopWindows();
  const windowId = `entity:${entity.id}`;
  useEffect(() => {
    // Not once the entity is unreadable: the live read is gone, so `entity`
    // falls back to the snapshot the window was opened with, and retitling
    // from it put a since-replaced name back in the titlebar and taskbar.
    if (!missing) {
      retitleWindow(windowId, entity.name);
    }
  }, [retitleWindow, windowId, entity.name, missing]);
  const handleRenamed = useCallback(
    (name: string) => {
      retitleWindow(windowId, name);
    },
    [retitleWindow, windowId],
  );

  // Deleted (or hidden from this viewer) while the window was open: the
  // snapshot it was opened with would otherwise stay on screen with every
  // edit control live, each of them failing against a record that no longer
  // exists. Nothing here is worth keeping, so it isn't a dirty close either.
  if (missing) {
    return (
      <div className={styles.wrap}>
        <EmptyState>This entity is no longer available.</EmptyState>
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      {isWriter || isPcOwner ? (
        <EntityTitleBarAction
          campaignId={campaignId}
          entity={entity}
          members={members}
          isWriter={isWriter}
          hasCharacterSheet={hasCharacterSheet}
          sheetDirty={sheetDirty}
          onSaveSheet={() => saveHandlerRef.current?.() ?? Promise.resolve()}
        />
      ) : null}
      <Tabs
        items={tabs}
        activeId={resolvedTab}
        onChange={(id) => setActiveTab(id as TabId)}
      >
        {/* Always mounted, only hidden while another tab is showing: it holds
            the inline name/description drafts and the plugin sheet's, and
            unmounting it on a tab switch threw them away — and reported the
            window clean, so a close from another tab skipped the
            unsaved-changes prompt. */}
        <div hidden={resolvedTab !== "overview"}>
          <OverviewTab
            entity={entity}
            campaignId={campaignId}
            isWriter={isWriter}
            isPcOwner={isPcOwner}
            requireSheetApproval={requireSheetApproval}
            hasCharacterSheet={hasCharacterSheet}
            details={details}
            detailsFetching={fetching}
            // Only an error with nothing to show counts. A failed re-read
            // keeps the last good details (useEntityDetails), and handing the
            // error on anyway made the character sheet's gate swap a rendered
            // sheet — and the plugin's unsaved draft — for an error line.
            detailsError={keepRevealedSnapshot || details ? undefined : error}
            detailsUnreadable={keepRevealedSnapshot}
            onRefreshDetails={refresh}
            onRenamed={handleRenamed}
            onDraftDirtyChange={setDraftDirty}
            onSheetDirtyChange={setSheetDirty}
            onRegisterSheetSave={(save) => {
              saveHandlerRef.current = save;
            }}
          />
        </div>
        {resolvedTab === "settings" && hasSettingsTab ? (
          <SettingsTab
            entity={entity}
            campaignId={campaignId}
            sheetPublic={details?.sheetPublic}
            onSaved={refresh}
          />
        ) : null}
        {resolvedTab === "relationships" ? (
          <RelationshipsTab
            campaignId={campaignId}
            entity={entity}
            onReportChrome={reportTabChrome}
          />
        ) : null}
        {resolvedTab === "notes" ? (
          <NotesTab
            campaignId={campaignId}
            entity={entity}
            onReportChrome={reportTabChrome}
          />
        ) : null}
        {resolvedTab === "timeline" ? (
          <TimelineTab
            campaignId={campaignId}
            entity={entity}
            onReportChrome={reportTabChrome}
          />
        ) : null}
        {resolvedTab === "rolls" ? (
          <RollsTab
            campaignId={campaignId}
            entity={entity}
            onReportChrome={reportTabChrome}
          />
        ) : null}
        {resolvedTab === "maps" ? (
          <MapAppearancesTab
            campaignId={campaignId}
            entity={entity}
            onReportChrome={reportTabChrome}
          />
        ) : null}
      </Tabs>
    </div>
  );
}
