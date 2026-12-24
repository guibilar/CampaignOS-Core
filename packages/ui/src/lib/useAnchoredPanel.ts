import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/**
 * Viewport margin kept between the panel and the edge it is flipped or
 * clamped against — enough to read as intentional spacing, not a bug.
 */
export const PANEL_EDGE_MARGIN = 4;

/**
 * Floor under the height cap this hook applies, for the case where neither
 * side of the anchor has real room — a viewport barely taller than the field,
 * or a window dragged half off the bottom of the screen.
 *
 * Deliberately *not* a flip rule, whatever an earlier version of this comment
 * claimed. By the time it applies, the side has already been chosen and it is
 * the roomier of the two, so there is nowhere better to flip to. What the
 * floor buys is a panel with enough height left to scroll through instead of
 * a two-pixel sliver; the price is that it may overhang the anchor, which the
 * top clamp keeps on screen.
 */
const MIN_USABLE_PANEL_HEIGHT = 96;

/**
 * Marks a portaled panel so other dismiss-on-outside-click handlers can tell
 * it apart from genuine outside.
 *
 * Needed because these panels nest: `BroadcastTargetPicker` puts a `Combobox`
 * inside an `OverflowMenu`. Both portal to `document.body`, so the listbox is
 * not a DOM descendant of the menu that logically contains it — and the
 * menu's capture-phase `pointerdown` dismiss counted a click on an option as
 * "outside", closing the menu out from under the picker.
 *
 * Spread onto the panel element; test with `isInsideAnchoredPanel`.
 */
export const ANCHORED_PANEL_ATTR = "data-anchored-panel";

export const anchoredPanelProps = { [ANCHORED_PANEL_ATTR]: "" } as const;

/**
 * Whether a node sits inside any portaled anchored panel.
 *
 * Deliberately blunt — it matches *any* such panel, not only a nested one.
 * The alternative is threading ownership through the portal boundary, and the
 * cost of being blunt is small: one anchored panel does not dismiss another,
 * which is the behaviour a nested picker wants anyway.
 */
export function isInsideAnchoredPanel(node: Node | null): boolean {
  const element =
    node instanceof Element ? node : (node?.parentElement ?? null);

  return element?.closest(`[${ANCHORED_PANEL_ATTR}]`) != null;
}

export interface AnchoredPanelStyle {
  position: "fixed";
  top: number;
  left: number;
  width?: number;
  maxHeight: number;
}

type PanelSide = "up" | "down";

function isSameStyle(a: AnchoredPanelStyle, b: AnchoredPanelStyle): boolean {
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.maxHeight === b.maxHeight
  );
}

/**
 * The panel's height with this hook's own cap lifted off it.
 *
 * `panel.offsetHeight` on its own reports the height the *previous* run of
 * this hook imposed, because that run wrote a `maxHeight` onto the element.
 * Feeding that back in makes the cap ratchet: once a cramped viewport shrinks
 * the panel to 200px, every later measurement reads 200px, so the panel can
 * never grow again when room reappears — and the flip decision, which
 * compares the same height against each side's free space, believes a tall
 * list is short and stops flipping for it.
 *
 * So the inline cap comes off, the element is measured, and the cap goes
 * straight back on — synchronously, inside a layout effect or a
 * ResizeObserver callback, so the browser never paints the uncapped panel and
 * never reports the transient size back to the observer. Only the *inline*
 * cap is lifted: a `max-height` the panel's own stylesheet sets (Combobox's
 * listbox has one) is the panel's preferred size rather than something this
 * hook decided, and is meant to bound the answer.
 *
 * Restoring the value rather than leaving it cleared matters: React only
 * writes a style property it sees change between renders, so if the next
 * `maxHeight` happens to equal the last one it would write nothing and the
 * panel would be left uncapped.
 */
function measureNaturalHeight(panel: HTMLElement): number {
  const appliedCap = panel.style.maxHeight;

  if (!appliedCap) {
    return panel.offsetHeight;
  }

  panel.style.maxHeight = "";
  const naturalHeight = panel.offsetHeight;
  panel.style.maxHeight = appliedCap;

  return naturalHeight;
}

/**
 * Which side of the anchor the panel opens on, in priority order:
 *
 * 1. The side it is already on, while that side still holds it. The panel is
 *    re-measured whenever its content reflows, and a list filtering down to
 *    one row frees up room on the side it was avoiding — without this, a
 *    picker that opened upward would hop under its field on the keystroke
 *    that narrowed it, and hop back on the one that widened it again.
 * 2. The caller's `placement`, if the panel fits there.
 * 3. Whichever side has more room, when neither fits.
 */
