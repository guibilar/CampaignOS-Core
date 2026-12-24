import { ValidationError } from "../shared";

/**
 * Reordering a timeline spans every event in a campaign, so it belongs to no
 * single Event aggregate — these are pure functions over a projection of the
 * whole set, the same shape `permission/EventAccess.ts` and
 * `permission/VisibilityFilter.ts` already take for collection-level rules.
 *
 * Nothing here touches Prisma or rehydrates an aggregate: a move rewrites one
 * integer on each of up to a few hundred rows, and loading rich aggregates to
 * do that would cost hundreds of reads to enforce rules this module has
 * already enforced. `EventService.moveEvent` is the only caller.
 */

/**
 * The most events one campaign's timeline holds.
 *
 * A move recomputes the whole campaign's ordering in memory and writes back
 * the rows that shifted, so an unbounded timeline would mean an unbounded
 * transaction; and the timeline list reads every event to draw it. Both stop
 * at this bound, and creating past it is refused, so the list can never
 * silently end before the timeline does — which is what happened when the
 * list stopped at 500 while creation went on appending at `max + 1`.
 */
export const MAX_TIMELINE_EVENTS = 2000;

export interface EventOrderEntry {
  id: string;
  sortOrder: number;
  // The read path's second sort key. Optional only so a projection without
  // it still sorts totally (by id); the repository always supplies it.
  createdAt?: Date;
}

export interface EventOrderAssignment {
  id: string;
  sortOrder: number;
}

/**
 * The campaign's ordering read back in the order the timeline draws it.
 *
 * Sorts defensively rather than trusting the caller: `sortOrder` carries no
 * unique constraint (a renumber would violate one at intermediate states —
 * see the migration's comment), so duplicates and gaps are possible and must
 * resolve to one stable answer — and it must be the *same* answer the
 * timeline reads draw (`sortOrder, createdAt, id`), or a drop next to a tied
 * pair anchors against a row the user never saw there. `id` is the final
 * tiebreaker so the result is total, never dependent on the order rows
 * happened to arrive in; compared by code unit like the database's `id`
 * ordering rather than by locale.
 */
function sortedEntries(entries: EventOrderEntry[]): EventOrderEntry[] {
  return [...entries].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * The new ordering after moving `eventId` to sit directly after
 * `afterEventId` — or to the very front when that is null.
 *
 * Anchored by id rather than by index so a client working from a stale or
 * partial view (the timeline read caps at 500 rows) still names an
 * unambiguous position.
 *
 * Returns a contiguous 1..n assignment for the whole campaign, *regenerated*
 * rather than derived from the incoming numbers — the same choice
 * `Counter.buildSteps` makes for step indices. That means a move is also the
 * repair for an ordering that drifted, and it is why callers should pass this
 * through `changedAssignments` instead of writing all n rows.
 */
export function moveEventInOrder(
  entries: EventOrderEntry[],
  eventId: string,
  afterEventId: string | null,
): EventOrderAssignment[] {
  const ordered = sortedEntries(entries);
  const fromIndex = ordered.findIndex((entry) => entry.id === eventId);

  if (fromIndex === -1) {
    throw new ValidationError("Event is not part of this campaign's timeline.");
  }

  if (afterEventId === eventId) {
    throw new ValidationError("An event cannot be moved after itself.");
  }

  if (afterEventId !== null) {
    const anchorExists = ordered.some((entry) => entry.id === afterEventId);

    if (!anchorExists) {
      throw new ValidationError(
        "Anchor event is not part of this campaign's timeline.",
      );
    }
  }

  const [moved] = ordered.splice(fromIndex, 1);
  // Located after the removal, not before it: with the moved event taken out,
  // the anchor's index is its final one, so the insert point is simply the
  // slot after it. Finding the anchor first and adjusting for the direction of
  // travel is the classic off-by-one here.
  const anchorIndex =
    afterEventId === null
      ? -1
      : ordered.findIndex((entry) => entry.id === afterEventId);

  ordered.splice(anchorIndex + 1, 0, moved);

  return ordered.map((entry, index) => ({
    id: entry.id,
    sortOrder: index + 1,
  }));
}

/**
 * Only the rows whose number actually changed.
 *
 * A move near the tail of a long timeline shifts a handful of events; writing
 * the whole campaign back would turn every drag into hundreds of pointless
 * updates (and hundreds of pointless `updatedAt` bumps).
 */
export function changedAssignments(
  before: EventOrderEntry[],
  after: EventOrderAssignment[],
): EventOrderAssignment[] {
  const previous = new Map(before.map((entry) => [entry.id, entry.sortOrder]));

  return after.filter(
    (assignment) => previous.get(assignment.id) !== assignment.sortOrder,
  );
}
