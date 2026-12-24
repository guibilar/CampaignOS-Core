// Duration formatting for the timer surfaces. `lib/timestamps.ts` next door
// covers dates and relative times; this is the elapsed/remaining half, which
// Intl has no useful primitive for at second resolution.

/**
 * A duration as a clock reading: `m:ss` under an hour, `h:mm:ss` at or above
 * it. Minutes are unpadded in the short form (`7:05`, not `07:05`) so the
 * common case reads like a stopwatch rather than a timestamp.
 *
 * Rounds toward zero on the seconds, so a countdown shows "0:00" for the
 * whole final second rather than flicking to it only as it goes negative.
 *
 * Negative input formats its magnitude with a leading minus — an overrun
 * countdown reads `-0:12`, which is exactly what a table wants to see when
 * the Storyteller let it run past zero.
 */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.floor(Math.abs(totalSeconds));
  // From the floored magnitude, so the first fraction of a second past zero
  // reads "0:00" rather than "-0:00".
  const negative = totalSeconds < 0 && seconds > 0;

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  const body =
    hours > 0
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
      : `${minutes}:${String(secs).padStart(2, "0")}`;

  return negative ? `-${body}` : body;
}

/**
 * The same duration spelled out for assistive tech, where "7:05" is read as
 * a time of day rather than a length. Used for the `aria-label` on every
 * timer readout.
 */
export function describeDuration(totalSeconds: number): string {
  const seconds = Math.floor(Math.abs(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} hour${hours === 1 ? "" : "s"}`);
  if (minutes > 0) parts.push(`${minutes} minute${minutes === 1 ? "" : "s"}`);
  // Always mention seconds when nothing else was said, so "0 seconds" beats
  // an empty string for a timer sitting at zero.
  if (secs > 0 || parts.length === 0) {
    parts.push(`${secs} second${secs === 1 ? "" : "s"}`);
  }

  const body = parts.join(" ");

  return totalSeconds < 0 && seconds > 0 ? `${body} over` : body;
}

/**
 * Parse a duration the Storyteller typed into the timer form. Accepts a bare
 * count of seconds (`90`), or a colon clock (`1:30`, `1:05:00`) — people
 * reach for both, and rejecting either would be an odd thing for a field
 * labelled "duration" to do. Returns null for anything unparseable, which the
 * form surfaces as a validation message rather than silently coercing.
 */
export function parseDuration(input: string): number | null {
  const trimmed = input.trim();

  if (trimmed.length === 0) {
    return null;
  }

  const parts = trimmed.split(":");

  if (parts.length > 3) {
    return null;
  }

  // Plain decimal only. `Number()` alone also accepts "" (so "1:" was 60
  // seconds), "1e2" and "0x1F", none of which is a duration.
  if (parts.some((part) => !/^\d+$/.test(part))) {
    return null;
  }

  const numbers = parts.map((part) => Number(part));

  // Any segment after the first is a 60-based sub-unit, so "1:75" is a typo,
  // not 135 seconds.
  if (numbers.slice(1).some((value) => value > 59)) {
    return null;
  }

  return numbers.reduce((total, value) => total * 60 + value, 0);
}
