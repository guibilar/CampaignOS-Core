import { cx } from "../../lib/cx";
import styles from "./Meter.module.css";

// The four steps of the shared gauge ramp, in order. Named for the gauge
// rather than for any one thing measured on it: a combat bar's "down" and a
// countdown's "expired" are the same last step, and calling it `spent` is
// what stops each consumer inventing its own fourth word.
export type MeterBand = "healthy" | "wounded" | "critical" | "spent";

const BAND_CLASS: Record<MeterBand, string> = {
  healthy: styles.healthy,
  wounded: styles.wounded,
  critical: styles.critical,
  spent: styles.spent,
};

export interface MeterProps {
  // 0–1. Clamped, so a caller doesn't have to guard an over-healed character
  // or a countdown that has run past zero.
  fraction: number;
  band: MeterBand;
  /**
   * Names what is being measured, for screen readers: "Hit Points", "Time
   * remaining".
   *
   * Omit for a bar whose value is already stated in text right beside it —
   * the tray's countdown, whose reading carries its own aria-label. That bar
   * is then decorative, and announcing the same number twice is worse than
   * not announcing it at all.
   */
  label?: string;
  /**
   * Which ARIA role the bar reports under. They are not interchangeable:
   * `meter` is a scalar within a known range (hit points), `progressbar` is
   * how far through something we are (a countdown). Defaults to `meter`.
   */
  role?: "meter" | "progressbar";
  /**
   * What the value IS, in the units the caller thinks in — 9 of 15 hit
   * points, say. Omit for a meter whose real value the viewer isn't allowed
   * to know (a masked combatant), and the fill percentage is announced
   * instead, which is exactly the granularity the bar itself discloses.
   */
  value?: { now: number; min: number; max: number };
  // Overrides what is announced, for a meter whose number would mean nothing
  // said aloud — a masked bar announcing "Wounded" rather than "66".
  valueText?: string;
  className?: string;
}

/**
 * A horizontal gauge over the shared four-stop ramp.
 *
 * Five places drew this independently: a combat bar and its masked
 * counterpart in a plugin, and three timer surfaces in apps/web. All
 * five reached for the same `--hp-*` tokens; none of them shared a line of
 * markup, so each had arrived at different semantics — one meter, one
 * progressbar, one with no ARIA at all. Which of those is right depends on
 * what is being measured, so it stays the caller's call; what they now share
 * is the ramp, the fill and the clamping.
 *
 * Sizing belongs to the caller too: pass a className. This has no opinion
 * about how tall a bar should be in your surface beyond a default.
 */
export function Meter({
  fraction,
  band,
  label,
  role = "meter",
  value,
  valueText,
  className,
}: MeterProps) {
  const clamped = Math.max(
    0,
    Math.min(1, Number.isFinite(fraction) ? fraction : 0),
  );
  const percent = Math.round(clamped * 100);

  // No label means nothing here is worth announcing separately from whatever
  // states the value in text beside it.
  const semantics = label
    ? {
        role,
        "aria-label": label,
        "aria-valuenow": value ? value.now : percent,
        "aria-valuemin": value ? value.min : 0,
        "aria-valuemax": value ? value.max : 100,
        "aria-valuetext": valueText,
      }
    : { "aria-hidden": true };

  return (
    <div className={cx(styles.track, className)} {...semantics}>
      <div
        className={cx(styles.fill, BAND_CLASS[band])}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
