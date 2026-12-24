import type { ReactNode } from "react";

import { cx } from "../../lib/cx";
import styles from "./SegmentedControl.module.css";

export interface SegmentedControlOption {
  value: string;
  label: ReactNode;
  // Tooltip — and, for an icon-only `label`, the accessible name: a bare
  // aria-hidden icon leaves the button nameless, so `title` doubles as
  // aria-label whenever it is provided.
  title?: string;
}

export interface SegmentedControlProps {
  options: SegmentedControlOption[];
  value: string;
  onChange: (value: string) => void;
  // Required: the group's buttons only make sense as a set ("Regular" alone
  // says nothing), and role="group" is silent without a name.
  "aria-label": string;
  size?: "sm" | "md";
  className?: string;
}

// A one-of-N toggle row: one button per option, the active one pressed.
// Before this existed the same shape was hand-rolled at least four times,
// and the copies disagreed on whether a screen reader was told anything at
// all (aria-pressed vs. a styling-only data-attribute). Each button carries
// data-value so a caller's stylesheet can recolor a specific option's
// pressed state (the Lanternfall difficulty pill's per-difficulty colors).
export function SegmentedControl({
  options,
  value,
  onChange,
  "aria-label": ariaLabel,
  size = "md",
  className,
}: SegmentedControlProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cx(styles.group, styles[size], className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={styles.option}
          data-value={option.value}
          title={option.title}
          aria-label={option.title}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
