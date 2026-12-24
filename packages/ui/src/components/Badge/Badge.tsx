import { forwardRef } from "react";
import type { HTMLAttributes, Ref } from "react";

import { cx } from "../../lib/cx";
import styles from "./Badge.module.css";

export type BadgeVariant =
  "neutral" | "accent" | "success" | "warning" | "danger";

export type BadgeSize = "sm" | "md";

export interface BadgeProps extends HTMLAttributes<HTMLElement> {
  variant?: BadgeVariant;
  size?: BadgeSize;
  // Uppercase + letter-spaced, for short status words ("OWNER", "BANNED").
  // Off by default: a badge showing a name, a tag or a count should render
  // the text as given.
  caps?: boolean;
  // "button" renders a real <button type="button"> and the interactive
  // treatment (pointer cursor, accent hover, focus ring) — the clickable
  // chip that link-out/backlink lists used to hand-roll. The default stays
  // a plain, inert span. Pair it with aria-pressed for a toggle chip, which
  // gets the filled "on" treatment.
  as?: "span" | "button";
  // Only meaningful with as="button"; a span has no disabled state, and
  // putting the attribute on one would be invalid markup rather than
  // inert-looking text.
  disabled?: boolean;
}

// The small pill used for roles, statuses, counts and tags. Before this
// existed the same shape was re-authored in a dozen stylesheets and had
// already drifted — three copies of the role chip alone disagreed on height,
// font size and letter spacing.
export const Badge = forwardRef<HTMLElement, BadgeProps>(function Badge(
  {
    variant = "neutral",
    size = "md",
    caps = false,
    as = "span",
    disabled,
    className,
    ...rest
  },
  ref,
) {
  const classes = cx(
    styles.badge,
    styles[variant],
    styles[size],
    caps && styles.caps,
    as === "button" && styles.interactive,
    className,
  );

  if (as === "button") {
    return (
      <button
        ref={ref as Ref<HTMLButtonElement>}
        type="button"
        disabled={disabled}
        className={classes}
        {...rest}
      />
    );
  }

  return (
    <span ref={ref as Ref<HTMLSpanElement>} className={classes} {...rest} />
  );
});
