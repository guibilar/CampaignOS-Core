import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useMutation, useQuery } from "urql";
import type { CombinedError } from "urql";

import {
  MyWorkspaceStateDocument,
  SaveWorkspaceStateDocument,
} from "../gql/graphql";
import {
  isDynamicWindowId,
  isRestorableWindowId,
} from "../lib/dynamicWindowRegistry";
import {
  clearLocalWorkspaceWrites,
  readLocalWorkspaceWrite,
} from "../lib/workspaceClock";
import type {
  WorkspaceDirtyMarks,
  WorkspaceField,
} from "../lib/workspaceClock";
import { diffLayout } from "../lib/workspaceStateDiff";
import type { LayoutMap } from "./useDesktopLayout";

const SAVE_DEBOUNCE_MS = 1500;
// Retry schedule for a failed initial load. Saving is held back until a load
// succeeds, so these only decide how soon the desktop starts syncing again.
const LOAD_RETRY_BASE_MS = 5_000;
const LOAD_RETRY_MAX_MS = 60_000;
// Retry schedule for a save that failed for any reason but the server
// refusing its content (offline, a 502, a timeout). Without one a failed save
// was simply dropped, and the change waited for the next unrelated edit.
const SAVE_RETRY_BASE_MS = 2_000;
const SAVE_RETRY_MAX_MS = 60_000;

type SaveField = WorkspaceField;

// The last save the server refused outright, as something to show the user.
// A module-level store rather than hook state because the hook runs on the
// desktop page while the place that explains it (the Layouts window, for the
// preset cap) is a window several components away.
let rejectionNotice: string | null = null;
const rejectionListeners = new Set<() => void>();

function setRejectionNotice(next: string | null): void {
  if (rejectionNotice === next) {
    return;
  }
  rejectionNotice = next;
  for (const listener of rejectionListeners) {
    listener();
  }
}

function subscribeRejection(listener: () => void): () => void {
  rejectionListeners.add(listener);
  return () => rejectionListeners.delete(listener);
}

/** The message from the last workspace save the server refused, if any. */
export function useWorkspaceSaveRejection(): {
  notice: string | null;
  dismiss: () => void;
} {
  const notice = useSyncExternalStore(
    subscribeRejection,
    () => rejectionNotice,
    () => rejectionNotice,
  );
  return { notice, dismiss: () => setRejectionNotice(null) };
}

const FIELD_LABELS: Record<SaveField, string> = {
  layout: "window layout",
  recents: "recent entities",
  theme: "theme",
  presets: "saved layouts",
  preferences: "preferences",
};

function isValidationError(error: CombinedError): boolean {
  return (error.graphQLErrors ?? []).some(
    (graphQLError) => graphQLError.extensions?.code === "BAD_USER_INPUT",
  );
}

export type WorkspaceThemeOverride = Record<string, unknown> | null;
export type WorkspacePresets = Record<string, LayoutMap>;
// Per-user UI preferences, namespaced by surface — { explorer: {...} } today.
// Opaque here on purpose: this hook moves the blob, it doesn't read it.
export type WorkspacePreferences = Record<string, unknown>;

export interface WorkspaceStateSyncTarget {
  layout: LayoutMap;
  recentIds: string[];
  // Personal theme override (KAN-142) — null means "use the campaign
  // default". Synced alongside the layout patch via the same debounced
  // save, not a separate round trip.
  theme: WorkspaceThemeOverride;
  // Named layout snapshots (KAN-205). Sent whole rather than diffed like the
  // layout: they're small and only change when the user saves, renames or
  // deletes one, so the patch machinery in workspaceStateDiff buys nothing.
  presets: WorkspacePresets;
  // Sent whole like presets, and for the same reason — a handful of scalars
  // that change only when the user picks something.
  preferences: WorkspacePreferences;
  // Each field is undefined when this browser holds an unsent change to it,
  // and must then be left alone. Returns the layout actually applied (the
  // server's minus windows this browser can't draw), so those are never
  // mistaken for windows this browser closed.
  hydrateFromServer: (
    layout: LayoutMap | undefined,
    recentEntityIds: string[] | undefined,
    theme: WorkspaceThemeOverride | undefined,
    presets: WorkspacePresets | null | undefined,
    preferences: WorkspacePreferences | null | undefined,
  ) => LayoutMap | undefined | void;
}

