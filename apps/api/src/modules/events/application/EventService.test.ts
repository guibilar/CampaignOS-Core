import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Entity,
  EntityCategory,
  EntityRepository,
  EntityVisibility,
  Event,
  EventRepository,
  EventVisibility,
  MAX_EVENT_PARTICIPANTS,
  MAX_TIMELINE_EVENTS,
  NotFoundError,
  Session,
  SessionRepository,
  ValidationError,
} from "@campaignos/domain";
import { EventService } from "./EventService";

function makeEventRepository(): EventRepository {
  const repo: EventRepository = {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    findBySession: vi.fn(),
    findMaxSortOrder: vi.fn().mockResolvedValue(0),
    findOrdering: vi.fn().mockResolvedValue([]),
    applyOrder: vi.fn(),
    // Same observable contract as the Prisma implementation, minus the lock.
    appendToTimeline: vi.fn(async (campaignId, build) => {
      const event = build((await repo.findMaxSortOrder(campaignId)) + 1);
      await repo.create(event);
      return event;
    }),
    reorder: vi.fn(async (campaignId, compute) => {
      const changed = compute(await repo.findOrdering(campaignId));
      if (changed.length > 0) {
        await repo.applyOrder(changed);
      }
    }),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    attachParticipant: vi.fn().mockResolvedValue(true),
    detachParticipant: vi.fn(),
    findParticipants: vi.fn(),
  };
  return repo;
}

function makeEntityRepository(): EntityRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    existsByName: vi.fn(),
    findByName: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
}

function makeSessionRepository(): SessionRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    findMaxSessionNumber: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
}

// No sortOrder: CreateEventDto deliberately omits it, and the service derives
// it from findMaxSortOrder.
const createDto = {
  campaignId: "campaign-1",
  title: "Goblin ambush",
  occurredAt: "Day 1",
};

function makeSession(overrides?: Partial<{ campaignId: string }>): Session {
  return Session.create({
    campaignId: overrides?.campaignId ?? "campaign-1",
    sessionNumber: 1,
    date: new Date("2024-01-01T00:00:00Z"),
  });
}

function makeEntity(overrides?: Partial<{ campaignId: string }>): Entity {
  return Entity.create({
    campaignId: overrides?.campaignId ?? "campaign-1",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "Goblin",
    visibility: EntityVisibility.PUBLIC,
  });
}

