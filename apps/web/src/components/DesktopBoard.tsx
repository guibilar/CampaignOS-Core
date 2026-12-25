import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  PointerEvent as ReactPointerEvent,
  ReactNode,
  RefObject,
} from "react";

import { visibleWindowCatalog } from "../lib/windowCatalog";
import { useReportHasUnsaved } from "../hooks/useReportHasUnsaved";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import type { DesktopWindowsApi } from "../lib/DesktopWindowsContext";
import { geometryForZone, minWindowHeight } from "../lib/windowSnap";
import type { BoardSize, SnapZone, WindowGeometry } from "../lib/windowSnap";
import type { CampaignRole } from "../gql/graphql";
import { DesktopContextMenu } from "./DesktopContextMenu";
import { DesktopIcons } from "./DesktopIcons";
import { WindowChromeHost } from "./WindowChromeHost";
import styles from "./DesktopBoard.module.css";

// Long enough that dragging the browser's own edge settles into one clamp
// rather than a state commit per frame, short enough that a window snapped
// back into view feels like part of the resize.
const RESIZE_DEBOUNCE_MS = 150;

// Everything a window's chrome needs from the board, bundled into one
// identity-stable object: every member is either a stable callback from the
// windows controller or a ref, so this is built once and the memoised frame
// below never re-renders on account of it.
interface BoardWindowActions {
  bringToFront: (id: string) => void;
  minimize: (id: string) => void;
  toggleMaximize: (id: string, board: BoardSize) => void;
  toggle: (id: string) => void;
  closeWindow: (id: string) => void;
  startDrag: DesktopWindowsApi["startDrag"];
  startResize: DesktopWindowsApi["startResize"];
  getBoardSize: () => BoardSize;
  // Takes the dragged window's id so the preview uses that window's own
  // minimum height — the same floor snapWindow applies — rather than the
  // global default, which drew a ghost shorter than the window that landed.
  onSnapZoneChange: (id: string, zone: SnapZone | null) => void;
  boardRef: RefObject<HTMLDivElement | null>;
  // Hands the board the teardown for the gesture just started, so it can
  // suspend geometry transitions for its duration and drop the gesture's
  // listeners if the board unmounts mid-drag.
  onGestureStart: (endGesture: () => void) => void;
  // Passed to startDrag/startResize as their onGestureEnd, so gesturing
  // flips off from the same synchronous handler that commits geometry.
  onGestureEnd: () => void;
  reportUnsavedChanges: (id: string, hasUnsavedChanges: boolean) => void;
  registerCloseRequest: DesktopWindowsApi["registerCloseRequest"];
}

interface BoardWindowProps {
  id: string;
  // Catalog windows are only hidden when closed (so reopening them lands
  // where they were); dynamic ones are removed outright.
  kind: "catalog" | "dynamic";
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  isMaximized: boolean;
  // Minimized but still mounted — see renderWindow.
  minimized: boolean;
  autoFocus: boolean;
  actions: BoardWindowActions;
  children: ReactNode;
}

