import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { isSamePointer } from "../lib/samePointer";

/**
 * Drag an item from the Explorer's content pane onto a folder in its tree.
 *
 * Modelled on useListReorder, and for the reasons its header gives: window
 * listeners rather than pointer capture, the DOM written directly during the
 * gesture with React state touched only at the boundaries, and a teardown the
 * caller can run if it unmounts mid-drag. Still no drag-and-drop library —
 * dropping onto a target is a smaller gesture than reordering a list, not a
 * larger one.
 *
 * Where it differs from reordering, which is where this would otherwise go
 * wrong: the target is a row rather than a gap between rows, so there is no
 * rect cache to keep — the tree scrolls and folds mid-drag, and any geometry
 * measured at gesture start would be stale by the drop. Hit-testing goes
 * through elementFromPoint on every move instead, which is one call against a
 * tree of a few dozen rows.
 */

/**
 * How far the pointer must travel before this counts as a drag.
 *
 * The same 6px useListReorder uses, for the same reason: below it nothing
 * happens at all, so the browser's own click still fires and a click on a row
 * opens the item as it always did.
 */
const DRAG_THRESHOLD_PX = 6;

/** How long a folded branch must be hovered before it opens under the drag. */
const HOVER_EXPAND_MS = 600;

export interface ExplorerDragOptions {
  /**
   * False where a drag is the wrong gesture or the viewer may not move
   * anything. Explorer passes false on coarse pointers: a drag there competes
   * with scrolling the pane, and the tree is a drawer that is closed anyway —
   * the row menu's "Move to…" is the path on touch, and is the reason this
   * hook is an enhancement rather than the only way to move a note.
   */
  enabled: boolean;
  /** Whether this item may be filed under this node. */
  canDrop: (itemId: string, nodeId: string) => boolean;
  onDrop: (itemId: string, nodeId: string) => void;
  /** Asked to unfold a branch the pointer has rested on. */
  onHoverExpand?: (nodeId: string) => void;
  /** Marks the row being dragged, and the folder it would land in. */
  draggingClassName: string;
  dropTargetClassName: string;
}

export interface ExplorerDrag {
  /** Spread onto each item in the content pane. */
  itemProps: (id: string) => {
    onPointerDown: (event: ReactPointerEvent) => void;
  };
  draggingId: string | null;
  /**
   * True exactly once after a real drag, so an item's onClick can bail rather
   * than opening a window nobody asked for. Read-and-clear, as in
   * useListReorder.
   */
  consumeSuppressedClick: () => boolean;
}

/** The tree row under the pointer, if any, as the node id it carries. */
function nodeIdAt(x: number, y: number): string | null {
  const row = document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>('[role="treeitem"]');
  return row?.dataset.rovingId ?? null;
}

