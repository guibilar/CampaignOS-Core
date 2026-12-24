import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";

import { cx } from "../../lib/cx";
import styles from "./Button.module.css";

export type ButtonVariant =
  "primary" | "secondary" | "ghost" | "text" | "destructive" | "tab";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  // Stretch to the container's width — the auth pages' submit buttons, which
  // each used to carry the same inline style.
  fullWidth?: boolean;
}

// Defaults to type="button", matching IconButton. HTML's own default is
// "submit", so a Button dropped anywhere inside a <Form> would otherwise
// submit it — a Cancel button that saves the form. Callers that do want to
// submit pass type="submit" explicitly, which still wins.

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    { variant = "primary", fullWidth, className, type = "button", ...rest },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cx(
          styles.button,
          styles[variant],
          fullWidth && styles.fullWidth,
          className,
        )}
        {...rest}
      />
    );
  },
);
