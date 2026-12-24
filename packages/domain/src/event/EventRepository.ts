import { Entity } from "../entity";
import { Event } from "./Event";
import { EventId } from "./EventId";
import type { EventOrderAssignment, EventOrderEntry } from "./EventOrdering";
import type { EventVisibility } from "./EventVisibility";

/**
 * Narrows a list read to the given visibility levels, inside the query — so
 * the read's row cap applies to what the caller may see, not to rows it is
 * about to discard. Omitted (or null) means every level.
 */
export interface EventListFilter {
  visibilities?: readonly EventVisibility[] | null;
}

export interface EventRepository {
  findById(id: EventId): Promise<Event | null>;

  findByCampaign(
    campaignId: string,
    filter?: EventListFilter,
  ): Promise<Event[]>;

  findBySession(sessionId: string, filter?: EventListFilter): Promise<Event[]>;

  /**
   * The highest sortOrder in the campaign, or 0 when it has no events yet —
   * so a new event takes `max + 1` and lands at the end of the timeline.
   * Mirrors SessionRepository.findMaxSessionNumber.
   */
  findMaxSortOrder(campaignId: string): Promise<number>;

  /**
   * Every event's id and sortOrder, in timeline order.
   *
   * Deliberately not subject to the row cap the full-event reads use: a
   * renumber computed against a truncated timeline would rewrite the visible
   * head and silently strand everything past the cut. Two integers-worth of
   * columns per row is a different cost class from the full record, so the
   * DoS argument behind that cap does not apply here.
   */
  findOrdering(campaignId: string): Promise<EventOrderEntry[]>;

  /**
   * Applies a precomputed ordering atomically. Callers pass only the rows
   * that actually changed (see EventOrdering.changedAssignments).
   */
  applyOrder(assignments: EventOrderAssignment[]): Promise<void>;

  /**
   * Builds and inserts a new event at the end of the campaign's timeline as
   * one step serialized per campaign: `build` receives `max + 1` and the
   * campaign's current event count, both computed under the lock, so
   * concurrent appends (and moves, see `reorder`) can never observe the same
   * maximum and collide on a sortOrder, nor both slip under a size cap.
   */
  appendToTimeline(
    campaignId: string,
    build: (nextSortOrder: number, existingCount: number) => Event,
  ): Promise<Event>;

  /**
   * Reads the campaign's ordering, lets `compute` derive the assignments to
   * write (throwing aborts with nothing written), and applies them, all under
   * the same per-campaign lock `appendToTimeline` takes. A move computed from
   * an ordering read outside the lock could be applied on top of a concurrent
   * create and leave duplicate sortOrders.
   */
  reorder(
    campaignId: string,
    compute: (ordering: EventOrderEntry[]) => EventOrderAssignment[],
  ): Promise<void>;

  create(event: Event): Promise<void>;

  update(event: Event): Promise<void>;

  delete(id: EventId): Promise<void>;

  /**
   * Adds the entity to the event, or updates its role if it is already
   * there. An undefined `role` leaves an existing participant's role as it
   * is; `null` clears it.
   *
   * Returns false, writing nothing, when adding a new participant would take
   * the event past `maxParticipants` — checked under a lock on the event so
   * two concurrent attaches cannot both slip under the cap.
   */
  attachParticipant(
    eventId: EventId,
    entityId: string,
    role: string | null | undefined,
    maxParticipants: number,
  ): Promise<boolean>;

  detachParticipant(eventId: EventId, entityId: string): Promise<void>;

  /**
   * Removes the entity from every event it takes part in. EventParticipant
   * is a join row (only an optional role), so this is a hard delete —
   * see EntityService.deleteEntity, which soft-deletes the entity itself
   * and so never triggers the database's ON DELETE CASCADE.
   */
  detachParticipantFromAllEvents(entityId: string): Promise<void>;

  findParticipants(eventId: EventId): Promise<Entity[]>;

  /**
   * `findParticipants` for many events in one read, keyed by event id. An
   * event with no live participants is absent from the map. Each list has
   * the same order, soft-delete filter and per-event cap as the single read.
   */
  findParticipantsForEvents(
    eventIds: EventId[],
  ): Promise<Map<string, Entity[]>>;
}
