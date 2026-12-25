import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  Entity,
  EntityCategory,
  EntityVisibility,
  Event,
  EventId,
  EventVisibility,
  Session,
} from "@campaignos/domain";
import { prisma, PrismaEntityRepository } from "@campaignos/database";
import { PrismaSessionRepository } from "../../sessions/infrastructure/PrismaSessionRepository";
import { PrismaEventRepository } from "./PrismaEventRepository";
import { EventService } from "../application/EventService";

const repository = new PrismaEventRepository();
const entityRepository = new PrismaEntityRepository();
const sessionRepository = new PrismaSessionRepository();
const createdCampaignIds: string[] = [];

function uniqueName(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: uniqueName("test-campaign") },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createEntity(campaignId: string): Promise<Entity> {
  const entity = Entity.create({
    campaignId,
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: uniqueName("test-entity"),
    visibility: EntityVisibility.PUBLIC,
  });
  await entityRepository.create(entity);
  return entity;
}

async function createSession(campaignId: string): Promise<Session> {
  const session = Session.create({
    campaignId,
    sessionNumber: 1,
    date: new Date("2024-01-01T00:00:00Z"),
  });
  await sessionRepository.create(session);
  return session;
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaEventRepository", () => {
  it("creates an event and finds it by id", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });

    await repository.create(event);
    const found = await repository.findById(event.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(event.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.SessionId).toBeNull();
    expect(found?.Visibility).toBe(EventVisibility.PUBLIC);
  });

  it("round-trips a STORYTELLER visibility through the column", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
      visibility: EventVisibility.STORYTELLER,
    });

    await repository.create(event);

    expect((await repository.findById(event.Id))?.Visibility).toBe(
      EventVisibility.STORYTELLER,
    );

    event.changeVisibility(EventVisibility.PUBLIC);
    await repository.update(event);

    expect((await repository.findById(event.Id))?.Visibility).toBe(
      EventVisibility.PUBLIC,
    );
  });

  it("returns null when the event does not exist", async () => {
    const found = await repository.findById(EventId.create());

    expect(found).toBeNull();
  });

  // The regression test for the whole feature: sortOrder and occurredAt
  // disagree here on purpose, and the old lexicographic sort would have
  // returned exactly the opposite list.
  it("lists a campaign's events by sortOrder, not occurredAt", async () => {
    const campaignId = await createCampaign();
    const first = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 2",
      sortOrder: 1,
    });
    const second = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 2,
    });
    await repository.create(second);
    await repository.create(first);

    const events = await repository.findByCampaign(campaignId);

    expect(events.map((e) => e.Id.toString())).toEqual([
      first.Id.toString(),
      second.Id.toString(),
    ]);
    expect(events.map((e) => e.OccurredAt)).toEqual(["Day 2", "Day 1"]);
  });

  it("breaks a sortOrder tie deterministically rather than arbitrarily", async () => {
    // Ties are reachable: sortOrder carries no unique constraint, so two
    // concurrent creates can both land on max + 1. createdAt orders them.
    const campaignId = await createCampaign();
    const older = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "whenever",
      sortOrder: 5,
    });
    const newer = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "whenever",
      sortOrder: 5,
    });
    await repository.create(older);
    await repository.create(newer);

    const first = await repository.findByCampaign(campaignId);
    const second = await repository.findByCampaign(campaignId);

    expect(first.map((e) => e.Id.toString())).toEqual(
      second.map((e) => e.Id.toString()),
    );
  });

  it("reports the campaign's highest sortOrder, scoped to that campaign", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();

    expect(await repository.findMaxSortOrder(campaignId)).toBe(0);

    await repository.create(
      Event.create({
        campaignId,
        title: uniqueName("event"),
        occurredAt: "Day 1",
        sortOrder: 4,
      }),
    );
    await repository.create(
      Event.create({
        campaignId: otherCampaignId,
        title: uniqueName("event"),
        occurredAt: "Day 1",
        sortOrder: 99,
      }),
    );

    expect(await repository.findMaxSortOrder(campaignId)).toBe(4);
  });

  it("applies a new ordering atomically", async () => {
    const campaignId = await createCampaign();
    const first = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    const second = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 2",
      sortOrder: 2,
    });
    await repository.create(first);
    await repository.create(second);

    await repository.applyOrder([
      { id: second.Id.toString(), sortOrder: 1 },
      { id: first.Id.toString(), sortOrder: 2 },
    ]);

    const ordering = await repository.findOrdering(campaignId);

    // createdAt rides along as the projection's tie-break key (see
    // EventOrdering's sortedEntries).
    expect(ordering).toEqual([
      { id: second.Id.toString(), sortOrder: 1, createdAt: expect.any(Date) },
      { id: first.Id.toString(), sortOrder: 2, createdAt: expect.any(Date) },
    ]);
  });

  it("lists events for a session", async () => {
    const campaignId = await createCampaign();
    const session = await createSession(campaignId);
    const linked = Event.create({
      campaignId,
      sessionId: session.Id.toString(),
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    const unlinked = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(linked);
    await repository.create(unlinked);

    const events = await repository.findBySession(session.Id.toString());

    expect(events.map((e) => e.Id.toString())).toEqual([linked.Id.toString()]);
  });

  it("updates an event", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);

    event.changeTitle("Updated title");
    await repository.update(event);

    const found = await repository.findById(event.Id);
    expect(found?.Title).toBe("Updated title");
  });

  it("does not write back a stale sortOrder over a concurrent reorder", async () => {
    const campaignId = await createCampaign();
    const first = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    const second = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 2",
      sortOrder: 2,
    });
    await repository.create(first);
    await repository.create(second);
    // An editor read `first` (sortOrder 1) before someone moved it.
    const staleRead = await repository.findById(first.Id);

    await repository.applyOrder([
      { id: second.Id.toString(), sortOrder: 1 },
      { id: first.Id.toString(), sortOrder: 2 },
    ]);
    staleRead!.changeTitle("Edited after the move");
    await repository.update(staleRead!);

    const ordering = await repository.findOrdering(campaignId);
    expect(ordering.map((entry) => [entry.id, entry.sortOrder])).toEqual([
      [second.Id.toString(), 1],
      [first.Id.toString(), 2],
    ]);
    expect((await repository.findById(first.Id))?.Title).toBe(
      "Edited after the move",
    );
  });

  it("applies a visibility filter inside the query", async () => {
    const campaignId = await createCampaign();
    const hidden = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
      visibility: EventVisibility.STORYTELLER,
    });
    const shown = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 2",
      sortOrder: 2,
    });
    await repository.create(hidden);
    await repository.create(shown);

    const filtered = await repository.findByCampaign(campaignId, {
      visibilities: [EventVisibility.PUBLIC],
    });
    const unfiltered = await repository.findByCampaign(campaignId, {
      visibilities: null,
    });

    expect(filtered.map((event) => event.Id.toString())).toEqual([
      shown.Id.toString(),
    ]);
    expect(unfiltered).toHaveLength(2);
  });

  it("lets exactly one of two racing image writes land", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);
    const id = event.Id.toString();

    const results = await Promise.all([
      repository.swapImage(id, null, `/uploads/${id}/a.png`, new Date()),
      repository.swapImage(id, null, `/uploads/${id}/b.png`, new Date()),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    const found = await repository.findById(event.Id);
    const winner = results[0] ? "a" : "b";
    expect(found?.Image).toBe(`/uploads/${id}/${winner}.png`);
    await expect(
      repository.swapImage(
        id,
        `/uploads/${id}/${winner}.png`,
        null,
        new Date(),
      ),
    ).resolves.toBe(true);
  });

  it("deletes an event", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);

    await repository.delete(event.Id);

    const found = await repository.findById(event.Id);
    expect(found).toBeNull();
  });

  it("sets sessionId to null when the linked session is deleted", async () => {
    const campaignId = await createCampaign();
    const session = await createSession(campaignId);
    const event = Event.create({
      campaignId,
      sessionId: session.Id.toString(),
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);

    await sessionRepository.delete(session.Id);

    const found = await repository.findById(event.Id);
    expect(found?.SessionId).toBeNull();
  });

  it("attaches and detaches a participant idempotently", async () => {
    const campaignId = await createCampaign();
    const entity = await createEntity(campaignId);
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);

    await repository.attachParticipant(
      event.Id,
      entity.Id.toString(),
      "witness",
      100,
    );
    await repository.attachParticipant(
      event.Id,
      entity.Id.toString(),
      "witness",
      100,
    ); // idempotent

    const participants = await repository.findParticipants(event.Id);
    expect(participants.filter((e) => e.Id.equals(entity.Id))).toHaveLength(1);

    await repository.detachParticipant(event.Id, entity.Id.toString());
    await repository.detachParticipant(event.Id, entity.Id.toString()); // idempotent, no error

    const afterDetach = await repository.findParticipants(event.Id);
    expect(afterDetach.some((e) => e.Id.equals(entity.Id))).toBe(false);
  });

  it("updates the role when a participant is re-attached with a different role", async () => {
    const campaignId = await createCampaign();
    const entity = await createEntity(campaignId);
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);

    await repository.attachParticipant(
      event.Id,
      entity.Id.toString(),
      "witness",
      100,
    );
    await repository.attachParticipant(
      event.Id,
      entity.Id.toString(),
      "victim",
      100,
    );

    const record = await prisma.eventParticipant.findUnique({
      where: {
        eventId_entityId: {
          eventId: event.Id.toString(),
          entityId: entity.Id.toString(),
        },
      },
    });
    expect(record?.role).toBe("victim");
  });

  it("keeps the existing role when a participant is re-attached without one", async () => {
    const campaignId = await createCampaign();
    const entity = await createEntity(campaignId);
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);

    await repository.attachParticipant(
      event.Id,
      entity.Id.toString(),
      "witness",
      100,
    );
    await repository.attachParticipant(
      event.Id,
      entity.Id.toString(),
      undefined,
      100,
    );

    const record = await prisma.eventParticipant.findUnique({
      where: {
        eventId_entityId: {
          eventId: event.Id.toString(),
          entityId: entity.Id.toString(),
        },
      },
    });
    expect(record?.role).toBe("witness");
  });

  it("refuses a new participant past the cap, even when attaches race", async () => {
    const campaignId = await createCampaign();
    const entities = await Promise.all(
      Array.from({ length: 4 }, () => createEntity(campaignId)),
    );
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);

    const results = await Promise.all(
      entities.map((entity) =>
        repository.attachParticipant(
          event.Id,
          entity.Id.toString(),
          undefined,
          2,
        ),
      ),
    );

    expect(results.filter(Boolean)).toHaveLength(2);
    expect(
      await prisma.eventParticipant.count({
        where: { eventId: event.Id.toString() },
      }),
    ).toBe(2);

    // Someone already in it is not a new participant, so a full event still
    // takes a role change for them.
    const attachedId = (await repository.findParticipants(event.Id))[0].Id;
    await expect(
      repository.attachParticipant(
        event.Id,
        attachedId.toString(),
        "victim",
        2,
      ),
    ).resolves.toBe(true);
  });

  it("gives concurrent creates distinct, contiguous sortOrders", async () => {
    const campaignId = await createCampaign();
    const service = new EventService(
      repository,
      entityRepository,
      sessionRepository,
    );

    await Promise.all(
      Array.from({ length: 8 }, () =>
        service.createEvent({
          campaignId,
          title: uniqueName("event"),
          occurredAt: "Day 1",
        }),
      ),
    );

    const orders = (await repository.findOrdering(campaignId)).map(
      (entry) => entry.sortOrder,
    );
    expect(orders).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("keeps sortOrders distinct when a move races creates", async () => {
    const campaignId = await createCampaign();
    const service = new EventService(
      repository,
      entityRepository,
      sessionRepository,
    );
    const seed = await Promise.all(
      Array.from({ length: 3 }, () =>
        service.createEvent({
          campaignId,
          title: uniqueName("event"),
          occurredAt: "Day 1",
        }),
      ),
    );

    await Promise.all([
      service.moveEvent({ eventId: seed[2].Id.toString() }),
      ...Array.from({ length: 4 }, () =>
        service.createEvent({
          campaignId,
          title: uniqueName("event"),
          occurredAt: "Day 2",
        }),
      ),
      service.moveEvent({ eventId: seed[1].Id.toString() }),
    ]);

    const orders = (await repository.findOrdering(campaignId)).map(
      (entry) => entry.sortOrder,
    );
    expect(orders).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  // A row-per-update renumber ran up to 2000 round trips inside an
  // interactive transaction with Prisma's 5s default timeout, failing a move
  // on a long timeline as an opaque P2028. One statement keeps it well clear.
  it("moves the last of a long timeline to the front in one renumber", async () => {
    const campaignId = await createCampaign();
    const count = 2000;
    const ids = Array.from({ length: count }, () => randomUUID());
    await prisma.event.createMany({
      data: ids.map((id, index) => ({
        id,
        campaignId,
        title: `event-${index}`,
        occurredAt: "Day 1",
        sortOrder: index + 1,
      })),
    });
    const service = new EventService(
      repository,
      entityRepository,
      sessionRepository,
    );

    await service.moveEvent({ eventId: ids[count - 1] });

    const ordering = await repository.findOrdering(campaignId);
    expect(ordering[0].id).toBe(ids[count - 1]);
    expect(ordering[1].id).toBe(ids[0]);
    expect(ordering.map((entry) => entry.sortOrder)).toEqual(
      Array.from({ length: count }, (_, index) => index + 1),
    );
  }, 60_000);
});

describe("PrismaEventRepository stale writes", () => {
  it("does not republish an event hidden after a description edit read it", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);

    const edit = (await repository.findById(event.Id))!;
    const hiding = (await repository.findById(event.Id))!;
    hiding.changeVisibility(EventVisibility.STORYTELLER);
    await repository.update(hiding);

    edit.changeDescription("They found the cellar.");
    await repository.update(edit);

    const found = await repository.findById(event.Id);
    expect(found?.Visibility).toBe(EventVisibility.STORYTELLER);
    expect(found?.Description).toBe("They found the cellar.");
  });

  it("reports an update or delete of a deleted event as not found", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);
    const stale = (await repository.findById(event.Id))!;

    await repository.delete(event.Id);
    await expect(repository.delete(event.Id)).rejects.toThrow(
      "Event not found.",
    );
    stale.changeDescription("too late");
    await expect(repository.update(stale)).rejects.toThrow("Event not found.");
  });
});

