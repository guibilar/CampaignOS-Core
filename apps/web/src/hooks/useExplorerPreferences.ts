import { useCallback, useMemo, useState } from "react";

import type { ExplorerViewMode } from "../components/explorer/explorerTypes";
import {
  DEFAULT_EXPLORER_SORT,
  isExplorerSort,
  type ExplorerSort,
} from "../lib/explorerSort";
import { useCrossTabStorage } from "../lib/crossTabStorage";
import { markLocalWorkspaceWrite } from "../lib/workspaceClock";
import type { WorkspacePreferences } from "./useWorkspaceStateSync";

// Which input the pick was made with. Stored separately because the two
// surfaces want different defaults and different answers: an icon grid is
// the point of a desktop file browser, and on a 375px phone the same grid is
// two columns of 74px labels. Remembering one value for both would mean the
// first change on a phone silently reformats the desktop too.
export type PointerClass = "coarse" | "fine";

export type ExplorerViewModeByPointer = Partial<
  Record<PointerClass, ExplorerViewMode>
>;

export interface ExplorerPreferences {
  viewMode: ExplorerViewModeByPointer;
  sort: ExplorerSort;
  // The folder that was open when the window was last closed. Both shells
  // unmount a window's content when it isn't in the foreground — mobile
  // renders one app at a time, the desktop drops minimized windows — so
  // without this the Explorer reopens on Characters every single time.
  nodeId?: string;
  // The branches folded shut, for the same reason and measured the same way:
  // folding a 40-note tree, looking at Chat and coming back re-expanded all
  // of it. The tree argued this was local state nothing above needed, which
  // was true before the content started being unmounted underneath it.
  collapsed?: string[];
}

export interface ExplorerPreferencesApi {
  explorer: ExplorerPreferences;
  setViewMode: (pointer: PointerClass, viewMode: ExplorerViewMode) => void;
  setSort: (sort: ExplorerSort) => void;
  setNodeId: (nodeId: string) => void;
  setCollapsed: (collapsed: string[]) => void;
  // The whole workspace preferences blob, which is what rides the debounced
  // workspace save. Namespaced by surface so the next window that wants a
  // remembered preference adds a key rather than a column.
  preferences: WorkspacePreferences;
  hydrateFromServer: (preferences: WorkspacePreferences | null) => void;
}

export const DEFAULT_VIEW_MODE: Record<PointerClass, ExplorerViewMode> = {
  coarse: "list",
  fine: "medium",
};

const EMPTY_PREFERENCES: ExplorerPreferences = {
  viewMode: {},
  sort: DEFAULT_EXPLORER_SORT,
};

const VIEW_MODES: ExplorerViewMode[] = ["list", "small", "medium", "large"];

/**
 * How many folded branches are worth remembering.
 *
 * This rides `WorkspaceState.preferences`, which is saved to the server on a
 * debounce — an unbounded list of node ids in there grows for the life of the
 * campaign and never shrinks, since a branch folded once keeps its id even
 * after the folder is gone. The oldest entries are dropped; the cost of
 * forgetting one is a branch that opens expanded.
 */
const MAX_COLLAPSED = 100;

function storageKey(campaignId: string): string {
  return `campaignos:explorer:${campaignId}`;
}

// The preferences blob's other namespaces — the ones some other surface (or
// a newer build) owns. Kept and sent back as they came: this hook builds the
// blob the save sends whole, and building it as `{ explorer }` alone deleted
// every other namespace on the server the first time a view mode changed.
function otherNamespacesKey(campaignId: string): string {
  return `campaignos:preferences:${campaignId}:other`;
}

