import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react";
import { isSamePointer } from "../lib/samePointer";

/**
 * Drag-to-reorder for a vertical list of rows.
 *
 * Modelled on useDesktopLayout's startDrag, and for the same reasons: window
 * listeners rather than pointer capture (nothing in this app uses capture),
 * measurements cached once at gesture start rather than read per move, DOM
 * written directly during the drag with React state touched only at the
 * boundaries, and a teardown the caller can run if it unmounts mid-gesture.
 *
 * There is no drag-and-drop library in this repo, and this is deliberately not
 * the place to introduce one — the whole gesture is ~150 lines and shares its
 * shape with the window dragging already here.
 */

/**
 * How far the pointer must travel before this counts as a drag rather than a
 * click. Below it nothing happens at all, so the browser's own click still
 * fires and a tap on a row opens it as usual. startDrag's "did it ever move"
 * check is not enough here: a pixel of mouse jitter while clicking must not
 * reorder a timeline.
 */
const DRAG_THRESHOLD_PX = 6;

/** How close to the container's edge the pointer auto-scrolls, and how fast. */
const AUTO_SCROLL_EDGE_PX = 28;
const AUTO_SCROLL_STEP_PX = 8;

interface RowRect {
  id: string;
  el: HTMLElement;
  /**
   * Offsets, not viewport rects, so they stay valid while auto-scroll moves
   * the container underneath the pointer. Converting the pointer into the same
   * space costs one subtraction per move and no layout read.
   */
  top: number;
  height: number;
}

export interface ListReorderOptions {
  /** The scrolling element the rows live in. */
  containerRef: RefObject<HTMLElement | null>;
  /** Row ids in displayed order. Each row element needs data-reorder-id. */
  itemIds: string[];
  /** False while filtering, or when the viewer may not reorder. */
  enabled: boolean;
  /** Applied to the row being dragged. */
  draggingClassName: string;
  /** Applied to the row the dragged one would land after. */
  dropIndicatorClassName: string;
  /**
   * Fires once, on a committed drop.
   *
   * `afterId` is the id the moved row now follows, or null when it went to the
   * front — computed from the list *after* the move, which is the only way it
   * comes out right when dragging downward.
   */
  onMove: (movedId: string, afterId: string | null, nextIds: string[]) => void;
}

export interface ListReorder {
  /** Spread onto each row's drag handle. */
  handleProps: (id: string) => {
    "data-reorder-handle": string;
    onPointerDown: (event: ReactPointerEvent) => void;
    onKeyDown: (event: ReactKeyboardEvent) => void;
    onBlur: (event: ReactFocusEvent) => void;
  };
  /**
   * What the last keyboard move did, for an aria-live region — "Moved to
   * position 3 of 12". Empty until one happens. Render it; nothing announces
   * a reorder otherwise.
   */
  announcement: string;
  /** The row currently being dragged, or null. */
  draggingId: string | null;
  /**
   * True exactly once after a real drag, so a row's onClick can bail instead
   * of opening a window the user never asked for. Read-and-clear.
   */
  consumeSuppressedClick: () => boolean;
}

/** The order after moving `movedId` to sit at `targetIndex`. */
function reorder(
  itemIds: string[],
  movedId: string,
  targetIndex: number,
): string[] {
  const next = itemIds.filter((id) => id !== movedId);
  const clamped = Math.max(0, Math.min(targetIndex, next.length));

  next.splice(clamped, 0, movedId);

  return next;
}

/**
 * The anchor to send to the API: whatever ends up directly above the moved row
 * once it has landed. Derived from the post-move list on purpose — taking it
 * from the pre-move list is off by one for every downward drag.
 */
function anchorFor(nextIds: string[], movedId: string): string | null {
  return nextIds[nextIds.indexOf(movedId) - 1] ?? null;
}