interface SendOptions {
  keepalive?: boolean;
  // Restricts the save to these fields — used to retry a refused save one
  // field at a time.
  only?: SaveField[];
}

interface SyncTarget {
  layout: LayoutMap;
  recentIds: string[];
  theme: WorkspaceThemeOverride;
  presets: WorkspacePresets;
  preferences: WorkspacePreferences;
}

type BlobField = Exclude<WorkspaceField, "layout">;
const BLOB_FIELDS: readonly BlobField[] = [
  "recents",
  "theme",
  "presets",
  "preferences",
];

// What each whole-blob field travels as. theme is the one that can be null
// ("no override"), which is also a value the server can hold.
function wireBlobs(target: SyncTarget): Record<BlobField, string | null> {
  return {
    recents: JSON.stringify(target.recentIds),
    theme: target.theme ? JSON.stringify(target.theme) : null,
    presets: JSON.stringify(target.presets),
    preferences: JSON.stringify(target.preferences),
  };
}

// Normalizes a server JSON column the way wireBlobs would have produced it,
// so an unchanged value compares equal. Null stays null.
function normalizeServerBlob(raw: string | null | undefined): string | null {
  if (raw == null) {
    return null;
  }
  return JSON.stringify(JSON.parse(raw));
}

// The frontend half of KAN-103: on mount, load whatever this user last
// saved for this campaign (if anything) and hydrate the local
// (localStorage-backed) desktop-windows state with it; after that, debounce
// and push local changes back up. Deliberately fail-open — a network error,
// a not-yet-deployed backend, or a malformed payload all just leave the app
// running on localStorage alone, exactly as it did before this existed. A
// failed load also holds saves back (and retries) rather than letting an
// unhydrated state overwrite the server's row.
// Takes its target as a plain object rather than reading useDesktopWindows()
// itself so it can be called directly from CampaignDesktopPage, which
// already holds the same controller instance it's about to hand to the
// context provider — no need to round-trip through context to read it back.
export function useWorkspaceStateSync(
  campaignId: string,
  {
    layout,
    recentIds,
    theme,
    presets,
    preferences,
    hydrateFromServer,
  }: WorkspaceStateSyncTarget,
) {
  // Set once the initial load has been applied; pauses the query after that.
  // Every save answers with a WorkspaceState, which the document cache reads
  // as a reason to re-run this query — one wasted round trip per save, whose
  // answer nothing reads (hydration happens once).
  const [loaded, setLoaded] = useState(false);
  // network-only: hydration must come from the server's current row. A
  // cached answer — from an earlier visit to this campaign in the same tab —
  // is a snapshot of before whatever this user did since on another device,
  // and hydrating from it rolled those changes back.
  const [{ data, fetching, error, stale }, reexecuteLoad] = useQuery({
    query: MyWorkspaceStateDocument,
    variables: { campaignId },
    pause: !campaignId || loaded,
    requestPolicy: "network-only",
  });
  const [, saveWorkspaceState] = useMutation(SaveWorkspaceStateDocument);

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  // Whether a debounced save is still owed, plus the values it would send.
  // Held in refs so flush() can fire on the way out without being rebuilt
  // (and re-registered as a listener) on every layout change.
  const pendingRef = useRef(false);
  const latestRef = useRef<SyncTarget>({
    layout,
    recentIds,
    theme,
    presets,
    preferences,
  });
  useEffect(() => {
    latestRef.current = { layout, recentIds, theme, presets, preferences };
  }, [layout, recentIds, theme, presets, preferences]);

  // What the server last acknowledged, so each save only has to describe
  // what changed since then instead of the whole layout every time (KAN-183)
  // — a debounced save on a campaign with a dozen windows open otherwise
  // resends all of their geometry on every single toggle, regardless of how
  // many of them actually moved. Starts empty, and is set to the server's row
  // on load when there is one; with no row, the very first save patches in
  // everything currently open — a one-time full send, not a per-toggle one.
  // Only advances on a save that actually succeeds: a failed save
  // leaves it where it was, so the next attempt's diff still covers
  // whatever that failed save was carrying, instead of silently dropping it.
  const lastSyncedLayoutRef = useRef<LayoutMap>({});
  // The same idea for the four blobs the server replaces whole: the wire value
  // the server is known to hold, per field (undefined = unknown, so sent). A
  // save carries only the blobs that differ from it. Sending all four on
  // every save let a tab or device that never touched the presets overwrite
  // them with its own stale copy whenever it merely dragged a window.
  const syncedBlobsRef = useRef<Partial<Record<BlobField, string | null>>>({});
  // Requests are numbered as they go out, and only a response newer than the
  // newest one already acknowledged may move the baseline. Without this, a
  // slow older response landing after a newer one rewinds the baseline to an
  // older layout and the next diff re-sends (or mis-describes) windows.
  const requestSeqRef = useRef(0);
  // Per field, because a save can be split (see sendSave) and its parts
  // acknowledged in any order: one global number let a fast refusal of the
  // presets part shut out the slower success of the layout part.
  const ackedSeqRef = useRef<Partial<Record<SaveField, number>>>({});

  const saveRetryRef = useRef<{
    attempt: number;
    timer: ReturnType<typeof setTimeout> | undefined;
  }>({ attempt: 0, timer: undefined });
  // True once the hook has unmounted: a save answered after that is ignored
  // (no retry, no settle) — see sendSave.
  const unmountedRef = useRef(false);
  // sendSave schedules its own retry, so it reaches itself through a ref.
  const sendSaveRef = useRef<
    (target: SyncTarget, options?: SendOptions) => void
  >(() => {});

  const sendSave = useCallback(
    (target: SyncTarget, { keepalive = false, only }: SendOptions = {}) => {
      const marks = readLocalWorkspaceWrite(campaignId) ?? {};
      const include = (field: SaveField) => !only || only.includes(field);

      const { patch, removedWindowIds } = diffLayout(
        lastSyncedLayoutRef.current,
        target.layout,
      );
      const wire = wireBlobs(target);
      const synced = syncedBlobsRef.current;
      // A field goes out when it differs from what the server holds, or when
      // this browser marked it — even if the two now look equal. An edit that
      // was reverted while the save carrying it was in flight looks equal to
      // the old baseline, and left out, the in-flight value is what the
      // server keeps; and a mark nothing sends is never cleared, so every
      // later load treated this browser's copy as the newer one.
      const changedBlobs = BLOB_FIELDS.filter(
        (field) =>
          include(field) &&
          (Boolean(marks[field]) ||
            !(field in synced) ||
            synced[field] !== wire[field]),
      );
      const layoutChanged =
        include("layout") &&
        (Boolean(marks.layout) ||
          Object.keys(patch).length > 0 ||
          removedWindowIds.length > 0);
      if (!layoutChanged && changedBlobs.length === 0) {
        return;
      }

      // The marks this save answers for, cleared once it is acknowledged —
      // but only the ones whose change it actually carries.
      const carried: WorkspaceDirtyMarks = {};
      if (layoutChanged && marks.layout) {
        carried.layout = marks.layout;
      }
      for (const field of changedBlobs) {
        if (marks[field]) {
          carried[field] = marks[field];
        }
      }
      const fields: SaveField[] = [
        ...(layoutChanged ? (["layout"] as const) : []),
        ...changedBlobs,
      ];

      const seq = ++requestSeqRef.current;
      // A blob left out is kept as it is on the server.
      const variables = {
        input: {
          campaignId,
          layout: JSON.stringify(layoutChanged ? patch : {}),
          removedWindowIds: layoutChanged ? removedWindowIds : [],
          ...(changedBlobs.includes("recents")
            ? { recentEntityIds: wire.recents }
            : {}),
          ...(changedBlobs.includes("theme") ? { theme: wire.theme } : {}),
          ...(changedBlobs.includes("presets")
            ? { presets: wire.presets }
            : {}),
          ...(changedBlobs.includes("preferences")
            ? { preferences: wire.preferences }
            : {}),
        },
      };

      // Moves the baseline for the fields this request carried, as if the
      // server now held them. On success that is true; on a refusal it is
      // how the refused value stops being resent until it changes again.
      const settle = () => {
        clearLocalWorkspaceWrites(campaignId, carried);
        const acked = ackedSeqRef.current;
        if (layoutChanged && seq > (acked.layout ?? 0)) {
          acked.layout = seq;
          lastSyncedLayoutRef.current = target.layout;
        }
        for (const field of changedBlobs) {
          if (seq > (acked[field] ?? 0)) {
            acked[field] = seq;
            syncedBlobsRef.current[field] = wire[field];
          }
        }
      };

      // A request still in flight when the page unloads is cancelled unless
      // it is marked keepalive — and the unload flush is exactly that
      // request. Replaces the client's fetchOptions rather than merging,
      // hence credentials restated.
      void (
        keepalive
          ? saveWorkspaceState(variables, {
              fetchOptions: { credentials: "include", keepalive: true },
            })
          : saveWorkspaceState(variables)
      ).then((result) => {
        // The unmount flush is sent, but its answer does no more than clear
        // the marks it carried: a retry scheduled now would outlive this hook
        // (its cleanup has already run), keep resending the latest state
        // forever and could later overwrite whatever a newer mount saved. On
        // success the carried marks are cleared — safe against a newer mount,
        // because a field it marked again carries a new token and stays
        // marked — so the next load takes the server's copy instead of
        // treating this browser's acknowledged edit as still unsent. On
        // failure they stay, and the next mount resends them.
        if (unmountedRef.current) {
          if (!result.error) {
            clearLocalWorkspaceWrites(campaignId, carried);
          }
          return;
        }
        if (!result.error) {
          saveRetryRef.current.attempt = 0;
          settle();
          return;
        }
        if (isValidationError(result.error)) {
          // The server refuses the whole save when any one field breaks a
          // bound, so a too-large preset blob also held back every window
          // move behind it, on every save, for good. Split it: each field on
          // its own, so only the one actually refused is dropped.
          if (fields.length > 1) {
            for (const field of fields) {
              sendSaveRef.current(target, { only: [field] });
            }
            return;
          }
          settle();
          const message = result.error.graphQLErrors[0]?.message;
          setRejectionNotice(
            `Couldn't save your ${FIELD_LABELS[fields[0]]}: ${
              message ?? "the server refused it."
            }`,
          );
          return;
        }
        // Anything else is transient as far as this can tell. Retried with
        // backoff, from whatever is newest by then — never this target, which
        // may have been superseded.
        const retry = saveRetryRef.current;
        if (retry.timer) {
          return;
        }
        const delay = Math.min(
          SAVE_RETRY_BASE_MS * 2 ** retry.attempt,
          SAVE_RETRY_MAX_MS,
        );
        retry.attempt += 1;
        retry.timer = setTimeout(() => {
          retry.timer = undefined;
          sendSaveRef.current(latestRef.current);
        }, delay);
      });
    },
    [campaignId, saveWorkspaceState],
  );
  useEffect(() => {
    sendSaveRef.current = sendSave;
  }, [sendSave]);

  // The notice is about this campaign's save, so it goes when the campaign does.
  useEffect(() => () => setRejectionNotice(null), [campaignId]);

  useEffect(() => {
    const retry = saveRetryRef.current;
    // Reset on (re)mount — StrictMode runs this cleanup and then the effect
    // again on the same instance.
    unmountedRef.current = false;
    return () => {
      // Set before the unmount flush below runs (this cleanup is declared
      // first), so that flush's result is ignored rather than retried.
      unmountedRef.current = true;
      if (retry.timer) {
        clearTimeout(retry.timer);
        retry.timer = undefined;
      }
    };
  }, []);

  // Flips true once the initial load has succeeded (with or without a row) —
  // gates the save effect below so it can't fire before there's been a
  // chance to hydrate from whatever the server already has.
  //
  // A failed load does NOT count. A save sends presets, preferences and the
  // theme whole, and the server replaces them outright, so saving from a
  // state that never saw the server's row would wipe whatever this user
  // saved on another device — a fresh browser's empty presets overwriting
  // the real ones because one request timed out. Until a load succeeds the
  // desktop runs on localStorage alone and the load is retried.
  const hasLoadedRef = useRef(false);
  const loadRetryRef = useRef<{
    attempt: number;
    timer: ReturnType<typeof setTimeout> | undefined;
  }>({ attempt: 0, timer: undefined });

  useEffect(() => {
    const retry = loadRetryRef.current;
    return () => {
      if (retry.timer) {
        clearTimeout(retry.timer);
      }
    };
  }, []);

  useEffect(() => {
    // A stale result is one urql is already refetching: wait for that.
    if (hasLoadedRef.current || fetching || stale || !campaignId) {
      return;
    }

    if (error) {
      const retry = loadRetryRef.current;
      if (retry.timer) {
        return;
      }
      const delay = Math.min(
        LOAD_RETRY_BASE_MS * 2 ** retry.attempt,
        LOAD_RETRY_MAX_MS,
      );
      retry.attempt += 1;
      retry.timer = setTimeout(() => {
        retry.timer = undefined;
        reexecuteLoad({ requestPolicy: "network-only" });
      }, delay);
      return;
    }
    hasLoadedRef.current = true;
    // Once per mount (hasLoadedRef guards it): the one extra render pauses
    // the query, which is the point.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoaded(true);

    if (!data?.myWorkspaceState) {
      return;
    }

    let serverLayout: LayoutMap;
    try {
      serverLayout = JSON.parse(data.myWorkspaceState.layout) as LayoutMap;
    } catch {
      // Malformed server payload — keep whatever's already loaded from
      // localStorage rather than clobber a working local state with garbage.
      return;
    }
    let serverRecentIds: string[];
    let serverTheme: WorkspaceThemeOverride;
    let serverPresets: WorkspacePresets | null;
    let serverPreferences: WorkspacePreferences | null;
    let syncedBlobs: Record<BlobField, string | null>;
    try {
      serverRecentIds = JSON.parse(
        data.myWorkspaceState.recentEntityIds,
      ) as string[];
      serverTheme = data.myWorkspaceState.theme
        ? (JSON.parse(data.myWorkspaceState.theme) as WorkspaceThemeOverride)
        : null;
      // Null when this user has never saved one, or when the row predates
      // presets syncing — hydrateFromServer leaves the local ones alone.
      serverPresets = data.myWorkspaceState.presets
        ? (JSON.parse(data.myWorkspaceState.presets) as WorkspacePresets)
        : null;
      // Null the same way presets is: never saved, or a row from before the
      // column existed. Either way the local values stand.
      serverPreferences = data.myWorkspaceState.preferences
        ? (JSON.parse(
            data.myWorkspaceState.preferences,
          ) as WorkspacePreferences)
        : null;
      syncedBlobs = {
        recents: normalizeServerBlob(data.myWorkspaceState.recentEntityIds),
        theme: normalizeServerBlob(data.myWorkspaceState.theme),
        presets: normalizeServerBlob(data.myWorkspaceState.presets),
        preferences: normalizeServerBlob(data.myWorkspaceState.preferences),
      };
    } catch {
      // Malformed server payload — keep whatever's already loaded from
      // localStorage rather than clobber a working local state with garbage.
      // The layout baseline still applies: the server merges into that row.
      lastSyncedLayoutRef.current = serverLayout;
      return;
    }
    syncedBlobsRef.current = syncedBlobs;

    // Field by field, whichever copy holds the change wins. A field this
    // browser changed and hasn't had acknowledged (a window opened seconds
    // before a reload, a preset saved offline) keeps the local copy and sends
    // it; every other field takes the server's, which may hold a change made
    // in another tab or on another device. No clocks are compared — see
    // workspaceClock for why that went wrong.
    const dirty = readLocalWorkspaceWrite(campaignId) ?? {};
    const applied = hydrateFromServer(
      dirty.layout ? undefined : serverLayout,
      dirty.recents ? undefined : serverRecentIds,
      dirty.theme ? undefined : serverTheme,
      dirty.presets ? undefined : serverPresets,
      dirty.preferences ? undefined : serverPreferences,
    );

    // The server merges each patch into the row it holds, so the diff
    // baseline is that row — not nothing. Against an empty baseline every
    // save until the first acknowledgement named no removals, and a window
    // closed (or pruned on mount) in that window stayed on the server for
    // good, coming back on every later hydrate.
    //
    // Minus the restorable windows this browser doesn't have: an entity
    // window opened on another device is in the server's row but never in
    // this layout, and left in the baseline the next save named it as
    // removed — closing it on the device that still had it open. (A form
    // window is different: no browser can bring one back after a reload, so
    // it stays in the baseline and the next save clears it out.)
    //
    // When the server's layout was installed, the baseline is exactly what
    // was installed — sanitized, compacted, fitted to this board — compared
    // by value. Built from the raw server row instead, every entry differed
    // from the board's and the first save re-sent the whole layout, this
    // screen's clamped positions included. Plus the server's form windows,
    // which nothing installs and the next save should clear out.
    if (!dirty.layout && applied) {
      lastSyncedLayoutRef.current = {
        ...Object.fromEntries(
          Object.entries(serverLayout).filter(
            ([id]) => isDynamicWindowId(id) && !isRestorableWindowId(id),
          ),
        ),
        ...applied,
      };
    } else {
      const localLayout = dirty.layout
        ? latestRef.current.layout
        : serverLayout;
      lastSyncedLayoutRef.current = Object.fromEntries(
        Object.entries(serverLayout).filter(
          ([id]) =>
            !(isDynamicWindowId(id) && isRestorableWindowId(id)) ||
            id in localLayout,
        ),
      );
    }

    if (Object.keys(dirty).length > 0) {
      // The local copies of the dirty fields are the ones the server should
      // hold, and nothing else would send them until the next edit. The
      // others are sent as the server's own values, which the comparison in
      // sendSave then leaves out — latestRef still holds their pre-hydration
      // values until the next render.
      const latest = latestRef.current;
      sendSave({
        layout: dirty.layout ? latest.layout : lastSyncedLayoutRef.current,
        recentIds: dirty.recents ? latest.recentIds : serverRecentIds,
        theme: dirty.theme ? latest.theme : serverTheme,
        presets: dirty.presets
          ? latest.presets
          : (serverPresets ?? latest.presets),
        preferences: dirty.preferences
          ? latest.preferences
          : (serverPreferences ?? latest.preferences),
      });
    }
  }, [
    campaignId,
    data,
    error,
    fetching,
    hydrateFromServer,
    reexecuteLoad,
    sendSave,
    stale,
  ]);

  const flush = useCallback(
    ({ keepalive = false }: { keepalive?: boolean } = {}) => {
      if (!pendingRef.current || !campaignId) {
        return;
      }
      pendingRef.current = false;
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
      sendSave(latestRef.current, { keepalive });
    },
    [campaignId, sendSave],
  );

  useEffect(() => {
    if (!hasLoadedRef.current || !campaignId) {
      return;
    }

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    pendingRef.current = true;
    saveTimeoutRef.current = setTimeout(() => {
      pendingRef.current = false;
      sendSave({ layout, recentIds, theme, presets, preferences });
    }, SAVE_DEBOUNCE_MS);

    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [campaignId, layout, recentIds, theme, presets, preferences, sendSave]);

  // A reload lands inside the debounce window almost every time — open a
  // window, hit refresh, and the pending save would otherwise be cancelled
  // by the cleanup above and never sent. Declared after that effect so its
  // cleanup runs second: the timer is cleared, then this sends the save the
  // timer never got to.
  //
  // keepalive only for pagehide, the one moment the page is really going
  // away. A tab merely hidden keeps running, and a keepalive fetch is capped
  // at 64KB of body — a large presets blob sent that way failed outright, on
  // every tab switch.
  useEffect(() => {
    function handlePageHide() {
      flush({ keepalive: true });
    }
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        flush();
      }
    }

    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      flush();
    };
  }, [flush]);
}
