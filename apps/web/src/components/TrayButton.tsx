import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";

import { cx } from "@campaignos/ui";

import styles from "./TrayButton.module.css";

export type TrayButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

// The borderless icon button both shell bars put in their tray. Not
// @campaignos/ui's IconButton on purpose: the bars size these off their own
// shell metrics (Taskbar's fixed 32px, MobileStatusBar's
// --statusbar-button-size, which the touch/short-viewport overrides in
// MobileDesktop.module.css move with the bar's height), and IconButton's
// 28px/44px-coarse sizing would either overflow the 40px touch status bar
// or leave the taskbar's tray misaligned. The size stays a CSS custom
// property (--tray-button-size / --tray-button-pad-x) so each bar keeps its
// own metrics while the look lives here once.
export const TrayButton = forwardRef<HTMLButtonElement, TrayButtonProps>(
  function TrayButton({ className, type = "button", ...rest }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        className={cx(styles.trayButton, className)}
        {...rest}
      />
    );
  },
);
