import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";

import { cx } from "../../lib/cx";
import { ChromeIcon } from "../ChromeIcon/ChromeIcon";
import { Icon } from "../Icon/Icon";
import styles from "./IconButton.module.css";

export type IconButtonVariant = "secondary" | "ghost" | "danger" | "accent";

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children"
> {
  icon: LucideIcon;
  // Required: an icon-only control has no visible text, so this is the only
  // accessible name. Also used as the tooltip.
  label: string;
  variant?: IconButtonVariant;
  size?: number;
  // Opt a caller into ChromeIcon's theme-override lookup (see
  // packages/ui/src/components/ChromeIcon) instead of always rendering
  // `icon` directly — same "name a slot, fall back to this glyph" shape
  // Window's own title-bar controls use, just reachable from any
  // IconButton call site instead of being wired bespoke per component. A
  // plain string, not plugin-sdk's ChromeIconName: this package doesn't
  // depend on plugin-sdk, and the registry only ever compares strings.
  chromeIconName?: string;
}

// Square icon-only action button for dense rows (list item edit/delete,
// confirm/cancel), where a full-width labelled Button would dominate the
// row it belongs to.
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      icon,
      label,
      variant = "secondary",
      size = 15,
      className,
      chromeIconName,
      ...rest
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type="button"
        aria-label={label}
        title={label}
        className={cx(styles.iconButton, styles[variant], className)}
        {...rest}
      >
        {chromeIconName ? (
          <ChromeIcon
            name={chromeIconName}
            fallback={icon}
            size={size}
            aria-hidden="true"
          />
        ) : (
          <Icon icon={icon} size={size} aria-hidden="true" />
        )}
      </button>
    );
  },
);
