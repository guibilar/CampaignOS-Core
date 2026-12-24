import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useDesktopLayout } from "./useDesktopLayout";
import type { LayoutMap } from "./useDesktopLayout";
import { useRecentEntities } from "./useRecentEntities";
import { createDefaultLayout } from "../lib/windowCatalog";
import {
  isDynamicWindowId,
  isRestorableWindowId,
  renderRestoredWindow,
} from "../lib/dynamicWindowRegistry";
import type { OpenWindowRequest } from "../lib/DesktopWindowsContext";
import type { BoardSize } from "../lib/windowSnap";

interface DynamicWindowEntry {
  title: string;
  // Built once here rather than on every board render — see the field's
  // counterpart in DesktopWindowsContext for why that matters.
  content: ReactNode;
}

const ENTITY_ID_PREFIX = "entity:";

function titlesKey(campaignId: string): string {
  return `campaignos:desktop:${campaignId}:dynamic`;
}

// Only the titles need persisting: the geometry already lives in the layout
// and the content is rebuilt from the id by the registry.
function loadDynamicTitles(campaignId: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(titlesKey(campaignId));
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (pair): pair is [string, string] => typeof pair[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

// Applies one change to the stored titles rather than writing this tab's
// whole set: another tab of the same campaign keeps its own windows' titles
// here too, and a whole-set write erased them — its windows came back after
// a reload as layout entries nothing could draw.
function updateDynamicTitles(
  campaignId: string,
  change: { set?: Record<string, string>; remove?: string[] },
): void {
  const titles = loadDynamicTitles(campaignId);
  for (const [id, title] of Object.entries(change.set ?? {})) {
    if (isRestorableWindowId(id)) {
      titles[id] = title;
    }
  }
  for (const id of change.remove ?? []) {
    delete titles[id];
  }
  try {
    localStorage.setItem(titlesKey(campaignId), JSON.stringify(titles));
  } catch {
    // Storage full or blocked — restoring after a reload is a nicety, not
    // worth failing the open for.
  }
}

// Rebuilds the render functions for windows that were open when the tab was
// last closed. Titles come from localStorage; content comes from the id.
function restoreDynamicWindows(
  campaignId: string,
): Record<string, DynamicWindowEntry> {
  if (!campaignId) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(loadDynamicTitles(campaignId))
      .filter(([id]) => isRestorableWindowId(id))
      .map(([id, title]) => [
        id,
        { title, content: renderRestoredWindow(id, campaignId) },
      ]),
  );
}

// Single source of truth for "what windows are open on this campaign's
// desktop" — owned once by CampaignDesktopPage and shared, via
// DesktopWindowsContext, by <DesktopBoard> (renders them), <Taskbar> and
// <StartMenu> (open, raise and minimize them). Kept out of DesktopBoard
// itself because sibling components need the same state, not just
// descendants.
export function useDesktopWindowsController(campaignId: string) {
  // Computed once per mount (a fresh campaign remounts this whole controller
  // via CampaignDesktopPage's `key={id}`), from whatever the viewport
  // actually is right now — not a fixed reference size — so a window opened
  // for the first time on a 4K monitor doesn't land at a 13"-laptop size.
  // Resizing the browser afterwards doesn't recompute this: that's what
  // clampAll (and the drag/resize/tile/cascade gestures) already handle for
  // windows that are open, and "Reset layout" is meant to be reproducible
  // rather than drifting with every resize in between.
  const [defaults] = useState<LayoutMap>(() =>
    createDefaultLayout({
      width: window.innerWidth,
      height: window.innerHeight,
    }),
  );
  // Several window actions (maximize, snap, tile, and fitting a window as it
  // opens) need the desk's pixel size, and DesktopBoard is the only component
  // that has the element. It registers it here on mount so siblings — the keyboard shortcuts hook, which lives up
  // on CampaignDesktopPage — can measure the same board rather than each
  // finding their own way to it. A ref, not state: it changes once, and a
  // re-render on registration would be a render loop waiting to happen.
  const boardElRef = useRef<HTMLElement | null>(null);
  const registerBoard = useCallback((el: HTMLElement | null) => {
    boardElRef.current = el;
  }, []);
  // Zero when the board isn't mounted or laid out yet; every consumer of a
  // BoardSize already treats that as "don't touch anything".
  const getBoardSize = useCallback(
    (): BoardSize => ({
      width: boardElRef.current?.clientWidth ?? 0,
      height: boardElRef.current?.clientHeight ?? 0,
    }),
    [],
  );

  const layoutApi = useDesktopLayout(campaignId, defaults, getBoardSize);
  const {
    openWindow: layoutOpenWindow,
    closeWindow: layoutCloseWindow,
    hydrateLayout,
    hydratePresets,
  } = layoutApi;

  // useDesktopLayout only tracks position/size/z/hidden for a dynamic id;
  // the title + content to render for it lives here, since a React render
  // function can't be persisted to localStorage.
  const [dynamicWindows, setDynamicWindows] = useState<
    Record<string, DynamicWindowEntry>
  >(() => restoreDynamicWindows(campaignId));

  const { recentIds, recordOpen, hydrateRecents } =
    useRecentEntities(campaignId);

  // Read by hydrateFromServer and the mount prune, which both need "can this
  // browser draw that id" without being rebuilt every time a window opens.
  const dynamicWindowsRef = useRef(dynamicWindows);
  useEffect(() => {
    dynamicWindowsRef.current = dynamicWindows;
  }, [dynamicWindows]);

  // Combines both underlying hydrate calls behind one entry point for
  // KAN-104's server-sync hook, so it doesn't need to know these are two
  // separate localStorage-backed pieces of state under the hood.
  // Bumped on every server hydration. A window that first appears in the
  // render a hydration caused was restored, not opened — DesktopBoard uses
  // this to keep those from stealing focus (each used to autoFocus on mount,
  // so whichever came last in DOM order ended up with it, not the top one).
  const [hydrationCount, setHydrationCount] = useState(0);

  const hydrateFromServer = useCallback(
    (
      serverLayout: LayoutMap | undefined,
      serverRecentIds: string[] | undefined,
      serverPresets: Record<string, LayoutMap> | null | undefined,
    ): LayoutMap | undefined => {
      // Each field is undefined when this browser holds an unsent change to
      // it — see useWorkspaceStateSync — and is then left exactly as it is.
      if (serverRecentIds !== undefined) {
        hydrateRecents(serverRecentIds);
      }
      // Null means the server has none — either this user never saved one or
      // the row predates presets syncing. Either way, leave whatever is in
      // localStorage alone rather than wiping it.
      if (serverPresets) {
        hydratePresets(serverPresets);
      }
      if (serverLayout === undefined) {
        return undefined;
      }
      // The same windows the mount prune below drops: a snapshot saved while
      // a form window was open would otherwise bring back a layout entry
      // nothing can render, after the prune already ran.
      //
      // A restorable window opened on another device is dropped too: its
      // title and content come only from *this* browser's dynamic-window
      // store, so here it would be a layout entry nothing ever draws — and
      // reset() keeps dynamic entries, and the next save synced it straight
      // back, so it never cleared. It stayed on top of the z-stack invisibly,
      // and keyboard shortcuts snapped, maximized and closed it instead of
      // the window on screen.
      const applied = Object.fromEntries(
        Object.entries(serverLayout).filter(
          ([id]) =>
            !isDynamicWindowId(id) ||
            (isRestorableWindowId(id) && id in dynamicWindowsRef.current),
        ),
      );
      // DesktopBoard only clamps on mount and on resize, and the server's
      // answer usually lands after its mount pass — so the board is handed in
      // and the layout is fitted to it as it is installed. Doing it as a
      // separate clampAll afterwards made the fit look like an edit, and the
      // next save sent this screen's adjustment over the positions a wider
      // one had saved.
      const installed = hydrateLayout(applied, getBoardSize());
      // And the other way round: a dynamic window this browser has a title
      // for but the server's layout no longer holds is closed now, so its
      // stored entry goes too. Left behind, it was never drawn again and piled
      // up in storage.
      const orphaned = Object.keys(dynamicWindowsRef.current).filter(
        (id) => !(id in applied),
      );
      if (orphaned.length > 0) {
        setDynamicWindows((current) => {
          const next = { ...current };
          for (const id of orphaned) {
            delete next[id];
          }
          return next;
        });
        updateDynamicTitles(campaignId, { remove: orphaned });
      }
      setHydrationCount((count) => count + 1);
      return installed;
    },
    [campaignId, getBoardSize, hydrateLayout, hydrateRecents, hydratePresets],
  );

  const openWindow = useCallback(
    (request: OpenWindowRequest) => {
      // Built here, outside the updater: the entry object then keeps the same
      // identity for as long as the window is open, no matter how many times
      // the record around it is rebuilt by another window opening or closing.
      const entry: DynamicWindowEntry = {
        title: request.title,
        content: request.render(),
        ...(request.focus === "if-idle" ? { focusIfIdle: true } : {}),
      };
      setDynamicWindows((current) => {
        const existing = current[request.id];
        // Already open: raise it (below) and leave its content alone, unless
        // the caller asked to swap it — see OpenWindowRequest.replaceContent.
        // A restored entry whose content couldn't be rebuilt is null and
        // always takes the new content.
        if (existing && existing.content != null && !request.replaceContent) {
          if (existing.title === request.title) {
            return current;
          }
          return {
            ...current,
            [request.id]: { title: request.title, content: existing.content },
          };
        }
        return { ...current, [request.id]: entry };
      });
      updateDynamicTitles(campaignId, {
        set: { [request.id]: request.title },
      });
      layoutOpenWindow(request.id, {
        x: request.x,
        y: request.y,
        width: request.width,
        height: request.height,
      });
      // recentIds tracks entity ids specifically, so only record those —
      // not note:{id} or the form windows that open through this same path.
      if (request.id.startsWith(ENTITY_ID_PREFIX)) {
        recordOpen(request.id.slice(ENTITY_ID_PREFIX.length));
      }
    },
    [campaignId, layoutOpenWindow, recordOpen],
  );

  // Title only: no raise, no layout change. For content that learns its own
  // name changed elsewhere (someone else renamed the entity it shows) — going
  // through openWindow for that would pull the window in front of whatever
  // the user is working in, every time another user renamed something.
  const retitleWindow = useCallback(
    (id: string, title: string) => {
      setDynamicWindows((current) => {
        const existing = current[id];
        if (!existing || existing.title === title) {
          return current;
        }
        return { ...current, [id]: { ...existing, title } };
      });
      if (id in dynamicWindowsRef.current) {
        updateDynamicTitles(campaignId, { set: { [id]: title } });
      }
    },
    [campaignId],
  );

  const closeWindow = useCallback(
    (id: string) => {
      layoutCloseWindow(id);
      setDynamicWindows((current) => {
        const rest = { ...current };
        delete rest[id];
        return rest;
      });
      updateDynamicTitles(campaignId, { remove: [id] });
    },
    [campaignId, layoutCloseWindow],
  );

  // Each mounted window's own close request — the one that asks before
  // discarding unsaved changes. A close from outside the window's chrome (a
  // keyboard shortcut) goes through it rather than straight to
  // toggle/closeWindow, which used to skip the prompt.
  const closeRequestersRef = useRef(new Map<string, () => void>());
  const registerCloseRequest = useCallback(
    (id: string, requestClose: () => void) => {
      const requesters = closeRequestersRef.current;
      requesters.set(id, requestClose);
      return () => {
        if (requesters.get(id) === requestClose) {
          requesters.delete(id);
        }
      };
    },
    [],
  );
  const { toggle: layoutToggle } = layoutApi;
  const requestClose = useCallback(
    (id: string) => {
      const requester = closeRequestersRef.current.get(id);
      if (requester) {
        requester();
      } else if (isDynamicWindowId(id)) {
        closeWindow(id);
      } else {
        // Catalog windows keep their layout entry when closed so reopening
        // them lands where they were.
        layoutToggle(id);
      }
    },
    [closeWindow, layoutToggle],
  );

  // Moves keyboard focus into a window the user just brought forward by
  // keyboard or taskbar. bringToFront only changes z, so after Alt+` (or a
  // taskbar click) focus stayed in the previous window, now behind — and the
  // next Escape closed that hidden-from-view window instead of the one in
  // front. Deferred to after the commit that raises (or restores) it, and a
  // no-op when focus is already inside it.
  const focusWindow = useCallback((id: string) => {
    setTimeout(() => {
      const host = document.querySelector<HTMLElement>(
        `[data-window-id="${CSS.escape(id)}"]`,
      );
      const windowEl = host?.querySelector<HTMLElement>("[data-window]");
      if (!windowEl || windowEl.contains(document.activeElement)) {
        return;
      }
      windowEl.focus();
    }, 0);
  }, []);

  // A window whose content can't be rebuilt (the *-form ones, which would
  // come back as empty drafts) leaves a layout entry behind that nothing
  // will ever render. Dropped once on mount so they don't accumulate in
  // localStorage — and in the saved workspace state — forever.
  const prunedRef = useRef(false);
  useEffect(() => {
    if (prunedRef.current || !campaignId) {
      return;
    }
    prunedRef.current = true;

    for (const id of Object.keys(layoutApi.layout)) {
      if (
        isDynamicWindowId(id) &&
        (!isRestorableWindowId(id) || !(id in dynamicWindowsRef.current))
      ) {
        // Housekeeping, not an edit — see persistLayout's stamp.
        layoutCloseWindow(id, { stamp: false });
      }
    }
    // Deliberately mount-only: re-running as the layout changes would fight
    // a form window the user has open right now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId]);

  // layoutApi is itself memoized (see useDesktopLayout) so its identity only
  // changes when one of its fields actually does — feeding it through
  // useMemo here means DesktopWindowsContext consumers (DesktopBoard,
  // Taskbar, StartMenu, AppCommandPalette) don't re-render every time
  // CampaignDesktopPage re-renders for a reason that has nothing to do with
  // windows, same fix as WindowChromeHost.tsx applies to WindowChromeContext.
  return useMemo(
    () => ({
      ...layoutApi,
      dynamicWindows,
      openWindow,
      retitleWindow,
      closeWindow,
      recentIds,
      hydrateFromServer,
      registerBoard,
      getBoardSize,
      registerCloseRequest,
      requestClose,
      focusWindow,
      hydrationCount,
    }),
    [
      layoutApi,
      dynamicWindows,
      openWindow,
      retitleWindow,
      closeWindow,
      recentIds,
      hydrateFromServer,
      registerBoard,
      getBoardSize,
      registerCloseRequest,
      requestClose,
      focusWindow,
      hydrationCount,
    ],
  );
}
