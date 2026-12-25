import {
  CampaignRole,
  changedAssignments,
  Entity,
  EntityId,
  EntityRepository,
  Event,
  EventId,
  EventListFilter,
  EventRepository,
  EventVisibility,
  isUploadOwnedBy,
  MAX_EVENT_PARTICIPANTS,
  MAX_TIMELINE_EVENTS,
  moveEventInOrder,
  NotFoundError,
  readableEventVisibilities,
  SessionId,
  SessionRepository,
  ValidationError,
} from "@campaignos/domain";
import { assertNoNullFields } from "../../../shared/nullableInput";

// Neither DTO carries sortOrder, and that is deliberate: a new event's
// position comes from the timeline (findMaxSortOrder + 1) and an existing
// one's changes only through moveEvent. Two write paths for an ordering
// column is how orderings drift out of agreement with each other. Same reason
// CreateSessionDto omits sessionNumber.
/**
 * A blank sessionId means "no session". The web form's "None" option and
 * a hand-written client both send "" for it, and it used to fall through the
 * truthiness check in createEvent, skip validateSession, and reach Postgres
 * as a foreign key to no row — a P2003 surfacing as a masked 500.
 */
function normalizeSessionId(
  sessionId: string | null | undefined,
): string | null {
  if (sessionId === undefined || sessionId === null) {
    return null;
  }

  return sessionId.trim() === "" ? null : sessionId;
}

function filterFor(
  role: CampaignRole | undefined,
): EventListFilter | undefined {
  return role === undefined
    ? undefined
    : { visibilities: readableEventVisibilities(role) };
}

export interface CreateEventDto {
  campaignId: string;
  sessionId?: string | null;
  title: string;
  description?: string | null;
  occurredAt: string;
  visibility?: EventVisibility;
}

export interface UpdateEventDto {
  id: string;
  sessionId?: string | null;
  title?: string;
  description?: string | null;
  occurredAt?: string;
  visibility?: EventVisibility;
}

export interface MoveEventDto {
  eventId: string;
  /** The event this one should follow; null moves it to the front. */
  afterEventId?: string | null;
}

const MAX_PARTICIPANT_ROLE_LENGTH = 100;

/** Deletes a stored upload by its `/uploads/…` url. LocalImageStore satisfies it. */
export interface EventImageFileStore {
  delete(url: string): Promise<void>;
}

/**
 * Moves an event's image from `expected` to `next` only if it still holds
 * `expected`, answering whether it did. PrismaEventRepository satisfies it.
 */
export interface EventImageSwap {
  swapImage(
    eventId: string,
    expected: string | null,
    next: string | null,
    updatedAt: Date,
  ): Promise<boolean>;
}

export class EventService {
  constructor(
    private readonly repository: EventRepository,
    private readonly entityRepository: EntityRepository,
    private readonly sessionRepository: SessionRepository,
    /**
     * Where a replaced or removed illustration's file goes. Optional so tests
     * that never touch images need not supply one.
     */
    private readonly imageFiles?: EventImageFileStore,
    /**
     * Makes an image write conditional on the image this request read. Two
     * uploads racing, or a remove racing an upload, otherwise both read the
     * same `previous`, the last write wins and the loser's file is never
     * deleted — left on disk and served to every member under the event's
     * path. Optional so tests that never touch images need not supply one.
     */
    private readonly imageSwap?: EventImageSwap,
  ) {}

  async createEvent(input: CreateEventDto): Promise<Event> {
    const dto = { ...input, sessionId: normalizeSessionId(input.sessionId) };

    if (dto.sessionId) {
      await this.validateSession(dto.campaignId, dto.sessionId);
    }

    // Appended to the end of the timeline. There is no way to infer where it
    // belongs — occurredAt is free text and deliberately unordered — so the
    // honest default is "last", and the Storyteller drags it into place.
    // The maximum is read and the row inserted under one per-campaign lock, so
    // concurrent creates cannot both land on max + 1.
    return this.repository.appendToTimeline(
      dto.campaignId,
      (sortOrder, existingCount) => {
        // Checked under the append lock, so two creates cannot both slip in
        // at 1999. Past this the timeline list could not show the new event.
        if (existingCount >= MAX_TIMELINE_EVENTS) {
          throw new ValidationError(
            `A campaign's timeline holds at most ${MAX_TIMELINE_EVENTS} events.`,
          );
        }

        return Event.create({ ...dto, sortOrder });
      },
    );
  }

