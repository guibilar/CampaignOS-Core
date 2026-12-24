import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation } from "urql";

import { LogoutDocument } from "../gql/graphql";
import { useAllEntities } from "./useAllEntities";
import type { CampaignRole } from "../gql/graphql";
import { canAuthorNotes, isWritingRole } from "./useCampaignRole";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { visibleWindowCatalog } from "../lib/windowCatalog";
import { groupByType } from "../lib/entityGroups";
import { scoreMatch } from "../lib/commandScore";
import { formatGraphQLError } from "../lib/graphqlError";
import { LOGOUT_FAILED_MESSAGE, logoutAndReset } from "../lib/logout";
import { leaveBackGuard } from "../lib/mobileBackGuard";
import { LayoutPresetsWindow } from "../components/LayoutPresetsWindow";
import { useOpenEntityWindow } from "./useOpenEntityWindow";
import { useQuickCreateWindows } from "./useQuickCreateWindows";
import type { EntitySummary } from "../components/EntityWindow";

// Contains a colon, so the shell treats it as a dynamic window; no restorer
// is registered for it, so it isn't rebuilt on reload — it holds draft text
// in the same way the *-form windows do. See dynamicWindowRegistry.
const LAYOUT_PRESETS_WINDOW_ID = "layout-presets:main";

export interface UseStartMenuContentOptions {
  campaignId: string;
  role?: CampaignRole;
  disabledWindows?: string[];
  isMobile?: boolean;
  // Called after any action that opens/applies something — StartMenu uses
  // this to close its popover chrome; a persistent surface (MobileHome) has
  // nothing to close and omits it.
  onAction?: () => void;
  // Whether a window holds unsaved work. Dashboard and Account leave the
  // campaign route, which unmounts every window — on mobile that includes a
  // draft kept alive behind Home — so both ask first while this is true.
  hasUnsavedChanges?: boolean;
}

// Same wording as the mobile shell's leave-by-Back prompt (MobileDesktop).
export const LEAVE_CAMPAIGN_CONFIRM =
  "Leave this campaign? Unsaved changes will be lost.";