function chooseSide({
  settledSide,
  preferredSide,
  panelHeight,
  spaceAbove,
  spaceBelow,
}: {
  settledSide: PanelSide | null;
  preferredSide: PanelSide;
  panelHeight: number;
  spaceAbove: number;
  spaceBelow: number;
}): PanelSide {
  const spaceOn = (side: PanelSide) =>
    side === "up" ? spaceAbove : spaceBelow;

  if (settledSide !== null && spaceOn(settledSide) >= panelHeight) {
    return settledSide;
  }

  if (spaceOn(preferredSide) >= panelHeight) {
    return preferredSide;
  }

  return spaceAbove > spaceBelow ? "up" : "down";
}

export interface UseAnchoredPanelOptions {
  open: boolean;
  /**
   * Which side to try first. Only a preference — the panel is measured on
   * opening and flipped to whichever side actually has room, so a trigger
   * near the bottom of the screen still opens fully visible. The side it
   * lands on then holds for that opening, even as the content reflows; see
   * `chooseSide`.
   */
  placement?: "up" | "down";
  /**
   * Make the panel exactly as wide as its anchor. What a field-anchored
   * listbox wants (it should look like part of the field); what a menu
   * anchored to a small icon button does not.
   */
  matchAnchorWidth?: boolean;
}

export interface AnchoredPanel<A extends HTMLElement, P extends HTMLElement> {
  anchorRef: RefObject<A | null>;
  panelRef: RefObject<P | null>;
  /**
   * Inline style for the panel. Null until the first measurement lands —
   * render the panel anyway (so it can be measured) but keep it hidden, the
   * way OverflowMenu does, rather than flashing it at an unmeasured spot.
   */
  style: AnchoredPanelStyle | null;
}

/**
 * Positions a panel against an anchor in *viewport* coordinates, for a panel
 * that is portaled out to `document.body`.
 *
 * This exists because of one specific failure. A `Window`'s body scrolls
 * (`overflow: auto`) and its frame hides overflow, so a panel that is merely
 * an absolutely-positioned descendant gets clipped by the window it lives in
 * — a dropdown near the bottom of a window opens *into* the window's own
 * edge and loses most of its options. Worse, `.body` also sets
 * `container-type: inline-size`, and CSS containment makes it a containing
 * block for `position: fixed` descendants, so switching to `fixed` without
 * portaling does not escape either.
 *
 * The panel therefore has to leave the window in the DOM (a portal) and be
 * placed from the anchor's own bounding rect (this hook). OverflowMenu solved
 * this first, and for a while kept its own copy of the answer — the flip
 * rule, the clamp and the edge margin written out twice, identical, and free
 * to drift the moment either side was fixed. Both callers now go through
 * here, which is the point: a positioning bug has one place to be fixed.
 *
 * Note what this does NOT do: track a moving anchor. Callers close on a
 * capture-phase `pointerdown` elsewhere, and dragging a window starts with a
 * pointerdown on its title bar — so the panel is always dismissed before the
 * anchor can move out from under it.
 */
