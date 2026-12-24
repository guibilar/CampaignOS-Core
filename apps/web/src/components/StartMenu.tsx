import { useEffect, useRef } from "react";
import {
  EmptyState,
  FormError,
  Icon,
  IconButton,
  SearchInput,
  UserAvatar,
  useFocusTrap,
} from "@campaignos/ui";

import { EntityBrowserSections } from "./EntityBrowserSections";
import { LayoutPresetList } from "./LayoutPresetList";
import { QuickCreateActions } from "./QuickCreateActions";
import { SectionLabel } from "./SectionLabel";
import { LayoutDashboard, LogOut, UserCog } from "lucide-react";

import type { CampaignRole } from "../gql/graphql";
import { useStartMenuContent } from "../hooks/useStartMenuContent";
import { useWindowBadges } from "../hooks/useWindowBadges";
import { WindowBadge } from "./WindowBadge";
import styles from "./StartMenu.module.css";

export interface StartMenuProps {
  campaignId: string;
  campaignName: string;
  role?: CampaignRole;
  disabledWindows?: string[];
  userDisplayName?: string;
  userAvatarUrl?: string | null;
  // Whether a window holds unsaved work — Dashboard and Account confirm
  // before leaving the campaign (and dropping it) while it does.
  hasUnsavedChanges?: boolean;
  onClose: () => void;
}

// Navigation for the whole campaign desktop: the windows you can open, the
// entities in this campaign, what you opened recently, the create actions,
// and your saved layouts. Its search box is deliberately a shallow filter
// over what the menu already shows — the ⌘K command palette
// (AppCommandPalette) is still the deep search across notes and sessions.
// The data behind all of this lives in useStartMenuContent, shared with
// MobileHome's full-screen version of the same navigation.
export function StartMenu({
  campaignId,
  campaignName,
  role,
  disabledWindows = [],
  userDisplayName,
  userAvatarUrl,
  hasUnsavedChanges = false,
  onClose,
}: StartMenuProps) {
  const badges = useWindowBadges();
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const {
    query,
    setQuery,
    isSearching,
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
    fetching,
    error,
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
  } = useStartMenuContent({
    campaignId,
    role,
    disabledWindows,
    onAction: onClose,
    hasUnsavedChanges,
  });

  // Escape, Tab wrapping, focus-into-the-panel on open and focus-back-to-the-
  // start-button on close all come from the shared trap. This used to be a
  // second hand-rolled implementation, and the two had already drifted — the
  // copy here treated neither <select> nor <textarea> as focusable, so a Tab
  // could land outside the menu on any section that grew one. The panel is
  // mounted only while open (CampaignDesktopPage renders it conditionally),
  // so mount/unmount is exactly open/close and the search box always starts
  // empty. It's the first focusable element in the panel, which is what the
  // trap focuses on the way in.
  const handleKeyDown = useFocusTrap(panelRef, onClose);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement;
      // The start button toggles the menu itself; closing here too would
      // close and immediately reopen it.
      if (
        panelRef.current?.contains(target) ||
        target.closest("[data-start]")
      ) {
        return;
      }
      onClose();
    }

    // Not part of the shared trap, which only governs keyboard focus —
    // clicking the desk behind the menu still has to dismiss it. Capture
    // phase, as OverflowMenu and DesktopContextMenu do: those triggers stop
    // propagation, so a bubbling listener never heard a click on a window's
    // "more" button and left the start menu open over the new menu.
    window.addEventListener("pointerdown", handlePointerDown, true);
    return () =>
      window.removeEventListener("pointerdown", handlePointerDown, true);
  }, [onClose]);

  return (
    // A dialog container handling Escape/arrow keys is the dialog pattern,
    // not a non-interactive element being made clickable — focus lives on
    // the search field and menu items inside.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      className={styles.panel}
      ref={panelRef}
      role="dialog"
      aria-label="Start menu"
      onKeyDown={handleKeyDown}
    >
      <div className={styles.header}>
        <h2 className={styles.campaign}>{campaignName}</h2>
        <SearchInput
          ref={searchRef}
          placeholder="Search windows and entities…"
          aria-label="Search windows and entities"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      <div className={styles.scroll}>
        {!isSearching && (isWriter || canCreateNote) ? (
          <QuickCreateActions
            onCreateEntity={isWriter ? handleQuickCreateEntity : undefined}
            onCreateNote={canCreateNote ? handleQuickCreateNote : undefined}
          />
        ) : null}

        <SectionLabel>{isSearching ? "Windows" : "World"}</SectionLabel>
        {windowMatches.length === 0 ? (
          <EmptyState>No matching windows.</EmptyState>
        ) : (
          <div className={styles.windowGrid}>
            {windowMatches.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={styles.windowTile}
                data-open={!layout[entry.id]?.hidden}
                onClick={() => openWindowById(entry.id)}
              >
                <Icon icon={entry.icon} size={20} aria-hidden="true" />
                <span>{entry.title}</span>
                <WindowBadge badge={badges[entry.id]} noun="messages" />
              </button>
            ))}
          </div>
        )}

        <EntityBrowserSections
          isSearching={isSearching}
          fetching={fetching}
          error={error}
          recentEntities={recentEntities}
          entityMatches={entityMatches}
          groupedEntities={groupedEntities}
          collapsedTypes={collapsedTypes}
          toggleTypeCollapsed={toggleTypeCollapsed}
          openEntity={openEntity}
        />

        {!isSearching ? (
          <LayoutPresetList
            presetNames={presetNames}
            onApply={handleApplyPreset}
            onSave={handleSavePreset}
          />
        ) : null}
      </div>

      <div className={styles.footer}>
        <span className={styles.who}>
          <UserAvatar
            displayName={userDisplayName ?? "?"}
            avatarUrl={userAvatarUrl}
            size={20}
          />
          {userDisplayName ?? "Signed in"}
        </span>
        <div className={styles.footerActions}>
          <IconButton
            icon={UserCog}
            label="Account"
            variant="ghost"
            size={16}
            onClick={handleAccount}
          />
          <IconButton
            icon={LayoutDashboard}
            label="Dashboard"
            variant="ghost"
            size={16}
            onClick={handleDashboard}
          />
          <IconButton
            icon={LogOut}
            label="Log out"
            variant="ghost"
            size={16}
            onClick={handleLogout}
          />
        </div>
      </div>
      <FormError className={styles.logoutError}>{logoutError}</FormError>
    </div>
  );
}
