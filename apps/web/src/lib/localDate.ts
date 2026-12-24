/**
 * A date input gives a bare YYYY-MM-DD in the reader's own calendar. Widened
 * to the end of that day *locally*, so a token dated "today" is usable for
 * the rest of the reader's today: the end of the UTC day had already passed
 * by evening west of Greenwich, and ran into the next morning east of it.
 */
export function endOfLocalDay(date: string): string {
  return new Date(`${date}T23:59:59.999`).toISOString();
}

/** Today as YYYY-MM-DD in the reader's own calendar, for the input's `min`. */
export function todayLocalDate(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}