export function useListReorder({
  containerRef,
  itemIds,
  enabled,
  draggingClassName,
  dropIndicatorClassName,
  onMove,
}: ListReorderOptions): ListReorder {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // The handle a keyboard move should hand focus back to. React re-orders a
  // keyed list by moving DOM nodes, and a moved node that holds focus loses
  // it — after ArrowDown the next ArrowDown would land on <body>. Held until
  // focus genuinely goes elsewhere (a blur with somewhere to go), since the
  // optimistic re-render and the refetch after it can each move the row.
  const refocusIdRef = useRef<string | null>(null);
  const teardownRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);

  // Read through refs so the pointerdown callback keeps a stable identity —
  // rebuilding it would hand every row a new handler on each render — while a
  // gesture in flight still sees the current list rather than the one that
  // existed when it started. Synced in an effect rather than during render,
  // following useDesktopLayout's layoutRef; writing a ref mid-render is not
  // safe under concurrent rendering.
  const itemIdsRef = useRef(itemIds);
  const onMoveRef = useRef(onMove);
  // Read at drop as well as at pointerdown: a filter typed mid-drag hides rows
  // between the ones on screen, which is exactly when a drop stops naming one
  // unambiguous slot.
  const enabledRef = useRef(enabled);

  useEffect(() => {
    itemIdsRef.current = itemIds;
    onMoveRef.current = onMove;
    enabledRef.current = enabled;
  }, [itemIds, onMove, enabled]);

  // A gesture outlives any single render, so unmounting mid-drag has to drop
  // the window listeners itself.
  useEffect(() => () => teardownRef.current?.(), []);

  const commit = useCallback((movedId: string, targetIndex: number) => {
    const nextIds = reorder(itemIdsRef.current, movedId, targetIndex);

    if (nextIds.join() === itemIdsRef.current.join()) {
      return;
    }

    onMoveRef.current(movedId, anchorFor(nextIds, movedId), nextIds);
  }, []);

  /**
   * Commits a drop by the row it landed after, not by index. The drop target
   * is measured against the rows on screen when the gesture began; the list
   * can change underneath a drag (a live update adds or removes an event, or
   * a row was never in the DOM to measure), and an index into the old rows
   * then names a different slot in the new list.
   */
  const commitAfter = useCallback(
    (movedId: string, afterId: string | null) => {
      const current = itemIdsRef.current;
      const without = current.filter((itemId) => itemId !== movedId);
      const anchorIndex = afterId === null ? -1 : without.indexOf(afterId);

      // The anchor went away mid-drag: there is no honest place to put it.
      if (afterId !== null && anchorIndex === -1) {
        return;
      }

      commit(movedId, anchorIndex + 1);
    },
    [commit],
  );

  const onPointerDown = useCallback(
    (id: string, event: ReactPointerEvent) => {
      const container = containerRef.current;

      if (!enabled || !container || !event.isPrimary) {
        return;
      }

      // Right/middle click is not a drag.
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }

      const rows: RowRect[] = itemIdsRef.current
        .map((itemId) => {
          const el = container.querySelector<HTMLElement>(
            `[data-reorder-id="${CSS.escape(itemId)}"]`,
          );

          return el
            ? { id: itemId, el, top: el.offsetTop, height: el.offsetHeight }
            : null;
        })
        .filter((row): row is RowRect => row !== null);

      const fromIndex = rows.findIndex((row) => row.id === id);

      if (fromIndex === -1) {
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const moved = rows[fromIndex];
      // The list as it will exist once the row is lifted out of it. Every
      // index below is into *this* array, never into `rows` — mixing the two
      // coordinate spaces is the off-by-one this gesture invites, since
      // removing the moved row shifts everything after it left by one.
      const without = rows.filter((row) => row.id !== id);
      const startY = event.clientY;
      const { pointerId } = event;

      let armed = false;
      let targetIndex = fromIndex;
      let indicated: HTMLElement | null = null;
      let lastClientY = startY;
      let scrollFrame: number | null = null;

      function contentY(clientY: number): number {
        return clientY - containerRect.top + container!.scrollTop;
      }

      /**
       * Where the row would be inserted into `without`, given the pointer.
       *
       * The gap is found against the original layout — those are the rects on
       * screen — then converted: a gap past the moved row's old slot is one
       * lower once that row is gone.
       */
      function indexFor(y: number): number {
        const gapIndex = rows.findIndex((row) => y < row.top + row.height / 2);
        const gap = gapIndex === -1 ? rows.length : gapIndex;

        return gap > fromIndex ? gap - 1 : gap;
      }

      function paintIndicator() {
        // The row the dragged one will sit directly after — nothing when it
        // is heading for the front.
        const next = targetIndex > 0 ? without[targetIndex - 1].el : null;

        if (next === indicated) {
          return;
        }

        indicated?.classList.remove(dropIndicatorClassName);
        next?.classList.add(dropIndicatorClassName);
        indicated = next;
      }

      function applyPointer() {
        const y = contentY(lastClientY);

        moved.el.style.transform = `translate3d(0, ${y - (moved.top + moved.height / 2)}px, 0)`;

        const nextIndex = indexFor(y);

        if (nextIndex !== targetIndex) {
          targetIndex = nextIndex;
          paintIndicator();
        }
      }

      // Without this a list taller than its container cannot be dragged past
      // one screenful.
      function stepAutoScroll() {
        scrollFrame = null;

        const fromTop = lastClientY - containerRect.top;
        const fromBottom = containerRect.bottom - lastClientY;
        const delta =
          fromTop < AUTO_SCROLL_EDGE_PX
            ? -AUTO_SCROLL_STEP_PX
            : fromBottom < AUTO_SCROLL_EDGE_PX
              ? AUTO_SCROLL_STEP_PX
              : 0;

        if (delta === 0) {
          return;
        }

        container!.scrollTop += delta;
        applyPointer();
        scrollFrame = requestAnimationFrame(stepAutoScroll);
      }

      function handleMove(moveEvent: PointerEvent) {
        if (!isSamePointer(moveEvent, pointerId)) {
          return;
        }
        lastClientY = moveEvent.clientY;

        if (!armed) {
          if (Math.abs(moveEvent.clientY - startY) < DRAG_THRESHOLD_PX) {
            return;
          }

          armed = true;
          setDraggingId(id);
          moved.el.classList.add(draggingClassName);
          moved.el.style.willChange = "transform";
        }

        // Stops the browser turning the drag into a text selection or a
        // scroll gesture once it is clearly a drag.
        moveEvent.preventDefault();
        applyPointer();

        if (scrollFrame === null) {
          scrollFrame = requestAnimationFrame(stepAutoScroll);
        }
      }

      function clearGestureStyles() {
        moved.el.style.transform = "";
        moved.el.style.willChange = "";
        moved.el.classList.remove(draggingClassName);
        indicated?.classList.remove(dropIndicatorClassName);
        indicated = null;
      }

      function detach() {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleCancel);

        if (scrollFrame !== null) {
          cancelAnimationFrame(scrollFrame);
          scrollFrame = null;
        }

        teardownRef.current = null;
      }

      function handleUp(upEvent: PointerEvent) {
        if (!isSamePointer(upEvent, pointerId)) {
          return;
        }
        const committed = armed;
        const landedAt = targetIndex;

        detach();
        clearGestureStyles();
        setDraggingId(null);

        if (committed && enabledRef.current) {
          // The click that follows this pointerup belongs to the drag, not to
          // the row underneath it. That click is dispatched on the common
          // ancestor of the handle and wherever the pointer was released, so
          // the title's onClick usually never runs to consume the flag —
          // expire it once this event task is over, or it would swallow the
          // next genuine click on any title.
          suppressClickRef.current = true;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
          commitAfter(id, landedAt > 0 ? without[landedAt - 1].id : null);
        }
      }

      // A gesture the OS took away (a system menu, a call) is abandoned, not
      // guessed at — nothing commits.
      function handleCancel(cancelEvent: PointerEvent) {
        if (!isSamePointer(cancelEvent, pointerId)) {
          return;
        }
        detach();
        clearGestureStyles();
        setDraggingId(null);
      }

      window.addEventListener("pointermove", handleMove, { passive: false });
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleCancel);
      teardownRef.current = () => {
        detach();
        clearGestureStyles();
      };
    },
    [
      commitAfter,
      containerRef,
      draggingClassName,
      dropIndicatorClassName,
      enabled,
    ],
  );

  // The only way to reorder without a pointer. CombatWindow reached for arrow
  // buttons for the same reason; here the handle itself takes the keys.
  const onKeyDown = useCallback(
    (id: string, event: ReactKeyboardEvent) => {
      if (!enabled) {
        return;
      }

      const direction =
        event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;

      if (direction === 0) {
        return;
      }

      const from = itemIdsRef.current.indexOf(id);

      if (from === -1) {
        return;
      }

      const to = from + direction;

      if (to < 0 || to >= itemIdsRef.current.length) {
        return;
      }

      event.preventDefault();
      refocusIdRef.current = id;
      commit(id, to);
      // 1-based for people, and the length of the list the move happened in.
      setAnnouncement(
        `Moved to position ${to + 1} of ${itemIdsRef.current.length}`,
      );
    },
    [commit, enabled],
  );

  // Every render, not only when itemIds changes: the node can be moved by any
  // re-render that reorders the list, and the check is one query when there is
  // nothing pending.
  useLayoutEffect(() => {
    const id = refocusIdRef.current;
    const container = containerRef.current;

    if (id === null || !container) {
      return;
    }

    const handle = container.querySelector<HTMLElement>(
      `[data-reorder-id="${CSS.escape(id)}"] [data-reorder-handle]`,
    );

    if (handle && document.activeElement !== handle) {
      handle.focus();
    }
  });

  const onBlur = useCallback((id: string, event: ReactFocusEvent) => {
    if (refocusIdRef.current !== id) {
      return;
    }
    // The user tabbed or clicked away: that ends the hand-back.
    if (event.relatedTarget !== null) {
      refocusIdRef.current = null;
      return;
    }
    // Nowhere to go is ambiguous. React moving the node blurs it this way, and
    // the layout effect above focuses it again before the commit is over; a
    // click on something that can't take focus does too, and nothing brings
    // the focus back. So look once the current work is done.
    const handle = event.currentTarget;
    queueMicrotask(() => {
      if (refocusIdRef.current === id && document.activeElement !== handle) {
        refocusIdRef.current = null;
      }
    });
  }, []);

  const handleProps = useCallback(
    (id: string) => ({
      "data-reorder-handle": "",
      onPointerDown: (event: ReactPointerEvent) => {
        // A pointer gesture is not a keyboard move; stop handing focus back.
        refocusIdRef.current = null;
        onPointerDown(id, event);
      },
      onKeyDown: (event: ReactKeyboardEvent) => onKeyDown(id, event),
      onBlur: (event: ReactFocusEvent) => onBlur(id, event),
    }),
    [onBlur, onKeyDown, onPointerDown],
  );

  const consumeSuppressedClick = useCallback(() => {
    const suppressed = suppressClickRef.current;
    suppressClickRef.current = false;

    return suppressed;
  }, []);

  return { handleProps, draggingId, consumeSuppressedClick, announcement };
}
