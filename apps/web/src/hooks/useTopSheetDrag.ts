import { useCallback, useEffect, useRef } from "react";
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react";

// Below this the pointer hasn't really moved: the sequence is a tap, and the
// opener's existing onClick toggle handles it untouched. At or past it the
// drag takes over and the trailing click is suppressed.
const DRAG_ACTIVATION_PX = 10;

// A drag commits (opens/closes the sheet) when it travels at least this far
// — or this fraction of the panel's height, whichever is larger, so a short
// sheet doesn't commit on what was barely more than a tap's jitter.
const COMMIT_MIN_PX = 64;
const COMMIT_FRACTION = 0.35;

// A fast flick in the committing direction counts regardless of distance,
// same as Android's shade. Measured over the last two move samples.
const FLING_VELOCITY_PX_MS = 0.5;

// Sideways slop before an unactivated drag is written off as a horizontal
// gesture (the edge-swipe back, a stray pan) rather than a sheet pull.
const HORIZONTAL_TOLERANCE_PX = 16;

// How long after a drag's pointerup its synthesized click (when the browser
// produces one at all) may still arrive and be swallowed. Browsers dispatch
// it in the same task as the pointerup or right after; anything later is a
// separate tap.
const CLICK_SUPPRESS_WINDOW_MS = 300;

// The opener (status bar) and the sheet header both contain their own
// buttons and menus; a drag that starts on one of those belongs to it, not
// to the sheet. Shared with MobileDesktop's tap guard so the tap and drag
// paths can't drift on what counts as "the bar's own control".
export const INTERACTIVE_SELECTOR = "button, a, input, select, [role='button']";

export interface TopSheetDragOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The sheet's panel element — measured for thresholds and moved
  // imperatively while the finger is down.
  panelRef: RefObject<HTMLElement | null>;
  enabled?: boolean;
  // Interactive-descendant selector whose matches never start a drag.
  ignoreStartOn?: string;
}

interface Gesture {
  pointerId: number;
  startY: number;
  startX: number;
  panelHeight: number;
  // true once past DRAG_ACTIVATION_PX — the panel follows the finger and
  // the trailing click is suppressed from here on.
  activated: boolean;
  // "open" drags down from the opener; "close" drags up from the handle.
  direction: "open" | "close";
  lastY: number;
  lastTime: number;
  prevY: number;
  prevTime: number;
}

function setInlineTransform(panel: HTMLElement, translateY: number) {
  // Imperative on purpose: a move event per frame through React state would
  // re-render the whole shell at finger speed (and MobileStatusBar already
  // re-renders every clock tick) — writing the style directly costs nothing
  // and can't be interrupted by unrelated renders.
  panel.style.transition = "none";
  panel.style.transform = `translateY(${translateY}px)`;
}

function clearInlineTransform(panel: HTMLElement) {
  panel.style.transition = "";
  panel.style.transform = "";
}