export function useAnchoredPanel<A extends HTMLElement, P extends HTMLElement>({
  open,
  placement = "down",
  matchAnchorWidth = false,
}: UseAnchoredPanelOptions): AnchoredPanel<A, P> {
  const anchorRef = useRef<A | null>(null);
  const panelRef = useRef<P | null>(null);
  const [style, setStyle] = useState<AnchoredPanelStyle | null>(null);
  // The side this opening settled on — see `chooseSide`. A ref rather than
  // state because it is an input to the next measurement, not something the
  // render reads; writing it must not schedule a render of its own.
  const settledSideRef = useRef<PanelSide | null>(null);

  const reposition = useCallback(() => {
    const rect = anchorRef.current?.getBoundingClientRect();
    const panel = panelRef.current;

    if (!rect || !panel) {
      return;
    }

    const visible = visibleViewport();
    const panelWidth = matchAnchorWidth ? rect.width : panel.offsetWidth;
    const panelHeight = measureNaturalHeight(panel);

    const spaceAbove = rect.top - visible.top - PANEL_EDGE_MARGIN;
    const spaceBelow = visible.bottom - rect.bottom - PANEL_EDGE_MARGIN;

    const side = chooseSide({
      settledSide: settledSideRef.current,
      preferredSide: placement,
      panelHeight,
      spaceAbove,
      spaceBelow,
    });
    settledSideRef.current = side;
    const openUp = side === "up";

    // The panel scrolls internally rather than running off the screen, so a
    // long option list is always reachable however little room there is.
    const available = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(
      Math.min(panelHeight, available),
      MIN_USABLE_PANEL_HEIGHT,
    );
    // What the panel will actually occupy once the cap lands on it — the
    // number `top` has to be derived from for an upward panel, where the
    // panel hangs off its own height rather than off the anchor's edge.
    const cappedHeight = Math.min(panelHeight, maxHeight);

    const rawTop = openUp
      ? rect.top - PANEL_EDGE_MARGIN - cappedHeight
      : rect.bottom + PANEL_EDGE_MARGIN;
    const minTop = visible.top + PANEL_EDGE_MARGIN;
    const maxTop = Math.max(
      visible.bottom - cappedHeight - PANEL_EDGE_MARGIN,
      minTop,
    );
    const top = Math.min(Math.max(rawTop, minTop), maxTop);

    const minLeft = visible.left + PANEL_EDGE_MARGIN;
    const maxLeft = Math.max(
      visible.right - panelWidth - PANEL_EDGE_MARGIN,
      minLeft,
    );
    const left = Math.min(Math.max(rect.left, minLeft), maxLeft);

    const next: AnchoredPanelStyle = {
      position: "fixed",
      top,
      left,
      maxHeight,
      ...(matchAnchorWidth ? { width: rect.width } : {}),
    };

    // Keep the old object when nothing moved, instead of storing an equal
    // one. This runs from a ResizeObserver watching the very panel whose
    // size `maxHeight` decides, so a render on every measurement would be a
    // measure → setState → resize → measure loop; ending it on "the style
    // did not change" is what gives that loop a fixed point.
    setStyle((previous) =>
      previous && isSameStyle(previous, next) ? previous : next,
    );
  }, [matchAnchorWidth, placement]);

  // Layout effect, and the panel is rendered as soon as it is open rather
  // than gated behind a resolved position — so it mounts in the same commit
  // as this effect and can be measured before the first paint. No
  // measure-then-reposition flicker.
  useLayoutEffect(() => {
    if (!open) {
      // Deliberately not reset: the panel unmounts with `open`, so the stale
      // value is simply unused until this recomputes it on reopening.
      return;
    }

    // Each opening decides its side from scratch; only measurements within
    // one opening stick to it (see `chooseSide`).
    settledSideRef.current = null;
    reposition();

    // A resize invalidates the anchor's rect; so does a scroll anywhere
    // between the anchor and the viewport, which is why this is captured
    // rather than bound to any one scroller — the anchor may sit inside a
    // window body, a tab panel and a page, and any of them can move it.
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    // The on-screen keyboard shrinks the visual viewport without resizing the
    // window (iOS), and pans it when a field near the bottom takes focus.
    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener("resize", reposition);
    visualViewport?.addEventListener("scroll", reposition);

    // And the panel's own content can change size under it. A downward panel
    // does not care — its `top` is the anchor's bottom edge either way — but
    // an upward one derives `top` FROM its height, so a list that reflows
    // shorter would keep the tall list's `top` and float away from the field
    // it belongs to. That is exactly the case this hook was written for: the
    // chat composer's channel picker, low in a window, opening upward, and
    // filtered by typing. Nothing else fires here — a keystroke is a render
    // of the caller's, not of this hook's, so only the panel can report it.
    const panel = panelRef.current;
    let observer: ResizeObserver | null = null;

    if (panel && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(reposition);
      observer.observe(panel);
    }

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      visualViewport?.removeEventListener("resize", reposition);
      visualViewport?.removeEventListener("scroll", reposition);
    };
  }, [open, reposition]);

  return { anchorRef, panelRef, style };
}

/**
 * The part of the layout viewport the reader can actually see, in the same
 * coordinates `getBoundingClientRect` and `position: fixed` use. On iOS the
 * soft keyboard covers the bottom of the page without changing
 * `innerHeight`, so a panel sized against `innerHeight` opened behind it;
 * `visualViewport` reports the uncovered rectangle. Falls back to the window
 * where it doesn't exist (jsdom, older engines).
 */
function visibleViewport(): {
  top: number;
  left: number;
  bottom: number;
  right: number;
} {
  const viewport = typeof window !== "undefined" ? window.visualViewport : null;
  if (viewport && viewport.height > 0 && viewport.width > 0) {
    return {
      top: viewport.offsetTop,
      left: viewport.offsetLeft,
      bottom: viewport.offsetTop + viewport.height,
      right: viewport.offsetLeft + viewport.width,
    };
  }
  return {
    top: 0,
    left: 0,
    bottom: window.innerHeight,
    right: window.innerWidth,
  };
}
