/**
 * Nested fields on live payloads. A subscription payload is a root object the
 * client may select *through* — a pushed entity's backlinks and map pins, a
 * roll's entity, a revealed event's participants — and each of those nested
 * resolvers has to apply the reader's visibility just as a query would. The
 * root being deliberately shown (a force-open bypass) must not widen what
 * hangs off it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ApiServer } from "./harness/servers";
import { E2E_PORT_A } from "./harness/env";
import { createWorld, disconnectAll, type World } from "./harness/world";
import { settle } from "./harness/client";

const api = new ApiServer(E2E_PORT_A, "memory");
let world: World;

type Row = Record<string, unknown>;

async function entity(input: Row): Promise<string> {
  const { createEntity } = await world.storyteller.gql<{
    createEntity: { id: string };
  }>(
    `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
    { input: { campaignId: world.campaignId, ...input } },
  );
  return createEntity.id;
}

beforeAll(async () => {
  await api.start();
  world = await createWorld(api);
});

afterAll(async () => {
  if (world) await disconnectAll(world);
  await api.stop();
});

describe("nested fields on pushed and streamed payloads", () => {
  it("a force-opened hidden entity carries no hidden backlinks, pins, or relationships' secrets", async () => {
    const lair = await entity({
      type: "Lair",
      category: "LOCATION",
      name: "Hidden Lair",
      visibility: "STORYTELLER",
    });

    // A PRIVATE Storyteller note that links to it.
    const { createNote } = await world.storyteller.gql<{
      createNote: { id: string };
    }>(
      `mutation($input: CreateNoteInput!) { createNote(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          title: "What the lair really is",
          content: `The [[Hidden Lair|entity:${lair}]] is the cult's base.`,
          visibility: "PRIVATE",
        },
      },
    );
    // A Storyteller-only map with a pin on the lair.
    const { createMap } = await world.storyteller.gql<{
      createMap: { id: string };
    }>(
      `mutation($c: ID!) { createMap(campaignId: $c, name: "GM map", visibility: STORYTELLER) { id } }`,
      { c: world.campaignId },
    );
    await world.storyteller.gql(
      `mutation($input: CreateMarkerInput!) { createMarker(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          mapId: createMap.id,
          entityId: lair,
          name: "Lair pin",
          lat: 0,
          lng: 0,
        },
      },
    );

    // Sanity: the Storyteller does see both through the entity.
    const st = await world.storyteller.gql<{
      entity: { backlinks: { id: string }[]; markers: { id: string }[] };
    }>(
      `query($id: ID!) { entity(id: $id) { backlinks { id } markers { id } } }`,
      { id: lair },
    );
    expect(st.entity.backlinks.map((n) => n.id)).toContain(createNote.id);
    expect(st.entity.markers.length).toBe(1);

    const stream = world.p1.subscribe(
      "entity",
      `subscription($c: ID!) { entityWindowForceOpened(campaignId: $c) {
        id name backlinks { id title content } markers { id name mapId } territories { id }
        tags { name }
      } }`,
      { c: world.campaignId },
    );
    await settle();
    await world.storyteller.gql(
      `mutation($input: ForceOpenEntityWindowInput!) { forceOpenEntityWindow(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          entityId: lair,
          target: { allPlayers: false, userIds: [world.p1.id] },
        },
      },
    );
    const got = await stream.take();
    expect(stream.errors).toEqual([]);
    const pushed = got.data.entityWindowForceOpened as Row;
    expect(pushed.name).toBe("Hidden Lair");
    expect(pushed.backlinks, "a PRIVATE note leaked through backlinks").toEqual(
      [],
    );
    expect(pushed.markers, "a pin on a hidden map leaked").toEqual([]);
    stream.unsubscribe();
  });

  it("a roll on a hidden entity does not name the entity to players", async () => {
    const cultist = await entity({
      type: "NPC",
      category: "CHARACTER",
      name: "Cult Leader",
      visibility: "STORYTELLER",
    });
    const stream = world.p1.subscribe(
      "dice",
      `subscription($c: ID!) { campaignDiceRolled(campaignId: $c) { id entityId entity { id name } } }`,
      { c: world.campaignId },
    );
    await settle();
    await world.storyteller.gql(
      `mutation($input: RollDiceInput!) { rollDice(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          entityId: cultist,
          groups: [{ sides: 100, count: 1 }],
        },
      },
    );
    const delivered = await stream
      .take(() => true, 1_500)
      .then((d) => d.data.campaignDiceRolled as Row)
      .catch(() => null);
    expect(stream.errors).toEqual([]);
    if (delivered) {
      expect(delivered.entity, "hidden roller entity leaked").toBeNull();
      expect(JSON.stringify(delivered)).not.toContain("Cult Leader");
    }
    // The history agrees with the live feed.
    const page = await world.p1.gql<{ campaignDiceRolls: { rolls: Row[] } }>(
      `query($c: ID!) { campaignDiceRolls(campaignId: $c) { rolls { id entityId entity { name } } } }`,
      { c: world.campaignId },
    );
    expect(JSON.stringify(page)).not.toContain("Cult Leader");
    stream.unsubscribe();
  });

  it("a revealed event does not reveal its hidden participants", async () => {
    const spy = await entity({
      type: "NPC",
      category: "CHARACTER",
      name: "The Spy",
      visibility: "STORYTELLER",
    });
    const { createEvent } = await world.storyteller.gql<{
      createEvent: { id: string };
    }>(
      `mutation($input: CreateEventInput!) { createEvent(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          title: "The meeting",
          occurredAt: "Day 4",
          visibility: "STORYTELLER",
        },
      },
    );
    await world.storyteller.gql(
      `mutation($e: ID!, $n: ID!) { attachParticipant(eventId: $e, entityId: $n) { id } }`,
      { e: createEvent.id, n: spy },
    );
    const stream = world.p2.subscribe(
      "event",
      `subscription($c: ID!) { eventWindowForceOpened(campaignId: $c) { id participants { id name } } }`,
      { c: world.campaignId },
    );
    await settle();
    await world.storyteller.gql(
      `mutation($input: ForceOpenEventWindowInput!) { forceOpenEventWindow(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          eventId: createEvent.id,
          target: { allPlayers: false, userIds: [world.p2.id] },
        },
      },
    );
    const got = await stream.take();
    expect(stream.errors).toEqual([]);
    expect((got.data.eventWindowForceOpened as Row).participants).toEqual([]);
    stream.unsubscribe();
  });

  it("chat payloads name no one a reader could not already see", async () => {
    const stream = world.p2.subscribe(
      "chat",
      `subscription($c: ID!) { campaignChatMessage(campaignId: $c) { id author { userId role } recipients { userId } } }`,
      { c: world.campaignId },
    );
    await settle();
    const { sendChatMessage } = await world.p1.gql<{
      sendChatMessage: { id: string };
    }>(
      `mutation($input: SendChatMessageInput!) { sendChatMessage(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          body: "psst",
          visibility: "WHISPER",
          recipientUserIds: [world.p2.id],
        },
      },
    );
    const got = await stream.take();
    expect(stream.errors).toEqual([]);
    const row = got.data.campaignChatMessage as Row;
    expect(row.id).toBe(sendChatMessage.id);
    expect((row.recipients as Row[]).map((r) => r.userId)).toEqual([
      world.p2.id,
    ]);
    stream.unsubscribe();
  });
});