// Drag-to-open / drag-to-close for MobileTopSheet, in the shape of Android's
// notification shade. The old drawer gesture was removed because it started
// at the top of the *viewport* dragging down — indistinguishable from the
// browser's pull-to-refresh, and a missed pull reloaded the app. This one is
// anchored to elements instead: it only ever starts on the status bar (which
// declares touch-action: none, so the browser never begins a native scroll
// or refresh from it) or on the sheet's own handle. Same layered defense as
// useEdgeSwipeBack's edge gutter.
//
// Additive only: tap-to-toggle, Enter/Space, Back, backdrop and the X button
// all still work — the gesture is never the only way to reach anything.
export function useTopSheetDrag({
  open,
  onOpenChange,
  panelRef,
  enabled = true,
  ignoreStartOn = INTERACTIVE_SELECTOR,
}: TopSheetDragOptions) {
  const gestureRef = useRef<Gesture | null>(null);
  const teardownRef = useRef<(() => void) | null>(null);
  // A drag that activated must swallow the synthetic click that follows
  // pointerup, or the opener's onClick would immediately toggle the sheet
  // right back.
  // When (performance.now()) the click a finished drag may produce stops
  // being swallowed. A deadline rather than a flag: touch browsers fire no
  // click at all after a touch that moved past the tap slop, so a flag set
  // on pointerup stayed armed and ate the user's next real tap — the
  // drawer's Close button, or a status-bar control.
  const suppressClickUntilRef = useRef(0);
  // Read through refs inside the listeners so changing identities don't
  // re-register anything mid-gesture — same reasoning as useEdgeSwipeBack
  // (MobileDesktop redefines its handlers every render).
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  const endGesture = useCallback(() => {
    gestureRef.current = null;
    teardownRef.current?.();
    teardownRef.current = null;
  }, []);

  // pointercancel never fires pointerup, and an unmount mid-gesture fires
  // neither — both must unbind (same pairing as useEdgeSwipeBack).
  useEffect(() => () => teardownRef.current?.(), []);

  const beginGesture = useCallback(
    (event: ReactPointerEvent<HTMLElement>, direction: "open" | "close") => {
      if (!event.isPrimary || event.pointerType === "mouse") {
        return;
      }
      // A new touch is a new interaction; nothing from the last drag carries.
      suppressClickUntilRef.current = 0;
      // A second finger landing mid-drag is a pinch, not a pull.
      if (gestureRef.current) {
        endGesture();
        return;
      }
      const startTarget = event.target as HTMLElement;
      const interactive = startTarget.closest(ignoreStartOn);
      if (interactive !== null && interactive !== event.currentTarget) {
        return;
      }
      const panel = panelRef.current;
      if (!panel) {
        return;
      }
      // Measurable even while translated offscreen — transforms don't
      // change an element's layout box.
      const panelHeight = panel.getBoundingClientRect().height;
      if (panelHeight <= 0) {
        return;
      }

      gestureRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startX: event.clientX,
        panelHeight,
        activated: false,
        direction,
        lastY: event.clientY,
        lastTime: event.timeStamp,
        prevY: event.clientY,
        prevTime: event.timeStamp,
      };

      function progressOf(moveY: number): number {
        const gesture = gestureRef.current;
        if (!gesture) {
          return 0;
        }
        const delta =
          gesture.direction === "open"
            ? moveY - gesture.startY
            : gesture.startY - moveY;
        return Math.max(0, delta);
      }

      function handleMove(moveEvent: globalThis.PointerEvent) {
        const gesture = gestureRef.current;
        const panelEl = panelRef.current;
        if (!gesture || !panelEl || moveEvent.pointerId !== gesture.pointerId) {
          return;
        }

        const progress = progressOf(moveEvent.clientY);
        const dx = Math.abs(moveEvent.clientX - gesture.startX);

        if (!gesture.activated) {
          // Sideways before downward/upward: some other gesture's drag.
          if (dx >= HORIZONTAL_TOLERANCE_PX && dx > progress) {
            endGesture();
            return;
          }
          if (progress < DRAG_ACTIVATION_PX || progress <= dx) {
            return;
          }
          gesture.activated = true;
        }

        gesture.prevY = gesture.lastY;
        gesture.prevTime = gesture.lastTime;
        gesture.lastY = moveEvent.clientY;
        gesture.lastTime = moveEvent.timeStamp;

        const travel = Math.min(progress, gesture.panelHeight);
        setInlineTransform(
          panelEl,
          gesture.direction === "open" ? travel - gesture.panelHeight : -travel,
        );
      }

      function handleUp(upEvent: globalThis.PointerEvent) {
        const gesture = gestureRef.current;
        const panelEl = panelRef.current;
        if (!gesture || upEvent.pointerId !== gesture.pointerId) {
          return;
        }
        const { activated, direction, panelHeight } = gesture;
        const progress = progressOf(upEvent.clientY);
        const elapsed = gesture.lastTime - gesture.prevTime;
        const signedVelocity =
          elapsed > 0 ? (gesture.lastY - gesture.prevY) / elapsed : 0;
        // Downward velocity commits an open, upward commits a close.
        const flingVelocity =
          direction === "open" ? signedVelocity : -signedVelocity;
        endGesture();

        if (!panelEl || !activated) {
          return;
        }
        suppressClickUntilRef.current =
          performance.now() + CLICK_SUPPRESS_WINDOW_MS;

        const commitDistance = Math.max(
          COMMIT_MIN_PX,
          COMMIT_FRACTION * panelHeight,
        );
        const committed =
          progress >= commitDistance || flingVelocity >= FLING_VELOCITY_PX_MS;

        if (!committed) {
          // Snap back: dropping the inline override re-enables the CSS
          // transition toward wherever data-open says rest is.
          clearInlineTransform(panelEl);
          return;
        }

        onOpenChangeRef.current(direction === "open");
        // The state flip lands in the DOM (data-open changes) before the
        // next frame paints; clearing the override then lets the CSS
        // transition carry the panel from the finger's last position to
        // rest instead of teleporting it.
        requestAnimationFrame(() => {
          clearInlineTransform(panelEl);
        });
      }

      function handleCancel(cancelEvent: globalThis.PointerEvent) {
        const gesture = gestureRef.current;
        if (!gesture || cancelEvent.pointerId !== gesture.pointerId) {
          return;
        }
        endGesture();
        const panelEl = panelRef.current;
        if (panelEl) {
          clearInlineTransform(panelEl);
        }
      }

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleCancel);
      teardownRef.current = () => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleCancel);
      };
    },
    [endGesture, ignoreStartOn, panelRef],
  );

  const onOpenerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || open) {
        return;
      }
      beginGesture(event, "open");
    },
    [beginGesture, enabled, open],
  );

  const onHandlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || !open) {
        return;
      }
      beginGesture(event, "close");
    },
    [beginGesture, enabled, open],
  );

  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    const until = suppressClickUntilRef.current;
    suppressClickUntilRef.current = 0;
    if (performance.now() > until) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, []);

  return {
    openerProps: { onPointerDown: onOpenerPointerDown, onClickCapture },
    handleProps: { onPointerDown: onHandlePointerDown, onClickCapture },
  };
}
