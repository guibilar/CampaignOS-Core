// Small substring + prefix-boost scorer for the command palette. Campaign
// entity/note/session lists are already unpaginated (fetched in full by the
// time this runs), so there's no need for a fuzzy-search dependency here —
// revisit only if that stops being true (a pagination problem, not a
// search-library one).
export function scoreMatch(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  if (!q) {
    return 0;
  }

  const t = text.toLowerCase();
  if (t === q) {
    return 100;
  }
  if (t.startsWith(q)) {
    return 80;
  }

  const index = t.indexOf(q);
  if (index === -1) {
    return -1;
  }
  return 50 - Math.min(index, 49);
}

/**
 * Demotes a secondary-field match (a note's body, a shortcut's key combo) so
 * a title hit always sorts above it — without ever turning a real match into
 * a miss. A deep match already scores 1, the floor of scoreMatch's range, so
 * subtracting the penalty outright would drop it below zero and filter it out
 * of the results entirely.
 */
export function penalizeSecondary(score: number, penalty = 5): number {
  return score < 0 ? -1 : Math.max(0, score - penalty);
}