describe("PrismaEventRepository.findParticipantsForEvents", () => {
  it("returns, per event, exactly what findParticipants returns", async () => {
    const campaignId = await createCampaign();
    const entities = await Promise.all(
      [0, 1, 2].map(() => createEntity(campaignId)),
    );
    const events = [0, 1, 2].map((index) =>
      Event.create({
        campaignId,
        title: uniqueName("event"),
        occurredAt: `Day ${index}`,
        sortOrder: index + 1,
      }),
    );
    for (const event of events) {
      await repository.create(event);
    }
    await repository.attachParticipant(
      events[0].Id,
      entities[0].Id.toString(),
      undefined,
      100,
    );
    await repository.attachParticipant(
      events[0].Id,
      entities[1].Id.toString(),
      undefined,
      100,
    );
    await repository.attachParticipant(
      events[1].Id,
      entities[2].Id.toString(),
      undefined,
      100,
    );
    // A soft-deleted participant is left out by both reads.
    await prisma.entity.update({
      where: { id: entities[2].Id.toString() },
      data: { deletedAt: new Date() },
    });

    const batched = await repository.findParticipantsForEvents(
      events.map((event) => event.Id),
    );

    for (const event of events) {
      expect(
        (batched.get(event.Id.toString()) ?? []).map((entity) =>
          entity.Id.toString(),
        ),
      ).toEqual(
        (await repository.findParticipants(event.Id)).map((entity) =>
          entity.Id.toString(),
        ),
      );
    }
    expect(batched.get(events[0].Id.toString())).toHaveLength(2);
    expect(batched.has(events[1].Id.toString())).toBe(false);
  });
});

