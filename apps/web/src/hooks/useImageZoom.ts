import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react";

// 1 is "fit": the image is laid out with object-fit: contain, so its own
// layout box already fills as much of the viewport as its aspect allows.
// Zooming out past that would only shrink a picture inside empty space,
// which is why there is no scale below it.
export const MIN_SCALE = 1;
export const MAX_SCALE = 8;

// One press of a zoom button (or of + / -) multiplies by this. A factor
// rather than an increment, so the steps feel the same size at 1x and at 6x.
const STEP = 1.25;

// A double-click on a fit image jumps here, and a second one goes back to
// fit — the two-state shortcut every OS picture viewer has.
const DOUBLE_CLICK_SCALE = 2;

// deltaY (in pixels) -> zoom exponent. Tuned so one notch of a mouse wheel
// (~100px on most browsers) is a little under one button step.
const WHEEL_SENSITIVITY = 0.002;
// WheelEvent.deltaMode is not always pixels: Firefox reports lines, and a
// page-scrolling device reports pages. Normalized with the conventional
// approximations rather than measuring, which would need a probe element.
const LINE_HEIGHT_PX = 16;
const PAGE_HEIGHT_PX = 400;

// Arrow-key pan distance, in viewport pixels per press.
const KEY_PAN_PX = 48;

// A wheel or a pinch lands on arbitrary scales, so "back to fit" would
// otherwise stop at 1.004 — reading as 100% next to an enabled reset. Half a
// percent is below what a pixel of magnification is worth.
const FIT_SNAP = 0.005;

// Where the picture currently sits: how far it is magnified, and how far its
// centre has been dragged from the viewport's centre (in viewport pixels,
// i.e. after the scaling, which is what makes the drag track the pointer 1:1).
interface View {
  scale: number;
  x: number;
  y: number;
}

const FIT: View = { scale: MIN_SCALE, x: 0, y: 0 };

// A point to zoom around, relative to the viewport's centre. The centre is
// the origin because that is also the transform-origin of the image, so the
// two coordinate systems agree and the algebra in `zoomTo` stays short.
interface Anchor {
  x: number;
  y: number;
}

const CENTER: Anchor = { x: 0, y: 0 };

function clamp(value: number, min: number, max: number): number {
  // NaN slips through Math.min/Math.max. Read it as 0 clamped into range:
  // fit for a scale, centred for an offset.
  if (Number.isNaN(value)) {
    return Math.min(max, Math.max(min, 0));
  }
  return Math.min(max, Math.max(min, value));
}

// Keeps the image from being dragged off into the void: at most it can be
// pushed until one of its own edges reaches the matching viewport edge, and
// an axis with nothing to spare (the picture is still narrower than the
// viewport on it) is pinned to centre.
//
// Measured from `offsetWidth`/`offsetHeight`, the *layout* size of the
// contain-fitted image — a CSS transform doesn't change it, so these stay
// the 1x dimensions however far we have zoomed in.
function clampView(
  view: View,
  viewport: HTMLElement | null,
  image: HTMLElement | null,
): View {
  const raw = clamp(view.scale, MIN_SCALE, MAX_SCALE);
  const scale = raw - MIN_SCALE < FIT_SNAP ? MIN_SCALE : raw;
  const slackX = image
    ? Math.max(
        0,
        (image.offsetWidth * scale - (viewport?.clientWidth ?? 0)) / 2,
      )
    : 0;
  const slackY = image
    ? Math.max(
        0,
        (image.offsetHeight * scale - (viewport?.clientHeight ?? 0)) / 2,
      )
    : 0;

  return {
    scale,
    x: clamp(view.x, -slackX, slackX),
    y: clamp(view.y, -slackY, slackY),
  };
}

// A live drag, or the two-finger pinch that supersedes it. Both are tracked
// through window listeners rather than pointer capture, matching
// useTopSheetDrag: a gesture that leaves the element (or the window) still
// has to end cleanly.
interface Pan {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}

interface Pinch {
  // Finger distance and scale at the moment the second finger landed; the
  // live scale is always startScale * (currentDistance / startDistance), so
  // the pinch can't drift the way an incremental one does.
  startDistance: number;
  startScale: number;
}

