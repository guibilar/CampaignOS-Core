import { expect, it } from "vitest";
import { formatRelativeTimestamp, formatTimestamp } from "./timestamps";

const NOW = Date.UTC(2026, 5, 15);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

it.each([
  [0.9 * MINUTE, 0, "minute"],
  [59 * MINUTE, -59, "minute"],
  [59.6 * MINUTE, -1, "hour"],
  [23.6 * HOUR, -1, "day"],
  [5 * DAY, -5, "day"],
  [29.6 * DAY, -1, "month"],
] as const)("rounds %d ms up to the next unit", (ms, count, unit) => {
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  expect(formatRelativeTimestamp(ago(ms), NOW)).toBe(
    formatter.format(count, unit),
  );
});

it("shows the date once it would round to a year", () => {
  const iso = ago(364 * DAY);
  expect(formatRelativeTimestamp(iso, NOW)).toBe(formatTimestamp(iso));
});