// The data half of the start menu: search/scoring, the entities query,
// quick-create, recents, presets, collapse state, and the action handlers.
// Extracted so both StartMenu's popover chrome (desktop) and MobileHome's
// full-screen chrome (mobile) drive the exact same logic instead of two
// copies drifting apart.
export function useStartMenuContent({
  campaignId,
  role,
  disabledWindows = [],
  isMobile = false,
  onAction,
  hasUnsavedChanges = false,
}: UseStartMenuContentOptions) {
  const {
    layout,
    toggle,
    restoreWindow,
    bringToFront,
    focusWindow,
    recentIds,
    presets,
    applyPreset,
    openWindow,
    closeWindow,
  } = useDesktopWindows();
  const [query, setQuery] = useState("");
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(
    () => new Set(),
  );

  const navigate = useNavigate();
  const [, logout] = useMutation(LogoutDocument);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const openEntityWindow = useOpenEntityWindow(campaignId);
  const [{ data, fetching, error }, reexecuteEntities] = useAllEntities({
    campaignId,
  });
  const { openCreateEntityWindow, openCreateNoteWindow } =
    useQuickCreateWindows(campaignId, {
      onEntityCreated: () =>
        reexecuteEntities({ requestPolicy: "network-only" }),
    });

  const catalog = useMemo(
    () => visibleWindowCatalog(role, disabledWindows, isMobile),
    [role, disabledWindows, isMobile],
  );
  const entities: EntitySummary[] = useMemo(() => data?.entities ?? [], [data]);
  const isWriter = isWritingRole(role);
  // Notes are CREATE_NOTE, which Players hold too (requireNoteCreator), so
  // "New Note" is not a writer action — and it is gone with the feature when
  // the campaign has switched notes off, or the quick action is a back door
  // into a disabled window.
  const canCreateNote =
    canAuthorNotes(role) && !disabledWindows.includes("notes");
  const presetNames = Object.keys(presets);

  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery.length > 0;

  const windowMatches = useMemo(
    () =>
      catalog.filter(
        (entry) => !isSearching || scoreMatch(trimmedQuery, entry.title) >= 0,
      ),
    [catalog, isSearching, trimmedQuery],
  );
  // Capped only while searching, where the list is a ranked shortlist. The
  // browse list is the campaign's whole roster grouped by type — capping it
  // too hid every entity past the twentieth from the menu and the mobile home.
  const entityMatches = useMemo(
    () =>
      isSearching
        ? entities
            .map((entity) => ({
              entity,
              score: scoreMatch(trimmedQuery, entity.name),
            }))
            .filter((row) => row.score >= 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 20)
            .map((row) => row.entity)
        : entities,
    [entities, isSearching, trimmedQuery],
  );
  const recentEntities = useMemo(
    () =>
      recentIds
        .map((id) => entities.find((entity) => entity.id === id))
        .filter((entity): entity is EntitySummary => Boolean(entity))
        .slice(0, 5),
    [recentIds, entities],
  );
  const groupedEntities = useMemo(
    () => groupByType(entityMatches),
    [entityMatches],
  );

  function toggleTypeCollapsed(type: string) {
    setCollapsedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  }

  function openWindowById(id: string) {
    const window = layout[id];
    if (!window || window.hidden) {
      toggle(id);
    } else {
      // Already open: a restore or a raise, then focus moved into it the way
      // DesktopIcons does — a raise only changes z, so focus otherwise stayed
      // behind in the window that was in front, and the next Escape closed
      // that one instead.
      if (window.minimized) {
        restoreWindow(id);
      } else {
        bringToFront(id);
      }
      focusWindow(id);
    }
    onAction?.();
  }

  function openEntity(entity: EntitySummary) {
    openEntityWindow(entity);
    onAction?.();
  }

  // Opens the manage-layouts window rather than prompting for a name inline:
  // saving, renaming, deleting and overwrite confirmation all live there now.
  // Kept as `handleSavePreset` because both start-menu chromes already wire
  // their "Save current layout…" item to it.
  function handleSavePreset() {
    openWindow({
      id: LAYOUT_PRESETS_WINDOW_ID,
      title: "Layouts",
      render: () => (
        <LayoutPresetsWindow
          onClose={() => closeWindow(LAYOUT_PRESETS_WINDOW_ID)}
        />
      ),
      x: 160,
      y: 120,
      width: 380,
      height: 360,
    });
    onAction?.();
  }

  function handleApplyPreset(name: string) {
    applyPreset(name);
    onAction?.();
  }

  function handleQuickCreateEntity() {
    openCreateEntityWindow();
    onAction?.();
  }

  function handleQuickCreateNote() {
    openCreateNoteWindow(isWriter ? {} : { visibility: "PRIVATE" });
    onAction?.();
  }

  // Leaving the campaign route. Steps off the mobile shell's Back guard
  // first (a no-op when none is armed, as on desktop): pushing over it would
  // leave the guard entry between the campaign and the new page, so Back from
  // there landed on the guard instead of the campaign.
  function leaveCampaign(to: string) {
    if (hasUnsavedChanges && !window.confirm(LEAVE_CAMPAIGN_CONFIRM)) {
      return;
    }
    onAction?.();
    leaveBackGuard(() => navigate(to));
  }

  function handleDashboard() {
    leaveCampaign("/dashboard");
  }

  function handleAccount() {
    leaveCampaign("/account");
  }

  // onAction runs only once the logout succeeded: a failed one leaves the
  // user signed in, and closing the start menu would hide the error saying so.
  async function handleLogout() {
    setLogoutError(null);
    if (await logoutAndReset(() => logout({}))) {
      onAction?.();
    } else {
      setLogoutError(LOGOUT_FAILED_MESSAGE);
    }
  }

  return {
    query,
    setQuery,
    isSearching,
    catalog,
    layout,
    windowMatches,
    entityMatches,
    recentEntities,
    groupedEntities,
    collapsedTypes,
    toggleTypeCollapsed,
    isWriter,
    canCreateNote,
    presetNames,
    // Only the first load: with cache-and-network every background refresh
    // (a live ping, a reconnect) sets `fetching` while the rows are still
    // on screen, and "Loading entities…" above a populated list is noise.
    fetching: fetching && !data,
    error: error
      ? (formatGraphQLError(error) ?? "Unable to load entities.")
      : null,
    openWindowById,
    openEntity,
    handleSavePreset,
    handleApplyPreset,
    handleQuickCreateEntity,
    handleQuickCreateNote,
    handleDashboard,
    handleAccount,
    handleLogout,
    logoutError,
  };
}
