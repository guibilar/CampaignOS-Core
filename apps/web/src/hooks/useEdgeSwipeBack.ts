import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

// How far in from the left edge a gesture has to start. Kept no wider than
// the app body's own padding (MobileAppScreen's --space-4, 16px), so the
// zone is gutter rather than content. It used to be 24px, which overlapped
// the first 8px of every app: a pan starting there on a map or a zoomed
// image ran both gestures at once and minimized the app mid-drag. In
// landscape the body padding drops to 12px, which is what the owner check
// below is for.
const EDGE_ZONE_PX = 16;

// Surfaces that handle their own drags. A touch starting inside one is
// theirs even within the edge zone. touch-action: none (checked separately,
// on the computed style) is the general signal — it is what every
// self-dragging surface in the app declares, the zoomable ImageWindow
// viewport included; the selectors cover libraries that set it on an inner
// element, and data-gesture-owner is the opt-in for anything else.
const GESTURE_OWNER_SELECTOR =
  ".leaflet-container, .react-flow, [data-gesture-owner]";

function startsOnGestureOwner(
  target: EventTarget | null,
  container: HTMLElement,
): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest(GESTURE_OWNER_SELECTOR)) {
    return true;
  }
  for (
    let el: Element | null = target;
    el && el !== container;
    el = el.parentElement
  ) {
    if (getComputedStyle(el).touchAction === "none") {
      return true;
    }
  }
  return false;
}

// How far right the drag has to travel to count. Comfortably past a tap's
// jitter, comfortably short of a full screen width.
const TRIGGER_DISTANCE_PX = 64;

// Vertical slop allowed before the gesture is written off as a scroll. Held
// tight: the content under this is scrollable, and stealing a scroll to go
// back is a far worse failure than a back gesture that didn't take.
const VERTICAL_TOLERANCE_PX = 28;

export interface EdgeSwipeBackOptions {
  onBack: () => void;
  // False while there is nothing to go back to, so the gesture doesn't sit
  // there consuming pointer events on the home screen.
  enabled?: boolean;
}

interface Gesture {
  pointerId: number;
  startX: number;
  startY: number;
}

// Android/iOS-style swipe-in-from-the-left-edge to go back, for the mobile
// shell's foreground screens.
//
// Deliberately horizontal. The dice drawer used to open on a hold-and-swipe
// *down* from the status bar and was removed for it: that gesture starts at
// the top of the viewport moving downward, which is exactly the browser's
// pull-to-refresh, and no arming delay separated them reliably — a missed
// pull reloaded the app and lost the session. A rightward drag has no
// native gesture to collide with, so it needs no arming delay and can be
// recognized immediately.
//
// Additive only: MobileNavBar's Back button does the same thing and remains
// the keyboard- and screen-reader-reachable path. Nothing here is the only
// way to reach anything.
export function useEdgeSwipeBack({
  onBack,
  enabled = true,
}: EdgeSwipeBackOptions) {
  const gestureRef = useRef<Gesture | null>(null);
  const teardownRef = useRef<(() => void) | null>(null);
  // Read through a ref inside the listeners so a changing onBack identity
  // doesn't have to re-register anything mid-gesture. Updated in an effect
  // rather than assigned during render — MobileDesktop redefines onBack
  // every render, and a render-phase write is both a lint error and the
  // kind of thing that goes wrong under a re-render React discards.
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  const endGesture = useCallback(() => {
    gestureRef.current = null;
    teardownRef.current?.();
    teardownRef.current = null;
  }, []);

  // A gesture the OS revokes mid-drag (an edge swipe handed to the system,
  // a call arriving) fires pointercancel and never pointerup, so both have
  // to unbind — the same pairing useDesktopLayout's drag and resize use. An
  // unmount mid-gesture is the third case, hence the effect cleanup below.
  useEffect(() => () => teardownRef.current?.(), []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled) {
        return;
      }
      // A gesture already in flight (a second finger landing) is abandoned
      // rather than restarted — a pinch that happens to begin near the edge
      // shouldn't navigate. Checked before the primary-pointer test below,
      // since a second finger is never the primary pointer and would
      // otherwise slip past this and leave the first finger's swipe armed.
      if (gestureRef.current) {
        endGesture();
        return;
      }
      // A mouse drag from the left edge is a text selection or a window
      // interaction, not a back gesture. Touch and pen only.
      if (!event.isPrimary || event.pointerType === "mouse") {
        return;
      }

      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX - bounds.left > EDGE_ZONE_PX) {
        return;
      }
      if (startsOnGestureOwner(event.target, event.currentTarget)) {
        return;
      }

      gestureRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
      };

      function handleMove(moveEvent: globalThis.PointerEvent) {
        const gesture = gestureRef.current;
        if (!gesture || moveEvent.pointerId !== gesture.pointerId) {
          return;
        }

        const dx = moveEvent.clientX - gesture.startX;
        const dy = Math.abs(moveEvent.clientY - gesture.startY);

        // Committed to a vertical scroll, or dragged back left past the
        // start: either way this is not the gesture.
        if (dy > VERTICAL_TOLERANCE_PX || dx < 0) {
          endGesture();
          return;
        }

        if (dx >= TRIGGER_DISTANCE_PX && dx > dy) {
          // Cleared before firing: onBack changes which screen is
          // rendered, and this element may unmount as a result.
          endGesture();
          onBackRef.current();
        }
      }

      function handleEnd(endEvent: globalThis.PointerEvent) {
        if (endEvent.pointerId === gestureRef.current?.pointerId) {
          endGesture();
        }
      }

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleEnd);
      window.addEventListener("pointercancel", handleEnd);
      teardownRef.current = () => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleEnd);
        window.removeEventListener("pointercancel", handleEnd);
      };
    },
    [enabled, endGesture],
  );

  return { onPointerDown };
}
