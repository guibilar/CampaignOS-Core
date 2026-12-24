import { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { cx } from "../../lib/cx";
import { Icon } from "../Icon/Icon";
import styles from "./OverflowMenu.module.css";

export interface OverflowMenuItemProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "role" | "aria-checked"
> {
  icon?: LucideIcon;
  // Present only for items that are one of a set of mutually exclusive
  // choices (the theme-preset pickers). Supplying it switches the row from
  // role="menuitem" to role="menuitemradio" + aria-checked, which is what
  // actually tells a screen reader which one is active — the pickers used to
  // mark the current choice with a data-attribute, i.e. visually only.
  selected?: boolean;
  children: ReactNode;
}

// A row inside OverflowMenu's panel. Before this existed, callers wrote raw
// <button> children and the panel styled them through a `.panel button`
// descendant selector, so every call site re-declared the markup and none of
// them carried the menu semantics the panel's own role="menu" implies.
export const OverflowMenuItem = forwardRef<
  HTMLButtonElement,
  OverflowMenuItemProps
>(function OverflowMenuItem(
  { icon, selected, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      role={selected === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={selected}
      className={cx(styles.item, className)}
      {...rest}
    >
      {icon ? <Icon icon={icon} size={14} aria-hidden="true" /> : null}
      {children}
    </button>
  );
});