function loadOtherNamespaces(campaignId: string): WorkspacePreferences {
  try {
    const raw = localStorage.getItem(otherNamespacesKey(campaignId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as WorkspacePreferences)
      : {};
  } catch {
    return {};
  }
}

function isViewMode(value: unknown): value is ExplorerViewMode {
  return VIEW_MODES.includes(value as ExplorerViewMode);
}

// Everything here arrives from storage or from the network, so every field is
// checked rather than trusted: a preference blob written by an older build
// (or a hand-edited localStorage entry) must degrade to the defaults instead
// of putting the window into a state its own union doesn't describe.
export function parseExplorerPreferences(value: unknown): ExplorerPreferences {
  if (typeof value !== "object" || value === null) {
    return EMPTY_PREFERENCES;
  }
  const raw = value as Record<string, unknown>;

  const viewMode: ExplorerViewModeByPointer = {};
  if (typeof raw.viewMode === "object" && raw.viewMode !== null) {
    const stored = raw.viewMode as Record<string, unknown>;
    for (const pointer of ["coarse", "fine"] as PointerClass[]) {
      if (isViewMode(stored[pointer])) {
        viewMode[pointer] = stored[pointer];
      }
    }
  }

  const collapsed = Array.isArray(raw.collapsed)
    ? raw.collapsed
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(0, MAX_COLLAPSED)
    : [];

  return {
    viewMode,
    sort: isExplorerSort(raw.sort) ? raw.sort : DEFAULT_EXPLORER_SORT,
    ...(typeof raw.nodeId === "string" && raw.nodeId
      ? { nodeId: raw.nodeId }
      : {}),
    ...(collapsed.length > 0 ? { collapsed } : {}),
  };
}

function load(campaignId: string): ExplorerPreferences {
  try {
    const raw = localStorage.getItem(storageKey(campaignId));
    return raw ? parseExplorerPreferences(JSON.parse(raw)) : EMPTY_PREFERENCES;
  } catch {
    return EMPTY_PREFERENCES;
  }
}

/**
 * The Explorer's remembered view mode, sort order and open folder.
 *
 * localStorage-backed per campaign — the same precedent useRecentEntities and
 * useMapViewport set — with the server sync layered on top by
 * CampaignDesktopPage, so the window still remembers itself offline and
 * before the round trip lands. Owned by the page rather than by the window
 * because the window's content is unmounted whenever it isn't in the
 * foreground, and state that dies with it is exactly what this exists to fix.
 */
export function useExplorerPreferences(
  campaignId: string,
): ExplorerPreferencesApi {
  const [explorer, setExplorer] = useState<ExplorerPreferences>(() =>
    load(campaignId),
  );

  // Written inside the updater rather than from a snapshot, same reason
  // useDesktopLayout's persistLayout gives: what gets stored is what React
  // actually committed.
  const [otherNamespaces, setOtherNamespaces] = useState<WorkspacePreferences>(
    () => loadOtherNamespaces(campaignId),
  );

  const update = useCallback(
    (change: (current: ExplorerPreferences) => ExplorerPreferences) => {
      setExplorer((current) => {
        const next = change(current);
        // Picking what is already picked is not an edit. Marked anyway, the
        // field read as an unsent change on the next load and this browser's
        // copy beat whatever another device had saved since.
        if (
          next === current ||
          JSON.stringify(next) === JSON.stringify(current)
        ) {
          return current;
        }
        try {
          localStorage.setItem(storageKey(campaignId), JSON.stringify(next));
        } catch {
          // Storage full or blocked — the in-memory pick still applies for
          // this session, and the server sync below still carries it up.
        }
        // Stamps this as a genuine local write so a server snapshot that is
        // older than it doesn't roll the pick back a moment after it applied.
        markLocalWorkspaceWrite(campaignId, "preferences");
        return next;
      });
    },
    [campaignId],
  );

  const setViewMode = useCallback(
    (pointer: PointerClass, viewMode: ExplorerViewMode) => {
      update((current) => ({
        ...current,
        viewMode: { ...current.viewMode, [pointer]: viewMode },
      }));
    },
    [update],
  );

  const setSort = useCallback(
    (sort: ExplorerSort) => {
      update((current) => ({ ...current, sort }));
    },
    [update],
  );

  const setNodeId = useCallback(
    (nodeId: string) => {
      update((current) =>
        current.nodeId === nodeId ? current : { ...current, nodeId },
      );
    },
    [update],
  );

  const setCollapsed = useCallback(
    (collapsed: string[]) => {
      update((current) => ({
        ...current,
        collapsed: collapsed.slice(-MAX_COLLAPSED),
      }));
    },
    [update],
  );

  const hydrateFromServer = useCallback(
    (preferences: WorkspacePreferences | null) => {
      // Null means this user has never saved any, or the row predates the
      // column — leave whatever localStorage already loaded alone.
      if (!preferences) {
        return;
      }
      const next = parseExplorerPreferences(preferences.explorer);
      const others = Object.fromEntries(
        Object.entries(preferences).filter(([name]) => name !== "explorer"),
      );
      try {
        localStorage.setItem(storageKey(campaignId), JSON.stringify(next));
        localStorage.setItem(
          otherNamespacesKey(campaignId),
          JSON.stringify(others),
        );
      } catch {
        // Same fail-open as above.
      }
      setExplorer(next);
      setOtherNamespaces(others);
    },
    [campaignId],
  );

  // A pick made in another tab of this campaign. Adopted rather than left to
  // be overwritten by this tab's stale copy on its next save.
  useCrossTabStorage(
    storageKey(campaignId),
    useCallback(() => setExplorer(load(campaignId)), [campaignId]),
  );

  useCrossTabStorage(
    otherNamespacesKey(campaignId),
    useCallback(
      () => setOtherNamespaces(loadOtherNamespaces(campaignId)),
      [campaignId],
    ),
  );

  const preferences = useMemo<WorkspacePreferences>(
    () => ({ ...otherNamespaces, explorer }),
    [otherNamespaces, explorer],
  );

  return {
    explorer,
    setViewMode,
    setSort,
    setNodeId,
    setCollapsed,
    preferences,
    hydrateFromServer,
  };
}
