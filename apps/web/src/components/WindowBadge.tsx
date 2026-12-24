import { cx } from "@campaignos/ui";

import type { WindowBadge as WindowBadgeValue } from "../hooks/useWindowBadges";
import styles from "./WindowBadge.module.css";

export interface WindowBadgeProps {
  badge: WindowBadgeValue | undefined;
  // What the count is *of*, for the screen-reader label — "3 unread messages"
  // reads as something; "3" next to an icon does not.
  noun: string;
  /**
   * Where the pip sits relative to its anchor.
   *
   * "corner" (the default) straddles the anchor's top-right corner, which is
   * the usual look and is fine for the desktop icons and start-menu tiles —
   * neither has an ancestor that clips in that direction.
   *
   * "inline" puts it in the flow instead, for the taskbar. Its button strip
   * sets `overflow-x: auto` to scroll a long row of windows, and a
   * non-visible overflow on ONE axis computes the other from `visible` to
   * `auto` — so the strip clips vertically too, at exactly the button's own
   * height, and the overhanging pip lost its top edge to it. Tucking it inside
   * the corner would fix the clipping but land it on the last characters of
   * the window's name; a taskbar button is a row of text, so the pip takes its
   * own place in that row. It also then survives the small-desktop taskbar
   * dropping from 48px to 40px, which leaves a 34px button only three pixels
   * of slack to overhang into.
   */
  placement?: "corner" | "inline";
}

/**
 * The unread pip drawn on a window's shortcut. Renders nothing without a
 * badge, so every surface can drop it in unconditionally.
 *
 * Every surface places this *after* the window's label in the DOM, even
 * though CSS pins it to the icon's corner. The `aria-label` here becomes part
 * of the enclosing button's accessible name, and DOM order is what decides
 * where: after the label it reads "Chat, 3 unread messages"; inside the icon
 * it read "3 unread messages Chat".
 */
export function WindowBadge({
  badge,
  noun,
  placement = "corner",
}: WindowBadgeProps) {
  if (!badge || badge.count <= 0) {
    return null;
  }

  const label = badge.capped ? `${badge.count}+` : String(badge.count);

  return (
    <span
      className={cx(styles.badge, placement === "inline" && styles.inline)}
      aria-label={`${label} unread ${noun}`}
    >
      {label}
    </span>
  );
}
