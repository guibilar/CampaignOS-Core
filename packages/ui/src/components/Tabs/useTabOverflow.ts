import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

// Sub-pixel scroll positions and fractional layout widths mean
// scrollLeft + clientWidth rarely lands exactly on scrollWidth at the end of
// a scroll. Without this the right arrow stays enabled forever on some
// widths.
const EDGE_TOLERANCE_PX = 1;

export interface TabOverflow {
  ref: RefObject<HTMLDivElement | null>;
  canScrollLeft: boolean;
  canScrollRight: boolean;
  /** True when the strip is wider than the space it has. */
  overflowing: boolean;
  scrollBy: (direction: -1 | 1) => void;
  /** Scrolls by a raw pixel delta, for translating a wheel gesture. */
  scrollHorizontally: (deltaPx: number) => void;
  /** Attach to the strip's onScroll — re-measures as the user drags. */
  onScroll: () => void;
}

/**
 * Tracks whether a horizontally scrolling tab strip has content off either
 * edge, so the caller can show scroll affordances only when they're needed.
 *
 * `overflow-x: auto` alone leaves the strip scrollable but silent about it:
 * macOS and iOS use overlay scrollbars that are invisible until a scroll is
 * already happening, so a tab past the right edge simply looks like it isn't
 * there. Measured rather than assumed because the tab count varies by role
 * and the windows are user-resizable.
 *
 * @param deps Values that change the strip's content width (the tab list) and
 *   so require a re-measure even when the element itself hasn't resized.
 */
export function useTabOverflow(deps: unknown[]): TabOverflow {
  const ref = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) {
      return;
    }

    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > EDGE_TOLERANCE_PX);
    setCanScrollRight(el.scrollLeft < maxScroll - EDGE_TOLERANCE_PX);
  }, []);

  useEffect(() => {
    measure();

    const el = ref.current;
    // The windows these live in are resizable, so a strip that fits now may
    // not a moment later — polling on render would miss it.
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // The strip's own box doesn't change when a tab inside it grows (a count
    // badge appearing), only its scrollWidth does — so each tab is watched
    // too, and the arrows follow the content rather than just the window.
    for (const child of Array.from(el.children)) {
      observer.observe(child);
    }
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);

  const scrollBy = useCallback((direction: -1 | 1) => {
    const el = ref.current;
    if (!el) {
      return;
    }

    // Not a fixed pixel step: a strip only slightly wider than its container
    // should reach the end in one press, and a long one should move by a
    // readable amount rather than a token nudge. Short of a full page so a
    // tab stays visible across the jump as an anchor.
    el.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: "smooth" });
  }, []);

  // No smooth behaviour here: a wheel already arrives as a stream of small
  // deltas, and animating each one lags behind the gesture.
  const scrollHorizontally = useCallback((deltaPx: number) => {
    ref.current?.scrollBy({ left: deltaPx });
  }, []);

  return {
    ref,
    canScrollLeft,
    canScrollRight,
    overflowing: canScrollLeft || canScrollRight,
    scrollBy,
    scrollHorizontally,
    onScroll: measure,
  };
}