describe("PrismaEventRepository.attachParticipant to something gone", () => {
  it("answers a deleted event or entity as not found", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);
    const entity = await createEntity(campaignId);
    const attach = (eventId: EventId) =>
      repository.attachParticipant(
        eventId,
        entity.Id.toString(),
        undefined,
        100,
      );

    await expect(attach(EventId.create())).rejects.toThrow("Event not found.");
    await prisma.entity.update({
      where: { id: entity.Id.toString() },
      data: { deletedAt: new Date() },
    });
    await expect(attach(event.Id)).rejects.toThrow("Entity not found.");
  });

  it("does not count deleted entities toward the cap", async () => {
    const campaignId = await createCampaign();
    const event = Event.create({
      campaignId,
      title: uniqueName("event"),
      occurredAt: "Day 1",
      sortOrder: 1,
    });
    await repository.create(event);
    const [first, second] = [
      await createEntity(campaignId),
      await createEntity(campaignId),
    ];
    const attach = (entity: Entity) =>
      repository.attachParticipant(
        event.Id,
        entity.Id.toString(),
        undefined,
        1,
      );

    await expect(attach(first)).resolves.toBe(true);
    await expect(attach(second)).resolves.toBe(false);
    await prisma.entity.update({
      where: { id: first.Id.toString() },
      data: { deletedAt: new Date() },
    });
    await expect(attach(second)).resolves.toBe(true);
  });
});