  /**
   * Places `eventId` directly after `afterEventId` on its campaign's
   * timeline, or at the very front when that is null.
   *
   * Anchored by id rather than index so a caller working from a capped or
   * stale list still names an unambiguous position — see EventOrdering.
   */
  async moveEvent(dto: MoveEventDto): Promise<Event> {
    const event = await this.getEventOrThrow(dto.eventId);
    const afterEventId = dto.afterEventId ?? null;

    if (afterEventId !== null) {
      const anchor = await this.repository.findById(
        EventId.fromString(afterEventId),
      );

      if (!anchor) {
        throw new NotFoundError("Anchor event not found.");
      }

      // Same cross-scope check validateSession makes: an anchor from another
      // campaign would otherwise splice two timelines together.
      if (anchor.CampaignId !== event.CampaignId) {
        throw new ValidationError(
          "Anchor event does not belong to this campaign.",
        );
      }
    }

    // Read, compute and write happen under one per-campaign lock: a move
    // computed from an ordering a concurrent create then extends would
    // otherwise reuse a sortOrder.
    await this.repository.reorder(event.CampaignId, (ordering) => {
      // Refusing loudly past the bound beats renumbering a truncated list,
      // which would silently strand everything past the cut. Only a timeline
      // that predates the creation cap can be this long.
      if (ordering.length > MAX_TIMELINE_EVENTS) {
        throw new ValidationError(
          "This campaign has too many events to reorder.",
        );
      }

      const reordered = moveEventInOrder(ordering, dto.eventId, afterEventId);

      // A move that changes nothing (dropping a row back where it started)
      // writes nothing - no updatedAt churn on the whole run.
      return changedAssignments(ordering, reordered);
    });

    return this.getEventOrThrow(dto.eventId);
  }

  async updateEvent(input: UpdateEventDto): Promise<Event> {
    assertNoNullFields(input, ["title", "occurredAt", "visibility"]);
    const dto =
      input.sessionId === undefined
        ? input
        : { ...input, sessionId: normalizeSessionId(input.sessionId) };
    const event = await this.getEventOrThrow(dto.id);

    if (dto.sessionId !== undefined && dto.sessionId !== null) {
      await this.validateSession(event.CampaignId, dto.sessionId);
    }

    if (dto.title !== undefined) {
      event.changeTitle(dto.title);
    }

    if (dto.description !== undefined) {
      event.changeDescription(dto.description);
    }

    if (dto.occurredAt !== undefined) {
      event.changeOccurredAt(dto.occurredAt);
    }

    if (dto.visibility !== undefined) {
      event.changeVisibility(dto.visibility);
    }

    if (dto.sessionId !== undefined) {
      event.changeSession(dto.sessionId);
    }

    await this.repository.update(event);

    return event;
  }

  /**
   * Points the event at an image LocalImageStore has already written, then
   * deletes the illustration it replaced. A swapped-out image used to stay on
   * disk and stay fetchable by every member who had loaded it — one replaced
   * because it spoiled something, say — the same gap entity portraits had.
   */
  async setEventImage(id: string, image: string): Promise<Event> {
    const event = await this.getEventOrThrow(id);
    const previous = event.Image;

    event.changeImage(image);
    await this.writeImage(event, previous, image);
    await this.deleteOwnImage(id, previous, image);

    return event;
  }

  async removeEventImage(id: string): Promise<Event> {
    const event = await this.getEventOrThrow(id);
    const previous = event.Image;

    event.changeImage(null);
    await this.writeImage(event, previous, null);
    await this.deleteOwnImage(id, previous, null);

    return event;
  }

  async deleteEvent(id: string): Promise<void> {
    const event = await this.getEventOrThrow(id);

    await this.repository.delete(event.Id);
    await this.deleteOwnImage(id, event.Image, null);
  }

