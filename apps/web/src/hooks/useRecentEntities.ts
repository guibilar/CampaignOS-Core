import { useCallback, useEffect, useRef, useState } from "react";

import { useCrossTabStorage } from "../lib/crossTabStorage";
import { markLocalWorkspaceWrite } from "../lib/workspaceClock";

const MAX_RECENTS = 10;

function storageKey(campaignId: string): string {
  return `campaignos:recents:${campaignId}`;
}

function loadRecents(campaignId: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey(campaignId));
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

// Storage can be full, blocked or absent (private mode); the in-memory list
// still works, so a failed write is dropped rather than thrown into a click.
function persistRecents(campaignId: string, ids: string[]): void {
  try {
    localStorage.setItem(storageKey(campaignId), JSON.stringify(ids));
  } catch {
    // Not persisted; nothing to recover.
  }
}

// localStorage-backed, most-recent-first list of entity ids opened in this
// campaign — mirrors useDesktopLayout's per-campaign localStorage precedent.
// KAN-104 layers server sync (KAN-103's myWorkspaceState/saveWorkspaceState)
// on top via hydrateRecents; this hook stays localStorage-only either way,
// so the app still works offline or before the server round-trip lands.
export function useRecentEntities(campaignId: string) {
  const [state, setState] = useState(() => ({
    campaignId,
    ids: loadRecents(campaignId),
  }));
  // Always the newest list, so recordOpen can compute and persist the next
  // one outside a setState updater (updaters must be pure; StrictMode runs
  // them twice).
  const idsRef = useRef(state.ids);

  // A different campaign has its own list: reload instead of carrying the
  // previous campaign's ids over (and writing them into the new key).
  let recentIds = state.ids;
  if (state.campaignId !== campaignId) {
    recentIds = loadRecents(campaignId);
    setState({ campaignId, ids: recentIds });
  }

  useEffect(() => {
    idsRef.current = recentIds;
  }, [recentIds]);

  const commit = useCallback(
    (next: string[]) => {
      idsRef.current = next;
      setState({ campaignId, ids: next });
    },
    [campaignId],
  );

  const recordOpen = useCallback(
    (id: string) => {
      const next = [
        id,
        ...idsRef.current.filter((existing) => existing !== id),
      ].slice(0, MAX_RECENTS);
      // Reopening what is already the most recent changes nothing; marking
      // it anyway left an unsent "change" that made this browser's list win
      // over another device's on the next load.
      const current = idsRef.current;
      if (
        next.length === current.length &&
        next.every((existing, index) => existing === current[index])
      ) {
        return;
      }
      persistRecents(campaignId, next);
      markLocalWorkspaceWrite(campaignId, "recents");
      commit(next);
    },
    [campaignId, commit],
  );

  // Overwrites the list wholesale with server-fetched data (KAN-104).
  const hydrateRecents = useCallback(
    (serverRecentIds: string[]) => {
      // Deduped first: the server stores this blob without validating it, and
      // a repeated id would render twice under one React key and spend two of
      // the ten slots.
      const next = [...new Set(serverRecentIds)].slice(0, MAX_RECENTS);
      persistRecents(campaignId, next);
      commit(next);
    },
    [campaignId, commit],
  );

  // Another tab opened an entity: adopt its list, so this tab's next save
  // doesn't send its own stale one over it.
  useCrossTabStorage(
    storageKey(campaignId),
    useCallback(() => commit(loadRecents(campaignId)), [campaignId, commit]),
  );

  return { recentIds, recordOpen, hydrateRecents };
}