// One window's chrome, memoised on its own geometry. The board re-renders on
// every layout change — raising a window, opening another, finishing a drag —
// and without this each of those re-rendered *every* open window's chrome:
// WindowChromeHost, the error boundary, the title bar and its theme-aware
// icons, for every window on the desk. Geometry arrives as numbers rather
// than a style object, and the handlers are built here from `id` rather than
// passed down per render, so the memo comparison actually holds.
const BoardWindow = memo(function BoardWindow({
  id,
  kind,
  title,
  x,
  y,
  width,
  height,
  z,
  isMaximized,
  minimized,
  autoFocus,
  actions,
  children,
}: BoardWindowProps) {
  const style = useMemo(
    () => ({ left: x, top: y, width, height, zIndex: z }),
    [x, y, width, height, z],
  );

  const handleClose = useCallback(() => {
    if (kind === "catalog") {
      actions.toggle(id);
    } else {
      actions.closeWindow(id);
    }
  }, [actions, id, kind]);

  const handleMinimize = useCallback(() => {
    actions.minimize(id);
  }, [actions, id]);

  const handleMaximize = useCallback(() => {
    actions.toggleMaximize(id, actions.getBoardSize());
  }, [actions, id]);

  const handleUnsavedChangesChange = useCallback(
    (hasUnsavedChanges: boolean) => {
      actions.reportUnsavedChanges(id, hasUnsavedChanges);
    },
    [actions, id],
  );

  const handleRegisterCloseRequest = useCallback(
    (requestClose: () => void) =>
      actions.registerCloseRequest(id, requestClose),
    [actions, id],
  );

  const handlePointerDownCapture = useCallback(() => {
    actions.bringToFront(id);
  }, [actions, id]);

  const handleTitleBarPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      // Only a primary press on the bar itself drags. A press on one of its
      // buttons that moved a pixel un-maximized the window before the
      // button's own click maximized it again, so Restore did nothing; a
      // right-click whose pointerup the native menu swallowed left the
      // window following the cursor.
      // A second finger never starts a gesture of its own.
      if (
        event.button !== 0 ||
        event.isPrimary === false ||
        (event.target as Element).closest?.("button")
      ) {
        return;
      }
      const boardEl = actions.boardRef.current;
      if (!boardEl) {
        return;
      }
      const windowEl = event.currentTarget.parentElement as HTMLElement;
      actions.onGestureStart(
        actions.startDrag(
          id,
          event,
          boardEl,
          windowEl,
          (zone) => actions.onSnapZoneChange(id, zone),
          actions.onGestureEnd,
        ),
      );
    },
    [actions, id],
  );

  const handleResizeHandlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      // Primary button only, as on the title bar: a right-click's pointerup
      // goes to the native context menu, which left the resize stuck to the
      // cursor.
      if (event.button !== 0 || event.isPrimary === false) {
        return;
      }
      const boardEl = actions.boardRef.current;
      if (!boardEl) {
        return;
      }
      const windowEl = event.currentTarget.parentElement as HTMLElement;
      actions.onGestureStart(
        actions.startResize(id, event, boardEl, windowEl, actions.onGestureEnd),
      );
    },
    [actions, id],
  );

  return (
    <WindowChromeHost
      title={title}
      autoFocus={autoFocus}
      className={styles.animated}
      style={style}
      onClose={handleClose}
      onMinimize={handleMinimize}
      onMaximize={handleMaximize}
      onTitleBarDoubleClick={handleMaximize}
      isMaximized={isMaximized}
      hidden={minimized}
      onUnsavedChangesChange={handleUnsavedChangesChange}
      onRegisterCloseRequest={handleRegisterCloseRequest}
      windowId={id}
      onPointerDownCapture={handlePointerDownCapture}
      onTitleBarPointerDown={handleTitleBarPointerDown}
      onResizeHandlePointerDown={handleResizeHandlePointerDown}
    >
      {children}
    </WindowChromeHost>
  );
});

export interface DesktopBoardProps {
  campaignId: string;
  role?: CampaignRole;
  disabledWindows?: string[];
  // Whether any window currently holds unsaved work — see
  // useReportHasUnsaved for who needs it.
  onUnsavedChange?: (hasUnsaved: boolean) => void;
}

// The desk surface: icons on the wallpaper, the open windows above them, and
// the right-click menu. Window state itself is owned by CampaignDesktopPage
// via useDesktopWindowsController and reached here through
// DesktopWindowsContext — see that file for why it isn't local state.
// Nothing has keyboard focus: a window opened for the user rather than by
// them may take it without interrupting anything.
function keyboardFocusIsIdle(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}

