/**
 * The fields of `next` that differ from `baseline` — what an edit form should
 * send.
 *
 * Sending every field on save overwrote whatever someone else had changed
 * since the form opened: the server diffs against the row as it is *now*, so a
 * stale value the user never touched still counted as a change. A Storyteller
 * fixing a typo in an event that had meanwhile been revealed to the players
 * hid it again. Diffing against what the form was opened with sends only what
 * this user actually edited. `null` baseline (nothing saved yet) sends all.
 */
export function changedFields<T extends Record<string, unknown>>(
  baseline: T | null,
  next: T,
): Partial<T> {
  if (baseline === null) {
    return { ...next };
  }

  const changed: Partial<T> = {};

  for (const key of Object.keys(next) as Array<keyof T>) {
    if (next[key] !== baseline[key]) {
      changed[key] = next[key];
    }
  }

  return changed;
}
