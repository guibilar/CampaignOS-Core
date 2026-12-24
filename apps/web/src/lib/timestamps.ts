// The API serializes every timestamp as an ISO string (see each module's
// GraphQL resolvers, e.g. entities/graphql/resolvers/Entity.ts). These render
// them in the viewer's own locale — `undefined` as the locale argument means
// "whatever the browser is set to", same call shape DashboardPage already
// uses for a campaign's last-played date.

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "unknown";
  }
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// formatTimestamp for fields the schema allows to be absent (a token never
// used, a user who never logged in). The dash matches what those surfaces
// already rendered for "no value". A bare calendar date (yyyy-mm-dd) is
// reparsed as *local* midnight before formatting: date-only ISO strings
// parse as UTC midnight, which toLocaleDateString would render as the
// previous day for every viewer west of UTC.
export function formatDate(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!dateOnly) {
    return formatTimestamp(iso);
  }
  const date = new Date(
    Number(dateOnly[1]),
    Number(dateOnly[2]) - 1,
    Number(dateOnly[3]),
  );
  if (Number.isNaN(date.getTime())) {
    return "unknown";
  }
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// Clock-face time for feeds where the day is obvious from context (the dice
// log) — the empty-locale array means the browser's own locale, same as the
// `undefined` the date helpers pass.
export function formatTimeOfDay(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "unknown";
  }
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 60 * 60 * 1000],
  ["month", 30 * 24 * 60 * 60 * 1000],
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
];

// "3 days ago" reads faster than a date when the question is "is this
// stale?", which is what a list of notes about an entity is really asking.
// Falls back to the absolute date past a year, where precision matters more
// than recency.
export function formatRelativeTimestamp(
  iso: string,
  now: number = Date.now(),
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "unknown";
  }

  const elapsed = date.getTime() - now;
  const magnitude = Math.abs(elapsed);
  if (magnitude >= RELATIVE_UNITS[0][1]) {
    return formatTimestamp(iso);
  }

  const formatter = new Intl.RelativeTimeFormat(undefined, {
    numeric: "auto",
  });
  for (const [unit, ms] of RELATIVE_UNITS) {
    if (magnitude >= ms) {
      return formatter.format(Math.round(elapsed / ms), unit);
    }
  }
  return formatter.format(0, "minute");
}