export function DesktopBoard({
  campaignId,
  role,
  disabledWindows = [],
  onUnsavedChange,
}: DesktopBoardProps) {
  const boardRef = useRef<HTMLDivElement>(null);
  const {
    layout,
    bringToFront,
    toggle,
    minimize,
    toggleMaximize,
    startDrag,
    startResize,
    clampAll,
    registerBoard,
    getBoardSize,
    dynamicWindows,
    closeWindow,
    registerCloseRequest,
    hydrationCount,
    setWindowUnsaved,
  } = useDesktopWindows();

  // The desk element is this component's, but window actions triggered from
  // outside it (the keyboard shortcuts on CampaignDesktopPage) need its size
  // too, so it's published once here rather than measured twice.
  useEffect(() => {
    registerBoard(boardRef.current);
    return () => registerBoard(null);
  }, [registerBoard]);

  // Joined to a scalar so the catalog is rebuilt only when the disabled set
  // genuinely changes. `disabledWindows` comes straight off a GraphQL result,
  // which hands back an equal-but-new array whenever the campaign query
  // updates — and rebuilding the catalog rebuilds every window's content
  // element below, re-rendering the Leaflet map and the relationship graph
  // along with it. Window ids never contain a comma.
  const disabledKey = disabledWindows.join(",");
  const catalog = useMemo(
    () => visibleWindowCatalog(role, disabledKey ? disabledKey.split(",") : []),
    [role, disabledKey],
  );

  // Each window's content element is built once and reused across renders, so
  // a board-level state change (bringing a window to front, applying a
  // preset, opening something else) reconciles the chrome but hits React's
  // same-element bailout for everything inside it. Calling entry.render()
  // inline instead handed every window a brand-new element tree every time
  // the board re-rendered, re-rendering the Leaflet map, the relationship
  // graph and every list along with it. Dynamic windows get the same
  // treatment one level up: their content element is built once, when the
  // window is opened (see useDesktopWindowsController).
  const catalogContent = useMemo(
    () => new Map(catalog.map((entry) => [entry.id, entry.render()])),
    [catalog],
  );

  // False only during this DesktopBoard instance's very first render.
  // Windows that are already visible then are just part of the
  // initial/persisted layout for this campaign — nobody "opened" them, so
  // they shouldn't steal keyboard focus from wherever the page naturally
  // starts. A window that mounts on any later render (a toggle, a fresh
  // dynamic openWindow call) genuinely was just opened by a user action, so
  // it should get Window's autoFocus behavior — see useFocusTrap.
  const [hasRenderedOnce, setHasRenderedOnce] = useState(false);
  useEffect(() => {
    // One-shot mount-boundary flag, not state derived from props/other
    // state — the pattern react-hooks/set-state-in-effect warns against.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasRenderedOnce(true);
  }, []);
  // The same rule for a render a server hydration caused: the windows it
  // brings in were restored, not opened. Previously each one autoFocused on
  // mount, so focus landed in whichever came last in DOM order rather than
  // the top one — or anywhere the user had already put it.
  const [seenHydration, setSeenHydration] = useState(hydrationCount);
  const hydratedThisRender = hydrationCount !== seenHydration;
  useEffect(() => {
    if (hydratedThisRender) {
      // Acknowledges the hydration once its windows have mounted.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSeenHydration(hydrationCount);
    }
  }, [hydratedThisRender, hydrationCount]);
  const autoFocusNewWindows = hasRenderedOnce && !hydratedThisRender;

  // Geometry transitions are on by default — that's what makes snapping,
  // maximizing, tiling and applying a preset animate — and off for exactly
  // as long as a pointer gesture is driving the DOM directly, where a
  // transition would make dragging feel like it lags behind the cursor. The
  // flag rides on the board element and the CSS reaches down from there
  // (see .board[data-gesturing]), rather than being a class on each window:
  // this way starting or ending a gesture doesn't have to re-render every
  // open window just to change one class.
  const [gesturing, setGesturing] = useState(false);
  // Teardown for whichever pointer gesture is in flight, so unmounting the
  // board mid-drag doesn't leave its window-level listeners bound to an
  // element that no longer exists.
  const endGestureRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => endGestureRef.current?.(), []);
  // Mirrored into a ref so the resize observer below can read it without
  // listing it as a dependency, which would tear the observer down and
  // rebuild it on every drag.
  const gesturingRef = useRef(false);
  useEffect(() => {
    gesturingRef.current = gesturing;
  }, [gesturing]);
  // Passed into startDrag/startResize as onGestureEnd, so it fires from
  // *their* pointerup/pointercancel teardown — the same synchronous handler
  // that writes the committed geometry — rather than from an independently
  // registered window listener here. Two separate listeners racing to be
  // "first on pointerup" was exactly why a snapped/moved window used to
  // blink at its pre-drag position: whichever one reconciled first painted
  // with the transition re-enabled but the geometry not yet updated (or vice
  // versa), so the browser animated the gap between them.
  const handleGestureEnd = useCallback(() => setGesturing(false), []);

  // Window geometry is absolute pixels, so the board shrinking out from under
  // it — a resized browser, a devtools panel, or simply loading a layout that
  // was saved on a wider screen — can strand a window where its title bar is
  // off the desk and ungrabbable. Debounced because a drag of the browser's
  // own edge fires this continuously, and skipped mid-gesture: startDrag and
  // startResize already clamp, and committing layout state during a gesture
  // is exactly the per-pointermove re-render they exist to avoid. `gesturing`
  // is read through a ref so this observer isn't torn down and rebuilt on
  // every drag.
  useEffect(() => {
    const el = boardRef.current;
    if (!el) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (gesturingRef.current) {
          return;
        }
        clampAll({ width: el.clientWidth, height: el.clientHeight });
      }, RESIZE_DEBOUNCE_MS);
    });

    // Fires immediately with the board's current size, which doubles as the
    // on-mount pass for a layout restored from a bigger screen.
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [clampAll]);

  // The preview holds a rect rather than the zone it came from: measuring the
  // board is a ref read, which belongs in the gesture callback that fires it,
  // not in render.
  const [ghost, setGhost] = useState<WindowGeometry | null>(null);
  const ghostZ = Object.values(layout).reduce(
    (top, entry) => Math.max(top, entry.z ?? 0),
    0,
  );
  const handleSnapZoneChange = useCallback(
    (id: string, zone: SnapZone | null) => {
      setGhost(
        zone
          ? geometryForZone(zone, getBoardSize(), minWindowHeight(id))
          : null,
      );
    },
    [getBoardSize],
  );

  // Windows whose content currently reports unsaved changes. A minimized one
  // of these stays mounted (hidden) instead of unmounting with its draft.
  const [unsavedIds, setUnsavedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const reportUnsavedChanges = useCallback(
    (id: string, hasUnsavedChanges: boolean) => {
      setWindowUnsaved?.(id, hasUnsavedChanges);
      setUnsavedIds((current) => {
        if (current.has(id) === hasUnsavedChanges) {
          return current;
        }
        const next = new Set(current);
        if (hasUnsavedChanges) {
          next.add(id);
        } else {
          next.delete(id);
        }
        return next;
      });
    },
    [setWindowUnsaved],
  );

  useReportHasUnsaved(unsavedIds.size > 0, onUnsavedChange);

  const handleGestureStart = useCallback((endGesture: () => void) => {
    endGestureRef.current = endGesture;
    setGesturing(true);
  }, []);

  // Stable for the life of the board (every member is a stable callback or a
  // ref), so the memoised windows below never re-render on account of it.
  const actions = useMemo<BoardWindowActions>(
    () => ({
      bringToFront,
      minimize,
      toggleMaximize,
      toggle,
      closeWindow,
      startDrag,
      startResize,
      getBoardSize,
      onSnapZoneChange: handleSnapZoneChange,
      boardRef,
      onGestureStart: handleGestureStart,
      onGestureEnd: handleGestureEnd,
      reportUnsavedChanges,
      registerCloseRequest,
    }),
    [
      bringToFront,
      closeWindow,
      getBoardSize,
      handleGestureEnd,
      handleGestureStart,
      handleSnapZoneChange,
      minimize,
      registerCloseRequest,
      reportUnsavedChanges,
      startDrag,
      startResize,
      toggle,
      toggleMaximize,
    ],
  );

  function renderWindow(
    id: string,
    kind: "catalog" | "dynamic",
    title: string,
    content: ReactNode,
    focusIfIdle = false,
  ) {
    const windowLayout = layout[id];
    // Minimized windows stay in the layout (and on the taskbar) but leave the
    // board entirely — unmounting rather than hiding keeps a rolled-down
    // Leaflet map or relationship graph from re-rendering behind the scenes.
    // Except one holding unsaved work: minimize goes around the close
    // confirm, so unmounting it silently threw the draft away. That one
    // stays mounted, hidden, until it is restored or closed.
    if (!windowLayout || windowLayout.hidden) {
      return null;
    }
    const minimized = Boolean(windowLayout.minimized);
    if (minimized && !unsavedIds.has(id)) {
      return null;
    }

    return (
      <BoardWindow
        key={id}
        id={id}
        kind={kind}
        title={title}
        autoFocus={
          autoFocusNewWindows && (!focusIfIdle || keyboardFocusIsIdle())
        }
        x={windowLayout.x}
        y={windowLayout.y}
        width={windowLayout.width}
        height={windowLayout.height}
        z={windowLayout.z}
        isMaximized={Boolean(windowLayout.maximized)}
        minimized={minimized}
        actions={actions}
      >
        {content}
      </BoardWindow>
    );
  }

  return (
    <div
      className={styles.board}
      ref={boardRef}
      data-testid="desktop-board"
      data-gesturing={gesturing ? "true" : undefined}
    >
      <DesktopIcons role={role} disabledWindows={disabledWindows} />

      {/* The ghost shares the dragged window's z — the drag raised it to
          the top — and is rendered before every window, so at equal z the
          dragged window still paints over it while every other window (lower
          z) paints under it. A fixed --z-window-base put it behind any window
          that had been raised a few times. */}
      {ghost ? (
        <div
          className={styles.snapGhost}
          aria-hidden="true"
          style={{
            left: ghost.x,
            top: ghost.y,
            width: ghost.width,
            height: ghost.height,
            zIndex: ghostZ,
          }}
        />
      ) : null}

      {catalog.map((entry) =>
        renderWindow(
          entry.id,
          "catalog",
          entry.title,
          catalogContent.get(entry.id),
        ),
      )}

      {Object.entries(dynamicWindows).map(([id, dynamicEntry]) =>
        renderWindow(
          id,
          "dynamic",
          dynamicEntry.title,
          dynamicEntry.content,
          dynamicEntry.focusIfIdle,
        ),
      )}

      <DesktopContextMenu
        boardRef={boardRef}
        campaignId={campaignId}
        role={role}
        disabledWindows={disabledWindows}
      />
    </div>
  );
}