  /**
   * Writes the image only if the row still holds what this request read. A
   * refusal throws, which for an upload sends `saveAndCommit` to delete the
   * file it just wrote — so neither side of a race leaves an orphan behind.
   */
  private async writeImage(
    event: Event,
    previous: string | null,
    next: string | null,
  ): Promise<void> {
    if (!this.imageSwap) {
      await this.repository.update(event);
      return;
    }

    const swapped = await this.imageSwap.swapImage(
      event.Id.toString(),
      previous,
      next,
      event.UpdatedAt,
    );

    if (!swapped) {
      // Either the event is gone or someone changed its image first.
      await this.getEventOrThrow(event.Id.toString());
      throw new ValidationError(
        "This event's image was changed by someone else. Reopen it and try again.",
      );
    }
  }

  /**
   * After the row has moved off `previous`, so a failed write never leaves a
   * broken image. Best effort: the write stands either way. Only a file the
   * event's own upload wrote is deleted — `Event.image` holds an uploads path,
   * and deleting whatever it named would be an arbitrary-delete handle.
   */
  private async deleteOwnImage(
    eventId: string,
    previous: string | null,
    next: string | null,
  ): Promise<void> {
    if (
      !previous ||
      previous === next ||
      !this.imageFiles ||
      !isUploadOwnedBy(previous, eventId)
    ) {
      return;
    }
    try {
      await this.imageFiles.delete(previous);
    } catch {
      // See above.
    }
  }

  async getEvent(id: string): Promise<Event> {
    return this.getEventOrThrow(id);
  }

  /**
   * With a `role`, only the events that role may read — filtered inside the
   * query, so the list's row cap counts visible events rather than letting
   * Storyteller-only ones push a Player's off the end. Without one, every
   * event (the Storyteller-side and internal callers).
   */
  async listEvents(campaignId: string, role?: CampaignRole): Promise<Event[]> {
    return this.repository.findByCampaign(campaignId, filterFor(role));
  }

  async listEventsBySession(
    sessionId: string,
    role?: CampaignRole,
  ): Promise<Event[]> {
    return this.repository.findBySession(sessionId, filterFor(role));
  }

  async attachParticipant(
    eventId: string,
    entityId: string,
    role?: string | null,
  ): Promise<Event> {
    // A participant's role is a short label ("witness", "victim"); nothing
    // else bounded it, so a writer could park the request body in the row.
    if (role && role.length > MAX_PARTICIPANT_ROLE_LENGTH) {
      throw new ValidationError(
        `A participant role cannot exceed ${MAX_PARTICIPANT_ROLE_LENGTH} characters.`,
      );
    }

    const event = await this.getEventOrThrow(eventId);

    const entity = await this.entityRepository.findById(
      EntityId.fromString(entityId),
    );

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    if (entity.CampaignId !== event.CampaignId) {
      throw new ValidationError("Entity does not belong to this campaign.");
    }

    const attached = await this.repository.attachParticipant(
      event.Id,
      entityId,
      role,
      MAX_EVENT_PARTICIPANTS,
    );

    if (!attached) {
      throw new ValidationError(
        `An event can have at most ${MAX_EVENT_PARTICIPANTS} participants.`,
      );
    }

    return event;
  }

  async detachParticipant(eventId: string, entityId: string): Promise<Event> {
    const event = await this.getEventOrThrow(eventId);

    await this.repository.detachParticipant(event.Id, entityId);

    return event;
  }

  /** `listParticipants` for many events in one read, keyed by event id. */
  async listParticipantsForEvents(
    eventIds: string[],
  ): Promise<Map<string, Entity[]>> {
    return this.repository.findParticipantsForEvents(
      eventIds.map((id) => EventId.fromString(id)),
    );
  }

  async listParticipants(eventId: string): Promise<Entity[]> {
    return this.repository.findParticipants(EventId.fromString(eventId));
  }

  private async getEventOrThrow(id: string): Promise<Event> {
    const event = await this.repository.findById(EventId.fromString(id));

    if (!event) {
      throw new NotFoundError("Event not found.");
    }

    return event;
  }

  private async validateSession(
    campaignId: string,
    sessionId: string,
  ): Promise<void> {
    const session = await this.sessionRepository.findById(
      SessionId.fromString(sessionId),
    );

    if (!session) {
      throw new NotFoundError("Session not found.");
    }

    if (session.CampaignId !== campaignId) {
      throw new ValidationError("Session does not belong to this campaign.");
    }
  }
}
