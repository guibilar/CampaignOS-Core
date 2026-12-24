import {
  EmptyState,
  FormError,
  Icon,
  SearchInput,
  UserAvatar,
} from "@campaignos/ui";

import { EntityBrowserSections } from "./EntityBrowserSections";
import { LayoutPresetList } from "./LayoutPresetList";
import { QuickCreateActions } from "./QuickCreateActions";
import { LayoutDashboard, LogOut, UserCog } from "lucide-react";

import type { CampaignRole } from "../gql/graphql";
import { useStartMenuContent } from "../hooks/useStartMenuContent";
import { useWindowBadges } from "../hooks/useWindowBadges";
import { WindowBadge } from "./WindowBadge";
import { SHELL_HEADING_ATTRIBUTE } from "./MobileAppScreen";
import styles from "./MobileHome.module.css";

export interface MobileHomeProps {
  campaignId: string;
  campaignName: string;
  role?: CampaignRole;
  disabledWindows?: string[];
  userDisplayName?: string;
  userAvatarUrl?: string | null;
  // Whether an app holds unsaved work (kept alive behind Home) — Dashboard
  // and Account confirm before leaving the campaign while it does.
  hasUnsavedChanges?: boolean;
}

// The Android home screen / app drawer: shown whenever nothing is open on
// the board. Search bar up top, an app grid (one tile per window, tap to
// launch), then the same world browsing StartMenu offers on desktop — full
// parity, just laid out as a page instead of a popover menu. All the data
// behind it is useStartMenuContent, shared with StartMenu.
export function MobileHome({
  campaignId,
  campaignName,
  role,
  disabledWindows = [],
  userDisplayName,
  userAvatarUrl,
  hasUnsavedChanges = false,
}: MobileHomeProps) {
  const badges = useWindowBadges();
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
    isMobile: true,
    hasUnsavedChanges,
  });

  return (
    <div className={styles.wrap}>
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h1
            className={styles.campaign}
            tabIndex={-1}
            {...{ [SHELL_HEADING_ATTRIBUTE]: "" }}
          >
            {campaignName}
          </h1>
          <span className={styles.who}>
            <UserAvatar
              displayName={userDisplayName ?? "?"}
              avatarUrl={userAvatarUrl}
              size={20}
            />
            {userDisplayName ?? "Signed in"}
          </span>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.iconButton}
            title="Account"
            aria-label="Account"
            onClick={handleAccount}
          >
            <Icon icon={UserCog} size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            title="Dashboard"
            aria-label="Dashboard"
            onClick={handleDashboard}
          >
            <Icon icon={LayoutDashboard} size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            title="Log out"
            aria-label="Log out"
            onClick={handleLogout}
          >
            <Icon icon={LogOut} size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      <FormError className={styles.logoutError}>{logoutError}</FormError>

      <SearchInput
        size="lg"
        className={styles.searchWrap}
        placeholder="Search apps and entities…"
        aria-label="Search apps and entities"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      <div className={styles.scroll}>
        {windowMatches.length === 0 ? (
          <EmptyState>No matching apps.</EmptyState>
        ) : (
          <div className={styles.appGrid}>
            {windowMatches.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={styles.appTile}
                data-open={!layout[entry.id]?.hidden}
                onClick={() => openWindowById(entry.id)}
              >
                <span className={styles.appIcon}>
                  <Icon icon={entry.icon} size={26} aria-hidden="true" />
                </span>
                <span className={styles.appLabel}>{entry.title}</span>
                <WindowBadge badge={badges[entry.id]} noun="messages" />
              </button>
            ))}
          </div>
        )}

        {!isSearching && (isWriter || canCreateNote) ? (
          <QuickCreateActions
            density="comfortable"
            onCreateEntity={isWriter ? handleQuickCreateEntity : undefined}
            onCreateNote={canCreateNote ? handleQuickCreateNote : undefined}
          />
        ) : null}

        <EntityBrowserSections
          density="comfortable"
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
            density="comfortable"
            presetNames={presetNames}
            onApply={handleApplyPreset}
            onSave={handleSavePreset}
          />
        ) : null}
      </div>
    </div>
  );
}