describe("EventService", () => {
  let repository: EventRepository;
  let entityRepository: EntityRepository;
  let sessionRepository: SessionRepository;
  let service: EventService;

  beforeEach(() => {
    repository = makeEventRepository();
    entityRepository = makeEntityRepository();
    sessionRepository = makeSessionRepository();
    service = new EventService(repository, entityRepository, sessionRepository);
  });

  describe("createEvent", () => {
    it("refuses a new event once the timeline holds MAX_TIMELINE_EVENTS", async () => {
      vi.mocked(repository.appendToTimeline).mockImplementationOnce(
        async (_campaignId, build) => build(2001, MAX_TIMELINE_EVENTS),
      );

      await expect(service.createEvent(createDto)).rejects.toThrow(
        ValidationError,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("still creates the last event that fits", async () => {
      vi.mocked(repository.appendToTimeline).mockImplementationOnce(
        async (_campaignId, build) => build(2000, MAX_TIMELINE_EVENTS - 1),
      );

      const event = await service.createEvent(createDto);

      expect(event.SortOrder).toBe(2000);
    });

    it("creates the event when no sessionId is given", async () => {
      const event = await service.createEvent(createDto);

      expect(event.Title).toBe("Goblin ambush");
      expect(repository.create).toHaveBeenCalledWith(event);
      expect(sessionRepository.findById).not.toHaveBeenCalled();
    });

    it("validates the session exists and belongs to the same campaign", async () => {
      const session = makeSession();
      vi.mocked(sessionRepository.findById).mockResolvedValue(session);

      const event = await service.createEvent({
        ...createDto,
        sessionId: session.Id.toString(),
      });

      expect(event.SessionId).toBe(session.Id.toString());
      expect(repository.create).toHaveBeenCalledWith(event);
    });

    it("treats a blank sessionId as no session rather than a dangling link", async () => {
      const event = await service.createEvent({ ...createDto, sessionId: "" });

      expect(event.SessionId).toBeNull();
      expect(sessionRepository.findById).not.toHaveBeenCalled();
    });

    it("rejects a sessionId that does not exist", async () => {
      vi.mocked(sessionRepository.findById).mockResolvedValue(null);

      await expect(
        service.createEvent({ ...createDto, sessionId: "missing" }),
      ).rejects.toThrow(NotFoundError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects a sessionId belonging to a different campaign", async () => {
      const session = makeSession({ campaignId: "other-campaign" });
      vi.mocked(sessionRepository.findById).mockResolvedValue(session);

      await expect(
        service.createEvent({
          ...createDto,
          sessionId: session.Id.toString(),
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe("createEvent sortOrder", () => {
    it("appends to the end of the timeline", async () => {
      vi.mocked(repository.findMaxSortOrder).mockResolvedValue(12);

      const event = await service.createEvent(createDto);

      expect(repository.findMaxSortOrder).toHaveBeenCalledWith("campaign-1");
      expect(event.SortOrder).toBe(13);
    });

    it("starts at 1 in a campaign with no events", async () => {
      vi.mocked(repository.findMaxSortOrder).mockResolvedValue(0);

      expect((await service.createEvent(createDto)).SortOrder).toBe(1);
    });
  });

  describe("moveEvent", () => {
    // The ordering the repository reports; the moved event is 'b'.
    function seedOrdering(events: Event[]) {
      vi.mocked(repository.findOrdering).mockResolvedValue(
        events.map((event) => ({
          id: event.Id.toString(),
          sortOrder: event.SortOrder,
        })),
      );
    }

    async function seedThree() {
      vi.mocked(repository.findMaxSortOrder).mockResolvedValue(0);
      const first = await service.createEvent(createDto);
      vi.mocked(repository.findMaxSortOrder).mockResolvedValue(1);
      const second = await service.createEvent(createDto);
      vi.mocked(repository.findMaxSortOrder).mockResolvedValue(2);
      const third = await service.createEvent(createDto);

      seedOrdering([first, second, third]);

      return { first, second, third };
    }

    it("throws NotFoundError when the event does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.moveEvent({ eventId: "missing" })).rejects.toThrow(
        NotFoundError,
      );
      expect(repository.applyOrder).not.toHaveBeenCalled();
    });

    it("moves an event to the front and writes only what changed", async () => {
      const { first, second, third } = await seedThree();
      vi.mocked(repository.findById).mockResolvedValue(third);

      await service.moveEvent({ eventId: third.Id.toString() });

      // third takes slot 1; first and second each shift down one. Nothing is
      // written for rows that kept their number.
      expect(repository.applyOrder).toHaveBeenCalledWith([
        { id: third.Id.toString(), sortOrder: 1 },
        { id: first.Id.toString(), sortOrder: 2 },
        { id: second.Id.toString(), sortOrder: 3 },
      ]);
    });

    it("writes nothing when the move is a no-op", async () => {
      const { first, second } = await seedThree();
      vi.mocked(repository.findById).mockResolvedValue(second);

      await service.moveEvent({
        eventId: second.Id.toString(),
        afterEventId: first.Id.toString(),
      });

      expect(repository.applyOrder).not.toHaveBeenCalled();
    });

    it("rejects an anchor from another campaign", async () => {
      const { first, second } = await seedThree();
      const foreign = Event.rehydrate({
        id: first.Id,
        campaignId: "other-campaign",
        sessionId: null,
        title: "Elsewhere",
        description: null,
        occurredAt: "Day 1",
        visibility: EventVisibility.PUBLIC,
        sortOrder: 1,
        image: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      vi.mocked(repository.findById)
        .mockResolvedValueOnce(second)
        .mockResolvedValueOnce(foreign);

      await expect(
        service.moveEvent({
          eventId: second.Id.toString(),
          afterEventId: foreign.Id.toString(),
        }),
      ).rejects.toThrow("Anchor event does not belong to this campaign.");
      expect(repository.applyOrder).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the anchor does not exist", async () => {
      const { second } = await seedThree();
      vi.mocked(repository.findById)
        .mockResolvedValueOnce(second)
        .mockResolvedValueOnce(null);

      await expect(
        service.moveEvent({
          eventId: second.Id.toString(),
          afterEventId: "missing",
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("refuses to reorder a campaign with too many events", async () => {
      const { second } = await seedThree();
      vi.mocked(repository.findById).mockResolvedValue(second);
      vi.mocked(repository.findOrdering).mockResolvedValue(
        Array.from({ length: 2001 }, (_unused, index) => ({
          id: `event-${index}`,
          sortOrder: index + 1,
        })),
      );

      await expect(
        service.moveEvent({ eventId: second.Id.toString() }),
      ).rejects.toThrow("This campaign has too many events to reorder.");
      expect(repository.applyOrder).not.toHaveBeenCalled();
    });
  });

  describe("updateEvent", () => {
    it("throws NotFoundError when the event does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.updateEvent({ id: "missing" })).rejects.toThrow(
        NotFoundError,
      );
    });

    it("updates title, description, occurredAt", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);
      const newOccurredAt = "Day 2";

      const updated = await service.updateEvent({
        id: event.Id.toString(),
        title: "Renamed",
        description: "New description",
        occurredAt: newOccurredAt,
      });

      expect(updated.Title).toBe("Renamed");
      expect(updated.Description).toBe("New description");
      expect(updated.OccurredAt).toBe(newOccurredAt);
      expect(repository.update).toHaveBeenCalledWith(event);
    });

    it("clears the session when given a blank sessionId", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);

      const updated = await service.updateEvent({
        id: event.Id.toString(),
        sessionId: "",
      });

      expect(updated.SessionId).toBeNull();
      expect(sessionRepository.findById).not.toHaveBeenCalled();
    });

    it("updates visibility", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);

      const updated = await service.updateEvent({
        id: event.Id.toString(),
        visibility: EventVisibility.STORYTELLER,
      });

      expect(updated.Visibility).toBe(EventVisibility.STORYTELLER);
      expect(repository.update).toHaveBeenCalledWith(event);
    });

    it("leaves visibility alone when the dto omits it", async () => {
      const event = await service.createEvent({
        ...createDto,
        visibility: EventVisibility.STORYTELLER,
      });
      vi.mocked(repository.findById).mockResolvedValue(event);

      const updated = await service.updateEvent({
        id: event.Id.toString(),
        title: "Renamed",
      });

      expect(updated.Visibility).toBe(EventVisibility.STORYTELLER);
    });

    it("clears sessionId when explicitly set to null", async () => {
      const session = makeSession();
      vi.mocked(sessionRepository.findById).mockResolvedValue(session);
      const event = await service.createEvent({
        ...createDto,
        sessionId: session.Id.toString(),
      });
      vi.mocked(repository.findById).mockResolvedValue(event);

      const updated = await service.updateEvent({
        id: event.Id.toString(),
        sessionId: null,
      });

      expect(updated.SessionId).toBeNull();
    });

    it("rejects updating to a sessionId from a different campaign", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);
      const otherSession = makeSession({ campaignId: "other-campaign" });
      vi.mocked(sessionRepository.findById).mockResolvedValue(otherSession);

      await expect(
        service.updateEvent({
          id: event.Id.toString(),
          sessionId: otherSession.Id.toString(),
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe("event image files", () => {
    let imageFiles: { delete: ReturnType<typeof vi.fn> };
    let withFiles: EventService;

    beforeEach(() => {
      imageFiles = { delete: vi.fn().mockResolvedValue(undefined) };
      withFiles = new EventService(
        repository,
        entityRepository,
        sessionRepository,
        imageFiles,
      );
    });

    async function eventWithImage(): Promise<Event> {
      const event = await withFiles.createEvent(createDto);
      event.changeImage(`/uploads/${event.Id.toString()}/old.png`);
      vi.mocked(repository.findById).mockResolvedValue(event);
      return event;
    }

    it("deletes the illustration a new one replaced", async () => {
      const event = await eventWithImage();
      const id = event.Id.toString();

      await withFiles.setEventImage(id, `/uploads/${id}/new.png`);

      expect(imageFiles.delete).toHaveBeenCalledWith(`/uploads/${id}/old.png`);
    });

    it("deletes a removed illustration", async () => {
      const event = await eventWithImage();
      const id = event.Id.toString();

      await withFiles.removeEventImage(id);

      expect(imageFiles.delete).toHaveBeenCalledWith(`/uploads/${id}/old.png`);
    });

    it("deletes the illustration with the event", async () => {
      const event = await eventWithImage();
      const id = event.Id.toString();

      await withFiles.deleteEvent(id);

      expect(repository.delete).toHaveBeenCalled();
      expect(imageFiles.delete).toHaveBeenCalledWith(`/uploads/${id}/old.png`);
    });

    it("never deletes a file outside the event's own directory", async () => {
      const event = await withFiles.createEvent(createDto);
      event.changeImage("/uploads/some-other-entity/portrait.png");
      vi.mocked(repository.findById).mockResolvedValue(event);

      await withFiles.removeEventImage(event.Id.toString());

      expect(imageFiles.delete).not.toHaveBeenCalled();
    });

    it("keeps the update when the old file cannot be removed", async () => {
      const event = await eventWithImage();
      imageFiles.delete.mockRejectedValue(new Error("EACCES"));

      await expect(
        withFiles.removeEventImage(event.Id.toString()),
      ).resolves.toBe(event);
      expect(event.Image).toBeNull();
    });

    // Two uploads racing, or a remove racing an upload, used to both read the
    // same previous image; the last write won and the loser's file stayed on
    // disk, served to every member under the event's path.
    describe("with a conditional image write", () => {
      let swapImage: ReturnType<typeof vi.fn>;
      let guarded: EventService;

      beforeEach(() => {
        swapImage = vi.fn().mockResolvedValue(true);
        guarded = new EventService(
          repository,
          entityRepository,
          sessionRepository,
          imageFiles,
          { swapImage },
        );
      });

      it("writes only over the image it read", async () => {
        const event = await eventWithImage();
        const id = event.Id.toString();

        await guarded.setEventImage(id, `/uploads/${id}/new.png`);

        expect(swapImage).toHaveBeenCalledWith(
          id,
          `/uploads/${id}/old.png`,
          `/uploads/${id}/new.png`,
          expect.any(Date),
        );
        expect(repository.update).not.toHaveBeenCalled();
        expect(imageFiles.delete).toHaveBeenCalledWith(
          `/uploads/${id}/old.png`,
        );
      });

      it("refuses, and deletes nothing, when another write got there first", async () => {
        const event = await eventWithImage();
        const id = event.Id.toString();
        swapImage.mockResolvedValue(false);

        await expect(
          guarded.setEventImage(id, `/uploads/${id}/new.png`),
        ).rejects.toThrow(ValidationError);
        // The winner's file is now the event's image; deleting `old.png` is
        // the winner's job, and this upload's own file is removed by
        // saveAndCommit when the commit throws.
        expect(imageFiles.delete).not.toHaveBeenCalled();
      });

      it("refuses a remove that would erase a newer upload", async () => {
        const event = await eventWithImage();
        swapImage.mockResolvedValue(false);

        await expect(
          guarded.removeEventImage(event.Id.toString()),
        ).rejects.toThrow(ValidationError);
        expect(imageFiles.delete).not.toHaveBeenCalled();
      });

      it("reports a deleted event as not found", async () => {
        const event = await eventWithImage();
        swapImage.mockResolvedValue(false);
        vi.mocked(repository.findById)
          .mockResolvedValueOnce(event)
          .mockResolvedValueOnce(null);

        await expect(
          guarded.removeEventImage(event.Id.toString()),
        ).rejects.toThrow(NotFoundError);
      });
    });
  });

  describe("deleteEvent", () => {
    it("throws NotFoundError when the event does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.deleteEvent("missing")).rejects.toThrow(
        NotFoundError,
      );
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it("deletes the event", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);

      await service.deleteEvent(event.Id.toString());

      expect(repository.delete).toHaveBeenCalledWith(event.Id);
    });
  });

  describe("getEvent", () => {
    it("throws NotFoundError when the event does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.getEvent("missing")).rejects.toThrow(NotFoundError);
    });

    it("returns the event when found", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);

      await expect(service.getEvent(event.Id.toString())).resolves.toBe(event);
    });
  });

  describe("listEvents", () => {
    it("delegates to the repository", async () => {
      const events: Event[] = [await service.createEvent(createDto)];
      vi.mocked(repository.findByCampaign).mockResolvedValue(events);

      await expect(service.listEvents("campaign-1")).resolves.toBe(events);
      expect(repository.findByCampaign).toHaveBeenCalledWith(
        "campaign-1",
        undefined,
      );
    });

    it("pushes a Player's visibility cut into the read", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue([]);

      await service.listEvents("campaign-1", "PLAYER");

      expect(repository.findByCampaign).toHaveBeenCalledWith("campaign-1", {
        visibilities: [EventVisibility.PUBLIC],
      });
    });

    it("reads every level for a Storyteller", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue([]);

      await service.listEvents("campaign-1", "STORYTELLER");

      expect(repository.findByCampaign).toHaveBeenCalledWith("campaign-1", {
        visibilities: null,
      });
    });
  });

  describe("listEventsBySession", () => {
    it("delegates to the repository", async () => {
      const events: Event[] = [await service.createEvent(createDto)];
      vi.mocked(repository.findBySession).mockResolvedValue(events);

      await expect(service.listEventsBySession("session-1")).resolves.toBe(
        events,
      );
      expect(repository.findBySession).toHaveBeenCalledWith(
        "session-1",
        undefined,
      );
    });
  });

  describe("attachParticipant", () => {
    it("throws NotFoundError when the event does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.attachParticipant("missing", "entity-1"),
      ).rejects.toThrow(NotFoundError);
      expect(repository.attachParticipant).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the entity does not exist", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);
      vi.mocked(entityRepository.findById).mockResolvedValue(null);

      await expect(
        service.attachParticipant(event.Id.toString(), "missing-entity"),
      ).rejects.toThrow(NotFoundError);
      expect(repository.attachParticipant).not.toHaveBeenCalled();
    });

    it("throws ValidationError when the entity belongs to a different campaign", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);
      const entity = makeEntity({ campaignId: "other-campaign" });
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);

      await expect(
        service.attachParticipant(event.Id.toString(), entity.Id.toString()),
      ).rejects.toThrow(ValidationError);
      expect(repository.attachParticipant).not.toHaveBeenCalled();
    });

    it("refuses an over-long participant role before any lookup", async () => {
      await expect(
        service.attachParticipant("event-1", "entity-1", "x".repeat(101)),
      ).rejects.toThrow(ValidationError);
      expect(repository.findById).not.toHaveBeenCalled();
    });

    it("attaches the participant and returns the event", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);
      const entity = makeEntity();
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);

      const result = await service.attachParticipant(
        event.Id.toString(),
        entity.Id.toString(),
        "witness",
      );

      expect(repository.attachParticipant).toHaveBeenCalledWith(
        event.Id,
        entity.Id.toString(),
        "witness",
        MAX_EVENT_PARTICIPANTS,
      );
      expect(result).toBe(event);
    });

    it("refuses a participant the repository reports would exceed the cap", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);
      vi.mocked(entityRepository.findById).mockResolvedValue(makeEntity());
      vi.mocked(repository.attachParticipant).mockResolvedValueOnce(false);

      await expect(
        service.attachParticipant(event.Id.toString(), "entity-1"),
      ).rejects.toThrow(
        `An event can have at most ${MAX_EVENT_PARTICIPANTS} participants.`,
      );
    });
  });

  describe("detachParticipant", () => {
    it("throws NotFoundError when the event does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.detachParticipant("missing", "entity-1"),
      ).rejects.toThrow(NotFoundError);
      expect(repository.detachParticipant).not.toHaveBeenCalled();
    });

    it("detaches the participant and returns the event", async () => {
      const event = await service.createEvent(createDto);
      vi.mocked(repository.findById).mockResolvedValue(event);

      const result = await service.detachParticipant(
        event.Id.toString(),
        "entity-1",
      );

      expect(repository.detachParticipant).toHaveBeenCalledWith(
        event.Id,
        "entity-1",
      );
      expect(result).toBe(event);
    });
  });

  describe("listParticipants", () => {
    it("delegates to the repository", async () => {
      const event = await service.createEvent(createDto);
      const entities = [makeEntity()];
      vi.mocked(repository.findParticipants).mockResolvedValue(entities);

      await expect(service.listParticipants(event.Id.toString())).resolves.toBe(
        entities,
      );
      expect(repository.findParticipants).toHaveBeenCalledWith(event.Id);
    });
  });
});