export function useExplorerDrag({
  enabled,
  canDrop,
  onDrop,
  onHoverExpand,
  draggingClassName,
  dropTargetClassName,
}: ExplorerDragOptions): ExplorerDrag {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const teardownRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);

  // Read through refs so the pointerdown callback keeps a stable identity —
  // rebuilding it would hand every row a new handler on each render — while a
  // gesture already in flight still sees the current rules.
  const canDropRef = useRef(canDrop);
  const onDropRef = useRef(onDrop);
  const onHoverExpandRef = useRef(onHoverExpand);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    canDropRef.current = canDrop;
    onDropRef.current = onDrop;
    onHoverExpandRef.current = onHoverExpand;
    enabledRef.current = enabled;
  }, [canDrop, onDrop, onHoverExpand, enabled]);

  // A gesture outlives any single render, so unmounting mid-drag drops its
  // own window listeners.
  useEffect(() => () => teardownRef.current?.(), []);

  const onPointerDown = useCallback(
    (itemId: string, event: ReactPointerEvent) => {
      if (!enabledRef.current || !event.isPrimary) {
        return;
      }
      // Right and middle click are not drags — and right-click is the row's
      // own context menu.
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }

      // Cleared at the start of every gesture, not only when consumed. The
      // click that follows a drop is dispatched on the common ancestor of the
      // pointerdown and pointerup targets — the tree row's parent, not the
      // item — so the item's own onClick never runs to consume the flag, and
      // a pointercancel produces no click at all. Left to the consumer alone
      // it would go stale and swallow the *next* click on any row.
      suppressClickRef.current = false;

      const startX = event.clientX;
      const startY = event.clientY;
      const { pointerId } = event;
      const source = event.currentTarget as HTMLElement;

      let armed = false;
      let target: HTMLElement | null = null;
      let targetNodeId: string | null = null;
      let hoverTimer: ReturnType<typeof setTimeout> | null = null;
      let hoveredNodeId: string | null = null;

      function clearHoverTimer() {
        if (hoverTimer !== null) {
          clearTimeout(hoverTimer);
          hoverTimer = null;
        }
      }

      function clearTarget() {
        target?.classList.remove(dropTargetClassName);
        target = null;
        targetNodeId = null;
      }

      function handleMove(moveEvent: PointerEvent) {
        if (!isSamePointer(moveEvent, pointerId)) {
          return;
        }
        if (!armed) {
          const travelled = Math.hypot(
            moveEvent.clientX - startX,
            moveEvent.clientY - startY,
          );
          if (travelled < DRAG_THRESHOLD_PX) {
            return;
          }
          armed = true;
          setDraggingId(itemId);
          source.classList.add(draggingClassName);
        }

        const nodeId = nodeIdAt(moveEvent.clientX, moveEvent.clientY);

        // Resting on a folded branch opens it, so filing something deep does
        // not mean unfolding the tree first with the other hand.
        if (nodeId !== hoveredNodeId) {
          hoveredNodeId = nodeId;
          clearHoverTimer();
          if (nodeId) {
            hoverTimer = setTimeout(() => {
              onHoverExpandRef.current?.(nodeId);
            }, HOVER_EXPAND_MS);
          }
        }

        if (nodeId === targetNodeId) {
          return;
        }
        clearTarget();

        // The row lights up only where the drop would be taken. A target that
        // highlights and then refuses is worse than one that never offered.
        if (nodeId && canDropRef.current(itemId, nodeId)) {
          const row = document.querySelector<HTMLElement>(
            `[role="treeitem"][data-roving-id="${CSS.escape(nodeId)}"]`,
          );
          if (row) {
            row.classList.add(dropTargetClassName);
            target = row;
            targetNodeId = nodeId;
          }
        }
      }

      function teardown() {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleCancel);
        clearHoverTimer();
        clearTarget();
        source.classList.remove(draggingClassName);
        teardownRef.current = null;
        setDraggingId(null);
      }

      function handleUp(upEvent: PointerEvent) {
        if (!isSamePointer(upEvent, pointerId)) {
          return;
        }
        const dropped = armed ? targetNodeId : null;
        // Suppress the click only when one is actually coming to the item.
        // A click is dispatched on the common ancestor of the pointerdown and
        // pointerup targets, so a drag that ended over the tree produces no
        // click on the source at all — setting the flag there would leave it
        // standing until some later, unrelated click ate it. A drag that
        // ended back over its own row does produce one, and that is the click
        // that must not open anything.
        // instanceof Node, not a cast: a pointerup can land on the window
        // itself when the gesture leaves the viewport, and Node.contains
        // throws on anything that is not a node.
        const upTarget = upEvent.target;
        suppressClickRef.current =
          armed && upTarget instanceof Node && source.contains(upTarget);
        teardown();
        if (dropped) {
          onDropRef.current(itemId, dropped);
        }
      }

      function handleCancel(cancelEvent: PointerEvent) {
        if (!isSamePointer(cancelEvent, pointerId)) {
          return;
        }
        // A pointercancel is followed by no click at all.
        teardown();
      }

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleCancel);
      teardownRef.current = teardown;
    },
    [draggingClassName, dropTargetClassName],
  );

  const itemProps = useCallback(
    (id: string) => ({
      onPointerDown: (event: ReactPointerEvent) => onPointerDown(id, event),
    }),
    [onPointerDown],
  );

  const consumeSuppressedClick = useCallback(() => {
    const suppressed = suppressClickRef.current;
    suppressClickRef.current = false;
    return suppressed;
  }, []);

  return { itemProps, draggingId, consumeSuppressedClick };
}
