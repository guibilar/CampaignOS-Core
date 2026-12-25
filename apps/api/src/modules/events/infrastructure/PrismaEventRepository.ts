import {
  Entity,
  Event,
  EventId,
  EventRepository,
  MAX_TIMELINE_EVENTS,
  NotFoundError,
} from "@campaignos/domain";
import { withMissingParentMapped } from "../../../shared/missingParent";
import type {
  EventListFilter,
  EventOrderAssignment,
  EventOrderEntry,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { Prisma } from "@campaignos/database";
import { EventMapper } from "./EventMapper";
import { EntityMapper } from "@campaignos/database";
import { MAX_LIST_RESULTS } from "@campaignos/database";

/**
 * The timeline's order: `sortOrder` first, then two tiebreakers.
 *
 * `sortOrder` has no unique constraint (see the schema comment), so ties are
 * possible after a concurrent create. createdAt then id make the result total,
 * which is what lets the client trust that its array index matches the
 * server's and lets MAX_LIST_RESULTS cut at a deterministic point.
 */
const TIMELINE_ORDER: Prisma.EventOrderByWithRelationInput[] = [
  { sortOrder: "asc" },
  { createdAt: "asc" },
  { id: "asc" },
];

/**
 * Serializes timeline-order writes per campaign. sortOrder deliberately has
 * no unique constraint (a move renumbers a run of rows), so the database
 * cannot arbitrate; a transaction-scoped advisory lock keyed on the campaign
 * does instead. It is released automatically at commit/rollback, needs no
 * migration, and never blocks other campaigns.
 */
async function lockTimeline(
  tx: Prisma.TransactionClient,
  campaignId: string,
): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtext(${`event-timeline:${campaignId}`}))
  `;
}

function visibilityWhere(filter: EventListFilter | undefined) {
  return filter?.visibilities
    ? { visibility: { in: [...filter.visibilities] } }
    : {};
}

export class PrismaEventRepository implements EventRepository {
  async findById(id: EventId): Promise<Event | null> {
    const record = await prisma.event.findUnique({
      where: {
        id: id.toString(),
      },
    });

    if (!record) {
      return null;
    }

    return EventMapper.toDomain(record);
  }

  async findByCampaign(
    campaignId: string,
    filter?: EventListFilter,
  ): Promise<Event[]> {
    const records = await prisma.event.findMany({
      where: {
        campaignId,
        ...visibilityWhere(filter),
      },
      orderBy: TIMELINE_ORDER,
      // The whole timeline, not MAX_LIST_RESULTS: a new event is appended at
      // the end, so a list cut at 500 hid every event created past it — from
      // the Timeline window and from being moved. Creation stops at the same
      // bound (EventService.createEvent), so this reads everything there is.
      take: MAX_TIMELINE_EVENTS,
    });

    return records.map(EventMapper.toDomain);
  }

  async findBySession(
    sessionId: string,
    filter?: EventListFilter,
  ): Promise<Event[]> {
    const records = await prisma.event.findMany({
      where: {
        sessionId,
        ...visibilityWhere(filter),
      },
      orderBy: TIMELINE_ORDER,
      take: MAX_TIMELINE_EVENTS,
    });

    return records.map(EventMapper.toDomain);
  }

  async findMaxSortOrder(campaignId: string): Promise<number> {
    const result = await prisma.event.aggregate({
      where: { campaignId },
      _max: { sortOrder: true },
    });

    return result._max.sortOrder ?? 0;
  }

  async findOrdering(campaignId: string): Promise<EventOrderEntry[]> {
    // Two integers per row rather than the whole record, which is why this is
    // not subject to MAX_LIST_RESULTS: a renumber computed against a truncated
    // timeline would rewrite the head and strand the tail. EventService caps
    // it at a much higher bound and refuses past that rather than truncating.
    return prisma.event.findMany({
      where: { campaignId },
      select: { id: true, sortOrder: true, createdAt: true },
      orderBy: TIMELINE_ORDER,
    });
  }

  async applyOrder(assignments: EventOrderAssignment[]): Promise<void> {
    if (assignments.length === 0) {
      return;
    }

    // One transaction, for the reason PrismaCounterRepository.update gives:
    // a half-applied renumber leaves the timeline in an order nobody asked
    // for, and there is no way to tell from the rows that it happened.
    //
    // Per-row updates rather than a single raw UPDATE ... FROM (VALUES ...)
    // so Prisma's @updatedAt still fires — a column that means "when this was
    // last touched" for some code paths and not others is worse than the
    // extra statements.
    await prisma.$transaction(
      assignments.map((assignment) =>
        prisma.event.update({
          where: { id: assignment.id },
          data: { sortOrder: assignment.sortOrder },
        }),
      ),
    );
  }

  async appendToTimeline(
    campaignId: string,
    build: (nextSortOrder: number, existingCount: number) => Event,
  ): Promise<Event> {
    return withSessionMissingMapped(() =>
      prisma.$transaction(async (tx) => {
        await lockTimeline(tx, campaignId);

        const result = await tx.event.aggregate({
          where: { campaignId },
          _max: { sortOrder: true },
          _count: { _all: true },
        });
        const event = build(
          (result._max.sortOrder ?? 0) + 1,
          result._count._all,
        );

        await tx.event.create({ data: EventMapper.toPersistence(event) });

        return event;
      }),
    );
  }

  async reorder(
    campaignId: string,
    compute: (ordering: EventOrderEntry[]) => EventOrderAssignment[],
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await lockTimeline(tx, campaignId);

      const ordering = await tx.event.findMany({
        where: { campaignId },
        select: { id: true, sortOrder: true, createdAt: true },
        orderBy: TIMELINE_ORDER,
      });

      const assignments = compute(ordering);
      if (assignments.length === 0) {
        return;
      }

      // One statement for the whole renumber. A row-per-update loop is up to
      // MAX_TIMELINE_EVENTS sequential round trips inside an interactive
      // transaction, which runs under Prisma's 5s default timeout — a long
      // timeline (or a second move queued on the advisory lock) blew through
      // it and surfaced as an opaque P2028 500 with the move rolled back.
      await tx.$executeRaw`
        UPDATE "Event" AS e
        SET "sortOrder" = v.sort_order, "updatedAt" = now()
        FROM unnest(
          ${assignments.map((assignment) => assignment.id)}::text[],
          ${assignments.map((assignment) => assignment.sortOrder)}::int[]
        ) AS v(id, sort_order)
        WHERE e.id = v.id
      `;
    });
  }

  async create(event: Event): Promise<void> {
    await withSessionMissingMapped(() =>
      prisma.event.create({
        data: EventMapper.toPersistence(event),
      }),
    );
  }

  async update(event: Event): Promise<void> {
    // sortOrder is left out on purpose: only appendToTimeline and reorder
    // write it, both under the timeline lock. This aggregate was read before
    // that lock was ever taken, so writing its sortOrder back would undo any
    // reorder that landed between this edit's read and its write — and with
    // no unique constraint on the column, nothing would catch the duplicate
    // position it left behind. id/campaignId/createdAt never change either.
    //
    // And only the columns this request changed: a description edit that read
    // the event as PUBLIC used to write PUBLIC back over a concurrent switch
    // to STORYTELLER, republishing it.
    const columns = EventMapper.toUpdatableColumns(event);
    const { count } = await withSessionMissingMapped(() =>
      prisma.event.updateMany({
        where: { id: event.Id.toString() },
        data: {
          ...EventMapper.snapshots.changed(event, columns),
          updatedAt: event.UpdatedAt,
        },
      }),
    );
    if (count === 0) {
      throw new NotFoundError("Event not found.");
    }
    EventMapper.snapshots.remember(event, columns);
  }

  /**
   * Conditional image write for EventService: only applies while the row
   * still holds `expected`, so of two racing image writes exactly one lands.
   */
  async swapImage(
    eventId: string,
    expected: string | null,
    next: string | null,
    updatedAt: Date,
  ): Promise<boolean> {
    const { count } = await prisma.event.updateMany({
      where: { id: eventId, image: expected },
      data: { image: next, updatedAt },
    });

    return count === 1;
  }

  async delete(id: EventId): Promise<void> {
    // deleteMany: a concurrent delete that got there first is a
    // NotFoundError, not Prisma's P2025 surfacing as an opaque 500.
    const { count } = await prisma.event.deleteMany({
      where: {
        id: id.toString(),
      },
    });
    if (count === 0) {
      throw new NotFoundError("Event not found.");
    }
  }

  async attachParticipant(
    eventId: EventId,
    entityId: string,
    role: string | null | undefined,
    maxParticipants: number,
  ): Promise<boolean> {
    const id = eventId.toString();

    return prisma.$transaction(async (tx) => {
      // Serializes attaches to this event, so the count below is still true
      // when the insert lands.
      const events = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Event" WHERE id = ${id} FOR UPDATE`;
      if (events.length === 0) {
        throw new NotFoundError("Event not found.");
      }

      // Held until commit. Deleting an entity stamps this row and only then
      // detaches its participations, so a delete that comes second waits here
      // and removes the row written below; one that came first is seen.
      const entities = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Entity"
        WHERE id = ${entityId} AND "deletedAt" IS NULL FOR SHARE`;
      if (entities.length === 0) {
        throw new NotFoundError("Entity not found.");
      }

      const existing = await tx.eventParticipant.findUnique({
        where: { eventId_entityId: { eventId: id, entityId } },
        select: { eventId: true },
      });

      if (existing) {
        // Re-attaching without a role is "make sure they're in it", not
        // "and forget what they were".
        if (role !== undefined) {
          await tx.eventParticipant.update({
            where: { eventId_entityId: { eventId: id, entityId } },
            data: { role },
          });
        }

        return true;
      }

      const count = await tx.eventParticipant.count({
        where: { eventId: id, entity: { deletedAt: null } },
      });

      if (count >= maxParticipants) {
        return false;
      }

      await tx.eventParticipant.create({
        data: { eventId: id, entityId, role: role ?? null },
      });

      return true;
    });
  }

  async detachParticipant(eventId: EventId, entityId: string): Promise<void> {
    await prisma.eventParticipant.deleteMany({
      where: { eventId: eventId.toString(), entityId },
    });
  }

  async detachParticipantFromAllEvents(entityId: string): Promise<void> {
    await prisma.eventParticipant.deleteMany({ where: { entityId } });
  }

  async findParticipants(eventId: EventId): Promise<Entity[]> {
    const records = await prisma.entity.findMany({
      where: {
        // Entities are soft-deleted, and EntityService.deleteEntity detaches
        // participations in a separate statement from the one that stamps
        // deletedAt — so a row can legitimately point at a deleted entity in
        // between. Every other Entity read filters these out; without it a
        // deleted NPC keeps rendering on the timeline with its full sheet.
        deletedAt: null,
        eventParticipations: {
          some: {
            eventId: eventId.toString(),
          },
        },
      },
      orderBy: {
        name: "asc",
      },
      // DoS backstop: cap participants materialized for a single event.
      take: MAX_LIST_RESULTS,
    });

    return records.map(EntityMapper.toDomain);
  }

  async findParticipantsForEvents(
    eventIds: EventId[],
  ): Promise<Map<string, Entity[]>> {
    const byEvent = new Map<string, Entity[]>();

    if (eventIds.length === 0) {
      return byEvent;
    }

    // One read for every event: the same live-entity filter and name order as
    // findParticipants, grouped and capped per event in memory.
    const participations = await prisma.eventParticipant.findMany({
      where: {
        eventId: { in: eventIds.map((id) => id.toString()) },
        entity: { deletedAt: null },
      },
      include: { entity: true },
      orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
    });

    for (const participation of participations) {
      const entities = byEvent.get(participation.eventId) ?? [];

      if (entities.length < MAX_LIST_RESULTS) {
        entities.push(EntityMapper.toDomain(participation.entity));
      }
      byEvent.set(participation.eventId, entities);
    }

    return byEvent;
  }
}

/** The service checks the event's session before writing. */
function withSessionMissingMapped<T>(write: () => Promise<T>): Promise<T> {
  return withMissingParentMapped(write, "Session not found.");
}