export interface ImageZoom {
  scale: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  /** True once the picture overflows its viewport and can be dragged. */
  canPan: boolean;
  /** True while a drag is actually in flight, for the grabbing cursor. */
  isPanning: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  /** Goes on the image: the transform this whole hook exists to compute. */
  imageStyle: CSSProperties;
  /** Goes on the viewport element, spread as-is. */
  viewportProps: {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    onDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  };
}

/**
 * Zoom and pan for a single picture shown at fit-to-window by default.
 *
 * Every input a picture viewer is expected to answer to is wired here rather
 * than at the call site: wheel (and trackpad pinch, which browsers deliver as
 * a ctrl-wheel), two-finger pinch on touch, drag to pan, double-click to
 * toggle, and +/-/0/arrows from the keyboard. The caller supplies the two
 * elements and renders the controls.
 *
 * The two elements come in as refs the caller owns rather than out of the
 * hook: React's lint rules read a ref handed back out of a hook as a ref
 * being touched during render at every property access on the returned
 * object. There is nothing to reset when the picture changes — a different
 * picture is a different window, so it is a fresh mount at fit.
 */
export function useImageZoom(
  viewportRef: RefObject<HTMLElement | null>,
  imageRef: RefObject<HTMLElement | null>,
): ImageZoom {
  const [view, setView] = useState<View>(FIT);
  const [isPanning, setIsPanning] = useState(false);
  // The view as the *gesture handlers* see it. They run from window
  // listeners registered once per gesture, so reading React state there
  // would read whatever it was when the gesture started.
  const viewRef = useRef<View>(FIT);
  const panRef = useRef<Pan | null>(null);
  const pinchRef = useRef<Pinch | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());

  const apply = useCallback(
    (next: View) => {
      const clamped = clampView(next, viewportRef.current, imageRef.current);
      viewRef.current = clamped;
      setView(clamped);
    },
    [imageRef, viewportRef],
  );

  // Zooms to `scale` while holding `anchor` still — the pixel under the
  // pointer stays under the pointer. With the image's transform-origin at
  // the viewport centre, a point sits at `q * scale + offset`, so holding it
  // fixed means offset' = anchor - (anchor - offset) * scale'/scale.
  const zoomTo = useCallback(
    (scale: number, anchor: Anchor = CENTER) => {
      const current = viewRef.current;
      const next = clamp(scale, MIN_SCALE, MAX_SCALE);
      const ratio = next / current.scale;

      apply({
        scale: next,
        x: anchor.x - (anchor.x - current.x) * ratio,
        y: anchor.y - (anchor.y - current.y) * ratio,
      });
    },
    [apply],
  );

  const zoomBy = useCallback(
    (factor: number, anchor?: Anchor) => {
      zoomTo(viewRef.current.scale * factor, anchor);
    },
    [zoomTo],
  );

  const zoomIn = useCallback(() => zoomBy(STEP), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / STEP), [zoomBy]);
  const reset = useCallback(() => apply(FIT), [apply]);

  // Resizing the window (or the image finally decoding, which changes its
  // layout box) can leave the current offset past the new limits. Re-clamping
  // against the same view is a no-op whenever it doesn't.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => apply(viewRef.current));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [apply, viewportRef]);

  // Registered natively, not as an onWheel prop: React attaches wheel
  // listeners passively at the root, so preventDefault from a prop handler
  // is ignored (and warns) — and without it a trackpad pinch zooms the whole
  // browser page instead of the picture.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }

    function handleWheel(event: WheelEvent) {
      event.preventDefault();
      const unit =
        event.deltaMode === 1
          ? LINE_HEIGHT_PX
          : event.deltaMode === 2
            ? PAGE_HEIGHT_PX
            : 1;
      // Up/away from the user (negative deltaY) zooms in, which is the
      // direction every map and picture viewer uses.
      const factor = Math.exp(-event.deltaY * unit * WHEEL_SENSITIVITY);
      zoomBy(
        factor,
        anchorOf(viewportRef.current, event.clientX, event.clientY),
      );
    }

    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [viewportRef, zoomBy]);

  const endGesture = useCallback((pointerId: number) => {
    pointersRef.current.delete(pointerId);

    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (panRef.current?.pointerId === pointerId) {
      panRef.current = null;
      setIsPanning(false);
    }
  }, []);

  // One set of window listeners for the whole hook rather than one per
  // gesture: a pointerup that lands outside the window (or a pointercancel,
  // which never sends an up) still has to unwind the drag.
  useEffect(() => {
    function handleMove(event: globalThis.PointerEvent) {
      const pointers = pointersRef.current;
      if (!pointers.has(event.pointerId)) {
        return;
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      const pinch = pinchRef.current;
      if (pinch) {
        const [a, b] = Array.from(pointers.values());
        if (!a || !b) {
          return;
        }
        // Two fingers that went down on the same spot give no distance to
        // scale from; dividing by it would turn the view into NaN for good.
        if (pinch.startDistance <= 0) {
          pinch.startDistance = distance(a, b);
          return;
        }
        zoomTo(
          (pinch.startScale * distance(a, b)) / pinch.startDistance,
          anchorOf(viewportRef.current, (a.x + b.x) / 2, (a.y + b.y) / 2),
        );
        return;
      }

      const pan = panRef.current;
      if (!pan || pan.pointerId !== event.pointerId) {
        return;
      }
      setIsPanning(true);
      apply({
        scale: viewRef.current.scale,
        x: pan.originX + (event.clientX - pan.startX),
        y: pan.originY + (event.clientY - pan.startY),
      });
    }

    function handleUp(event: globalThis.PointerEvent) {
      endGesture(event.pointerId);
    }

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [apply, endGesture, viewportRef, zoomTo]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    // Left button only: a right-click is the context menu, and a middle
    // one is the browser's autoscroll.
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }

    const pointers = pointersRef.current;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      if (a && b) {
        // The drag the first finger had started becomes the pinch.
        panRef.current = null;
        setIsPanning(false);
        pinchRef.current = {
          startDistance: distance(a, b),
          startScale: viewRef.current.scale,
        };
      }
      return;
    }

    // A third finger, a pinch already under way, or a picture that still
    // fits the window: nothing to drag.
    if (
      pointers.size > 2 ||
      pinchRef.current ||
      viewRef.current.scale <= MIN_SCALE
    ) {
      return;
    }

    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: viewRef.current.x,
      originY: viewRef.current.y,
    };
  }, []);

  const onDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (viewRef.current.scale > MIN_SCALE) {
        reset();
        return;
      }
      zoomTo(
        DOUBLE_CLICK_SCALE,
        anchorOf(viewportRef.current, event.clientX, event.clientY),
      );
    },
    [reset, viewportRef, zoomTo],
  );

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      // A shortcut with a modifier belongs to the browser or the shell
      // (Ctrl+0 resets *page* zoom, ⌘K opens the palette).
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const pan = KEY_PAN_PX;
      const current = viewRef.current;

      switch (event.key) {
        case "+":
        case "=":
          zoomIn();
          break;
        case "-":
        case "_":
          zoomOut();
          break;
        case "0":
          reset();
          break;
        case "ArrowLeft":
          apply({ ...current, x: current.x + pan });
          break;
        case "ArrowRight":
          apply({ ...current, x: current.x - pan });
          break;
        case "ArrowUp":
          apply({ ...current, y: current.y + pan });
          break;
        case "ArrowDown":
          apply({ ...current, y: current.y - pan });
          break;
        default:
          return;
      }

      // Only reached by a key we just acted on — an arrow must not also
      // scroll the window behind the picture.
      event.preventDefault();
    },
    [apply, reset, zoomIn, zoomOut],
  );

  return {
    scale: view.scale,
    canZoomIn: view.scale < MAX_SCALE,
    canZoomOut: view.scale > MIN_SCALE,
    // The image is contain-fitted, so at least one of its edges touches the
    // viewport at 1x: anything past that overflows and can be dragged.
    canPan: view.scale > MIN_SCALE,
    isPanning,
    zoomIn,
    zoomOut,
    reset,
    imageStyle: {
      transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
    },
    viewportProps: { onPointerDown, onDoubleClick, onKeyDown },
  };
}

// Client coordinates -> the centre-relative anchor `zoomTo` works in.
function anchorOf(
  viewport: HTMLElement | null,
  clientX: number,
  clientY: number,
): Anchor {
  if (!viewport) {
    return CENTER;
  }
  const rect = viewport.getBoundingClientRect();
  return {
    x: clientX - (rect.left + rect.width / 2),
    y: clientY - (rect.top + rect.height / 2),
  };
}

function distance(
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
