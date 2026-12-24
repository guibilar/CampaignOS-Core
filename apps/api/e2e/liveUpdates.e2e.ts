/**
 * Scenario 1 — campaignDataChanged.
 *
 * Every member gets a ping for every change (a row going hidden must still
 * make it vanish from a Player's screen), but only a member who may READ the
 * row is told its id. The oracle for "may read" is not a table in this file:
 * it is the ordinary query, asked as that user. So a ping that names an id the
 * user's own query then refuses is a leak, and a withheld id for a row the
 * user can read is a needless miss.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ApiServer } from "./harness/servers";
import { E2E_PORT_A } from "./harness/env";
import { createWorld, disconnectAll, type World } from "./harness/world";
import {
  GraphQLRequestError,
  settle,
  type Stream,
  type TestUser,
} from "./harness/client";
import { latency, timingSummary } from "./harness/timing";

const api = new ApiServer(E2E_PORT_A, "memory");
let world: World;

type Ping = {
  campaignDataChanged: {
    resource: string;
    action: string;
    id: string | null;
    actorUserId: string | null;
  } | null;
};

const PINGS = `subscription($campaignId: ID!) {
  campaignDataChanged(campaignId: $campaignId) { resource action id actorUserId }
}`;

const streams = new Map<TestUser, Stream<Ping>>();

/** Fields to select per resource to probe readability. */
const READ: Record<string, (id: string) => [string, Record<string, unknown>]> =
  {
    ENTITY: (id) => [`query($id: ID!) { entity(id: $id) { id } }`, { id }],
    NOTE: (id) => [`query($id: ID!) { note(id: $id) { id } }`, { id }],
    EVENT: (id) => [`query($id: ID!) { event(id: $id) { id } }`, { id }],
    SESSION: (id) => [`query($id: ID!) { session(id: $id) { id } }`, { id }],
    RELATIONSHIP: (id) => [
      `query($id: ID!) { relationship(id: $id) { id } }`,
      { id },
    ],
    COUNTER: (id) => [`query($id: ID!) { counter(id: $id) { id } }`, { id }],
  };

async function canRead(
  user: TestUser,
  resource: string,
  id: string,
): Promise<boolean> {
  const probe = READ[resource];
  if (!probe) {
    return true;
  }
  const [query, variables] = probe(id);
  try {
    const data = await user.gql<Record<string, { id: string } | null>>(
      query,
      variables,
    );
    return Object.values(data)[0] !== null;
  } catch (error) {
    if (error instanceof GraphQLRequestError) {
      return false;
    }
    throw error;
  }
}

/**
 * Asserts every member got exactly one ping for this change, that the ones in
 * `named` were told the id and the rest were not — and cross-checks both
 * halves against what each user's own query can read.
 */
async function expectPings(
  label: string,
  startedAt: number,
  resource: string,
  action: string,
  id: string,
  named: TestUser[],
  options: {
    readOracle?: boolean;
    /** Members told an id they cannot read, by documented design. */
    oracleExempt?: TestUser[];
    /**
     * Resources the mutation also marks stale with an id-less UPDATED ping
     * (changeBroadcast's `alsoRefresh`), which every member receives after
     * the main one.
     */
    alsoRefresh?: string[];
  } = {},
): Promise<void> {
  for (const user of world.all) {
    const stream = streams.get(user)!;
    const ping = await stream.take(
      (p) =>
        p.campaignDataChanged?.resource === resource &&
        p.campaignDataChanged.action === action &&
        (p.campaignDataChanged.id === id || p.campaignDataChanged.id === null),
    );
    latency(`${label} → ${user.label}`, startedAt, ping.at);
    for (const also of options.alsoRefresh ?? []) {
      await stream.take(
        (p) =>
          p.campaignDataChanged?.resource === also &&
          p.campaignDataChanged.action === "UPDATED" &&
          p.campaignDataChanged.id === null,
      );
    }
    const expected = named.includes(user) ? id : null;
    expect(
      ping.data.campaignDataChanged!.id,
      `${label}: id seen by ${user.label}`,
    ).toBe(expected);

    if (
      options.readOracle !== false &&
      action !== "DELETED" &&
      !options.oracleExempt?.includes(user)
    ) {
      const readable = await canRead(user, resource, id);
      expect(
        readable,
        `${label}: ${user.label} ${readable ? "can" : "cannot"} read the row but ` +
          `${expected ? "was" : "was not"} told its id`,
      ).toBe(expected !== null);
    }
  }
}

/** Nobody received anything else (catches duplicates and stray pings). */
async function expectQuiet(): Promise<void> {
  for (const user of world.all) {
    await streams.get(user)!.none(() => true, 200);
  }
}

beforeAll(async () => {
  await api.start();
  world = await createWorld(api);
  for (const user of world.all) {
    streams.set(
      user,
      user.subscribe<Ping>("pings", PINGS, { campaignId: world.campaignId }),
    );
  }
  await settle();
});

afterAll(async () => {
  console.log(timingSummary("liveUpdates"));
  if (world) await disconnectAll(world);
  await api.stop();
});

describe("campaignDataChanged — entities", () => {
  let publicId: string;
  let hiddenId: string;

  it("a PUBLIC entity's id reaches everyone", async () => {
    const t = Date.now();
    const { createEntity } = await world.storyteller.gql<{
      createEntity: { id: string };
    }>(
      `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          type: "NPC",
          category: "CHARACTER",
          name: "Public NPC",
        },
      },
    );
    publicId = createEntity.id;
    await expectPings(
      "entity PUBLIC create",
      t,
      "ENTITY",
      "CREATED",
      publicId,
      world.all,
    );
    await expectQuiet();
  });

  it("a STORYTELLER entity's id is withheld from Players", async () => {
    const t = Date.now();
    const { createEntity } = await world.storyteller.gql<{
      createEntity: { id: string };
    }>(
      `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          type: "NPC",
          category: "CHARACTER",
          name: "Secret NPC",
          visibility: "STORYTELLER",
        },
      },
    );
    hiddenId = createEntity.id;
    await expectPings(
      "entity STORYTELLER create",
      t,
      "ENTITY",
      "CREATED",
      hiddenId,
      [world.owner, world.storyteller],
    );
    await expectQuiet();
  });

  it("public→hidden pings Players without the id", async () => {
    const t = Date.now();
    await world.storyteller.gql(
      `mutation($input: UpdateEntityInput!) { updateEntity(input: $input) { id } }`,
      { input: { id: publicId, visibility: "STORYTELLER" } },
    );
    await expectPings(
      "entity public→hidden",
      t,
      "ENTITY",
      "UPDATED",
      publicId,
      [world.owner, world.storyteller],
      { alsoRefresh: ["RELATIONSHIP"] },
    );
    await expectQuiet();
  });

  it("hidden→public tells Players the id", async () => {
    const t = Date.now();
    await world.storyteller.gql(
      `mutation($input: UpdateEntityInput!) { updateEntity(input: $input) { id } }`,
      { input: { id: hiddenId, visibility: "PUBLIC" } },
    );
    await expectPings(
      "entity hidden→public",
      t,
      "ENTITY",
      "UPDATED",
      hiddenId,
      world.all,
      { alsoRefresh: ["RELATIONSHIP"] },
    );
    await expectQuiet();
  });

  it("a Player's own PRIVATE character: ping reaches all, id only Storyteller tier", async () => {
    const t = Date.now();
    const { createEntity } = await world.storyteller.gql<{
      createEntity: { id: string };
    }>(
      `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          type: "PC",
          category: "CHARACTER",
          name: "P1's PC",
          visibility: "PRIVATE",
          isPlayerCharacter: true,
          ownerUserId: world.p1.id,
        },
      },
    );
    // audienceOf treats PRIVATE as Storyteller-tier for id disclosure
    // (documented in changeBroadcast.ts): the owning player can read the row
    // but is sent a bare "re-read entities" ping. Conservative, not a leak.
    await expectPings(
      "entity PRIVATE owned create",
      t,
      "ENTITY",
      "CREATED",
      createEntity.id,
      [world.owner, world.storyteller],
      { readOracle: false },
    );
    expect(await canRead(world.p1, "ENTITY", createEntity.id)).toBe(true);
    expect(await canRead(world.p2, "ENTITY", createEntity.id)).toBe(false);
    await expectQuiet();
  });

  it("deleting a hidden entity pings Players without the id", async () => {
    const t = Date.now();
    await world.storyteller.gql(
      `mutation($id: ID!) { deleteEntity(id: $id) }`,
      {
        id: publicId,
      },
    );
    await expectPings(
      "entity hidden delete",
      t,
      "ENTITY",
      "DELETED",
      publicId,
      [world.owner, world.storyteller],
      // Its relationships, event participations and note links go with it.
      { alsoRefresh: ["RELATIONSHIP", "EVENT", "NOTE"] },
    );
    await expectQuiet();
  });
});

describe("campaignDataChanged — notes", () => {
  const create = (by: TestUser, input: Record<string, unknown>) =>
    by.gql<{ createNote: { id: string } }>(
      `mutation($input: CreateNoteInput!) { createNote(input: $input) { id } }`,
      { input: { campaignId: world.campaignId, ...input } },
    );

  it("SHARED → everyone; PRIVATE → author's tier only; TARGETED → recipient", async () => {
    let t = Date.now();
    const shared = (
      await create(world.storyteller, { title: "Shared", visibility: "SHARED" })
    ).createNote.id;
    // Every note write also sends an id-less NOTE ping, for the windows open
    // on other notes (a parent's sub-notes, a "Referenced by" list).
    const notesAlso = { alsoRefresh: ["NOTE"] };
    await expectPings(
      "note SHARED",
      t,
      "NOTE",
      "CREATED",
      shared,
      world.all,
      notesAlso,
    );

    t = Date.now();
    const priv = (
      await create(world.storyteller, { title: "Prep", visibility: "PRIVATE" })
    ).createNote.id;
    await expectPings(
      "note PRIVATE (ST)",
      t,
      "NOTE",
      "CREATED",
      priv,
      [world.owner, world.storyteller],
      notesAlso,
    );

    t = Date.now();
    const handout = (
      await create(world.storyteller, {
        title: "Handout",
        visibility: "TARGETED",
        recipientIds: [world.p1.id],
      })
    ).createNote.id;
    // The Owner is Storyteller tier, which mayLearnId always tells — though
    // a handout another Storyteller wrote to p1 is not readable by them.
    await expectPings(
      "note TARGETED p1",
      t,
      "NOTE",
      "CREATED",
      handout,
      [world.owner, world.storyteller, world.p1],
      { oracleExempt: [world.owner], ...notesAlso },
    );

    t = Date.now();
    const mine = (
      await create(world.p2, { title: "P2 diary", visibility: "PRIVATE" })
    ).createNote.id;
    // PRIVATE withholds the id below Storyteller tier, the author included
    // (documented in audienceOf); p2 re-reads and finds their note.
    await expectPings(
      "note PRIVATE (player)",
      t,
      "NOTE",
      "CREATED",
      mine,
      [world.owner, world.storyteller],
      { oracleExempt: [world.p2], ...notesAlso },
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: UpdateNoteInput!) { updateNote(input: $input) { id } }`,
      { input: { id: shared, visibility: "PRIVATE" } },
    );
    await expectPings(
      "note SHARED→PRIVATE",
      t,
      "NOTE",
      "UPDATED",
      shared,
      [world.owner, world.storyteller],
      notesAlso,
    );
    await expectQuiet();
  });
});

describe("campaignDataChanged — events and sessions", () => {
  it("timeline events follow PUBLIC/STORYTELLER, both directions", async () => {
    let t = Date.now();
    const { createEvent } = await world.storyteller.gql<{
      createEvent: { id: string };
    }>(
      `mutation($input: CreateEventInput!) { createEvent(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          title: "Ambush",
          occurredAt: "Day 1",
          visibility: "STORYTELLER",
        },
      },
    );
    const id = createEvent.id;
    await expectPings("event STORYTELLER", t, "EVENT", "CREATED", id, [
      world.owner,
      world.storyteller,
    ]);

    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: UpdateEventInput!) { updateEvent(input: $input) { id } }`,
      { input: { id, visibility: "PUBLIC" } },
    );
    await expectPings(
      "event hidden→public",
      t,
      "EVENT",
      "UPDATED",
      id,
      world.all,
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: UpdateEventInput!) { updateEvent(input: $input) { id } }`,
      { input: { id, visibility: "STORYTELLER" } },
    );
    await expectPings("event public→hidden", t, "EVENT", "UPDATED", id, [
      world.owner,
      world.storyteller,
    ]);
    await expectQuiet();
  });

  it("sessions: PUBLIC to everyone, PRIVATE to attendees", async () => {
    let t = Date.now();
    const { createSession } = await world.storyteller.gql<{
      createSession: { id: string };
    }>(
      `mutation($input: CreateSessionInput!) { createSession(input: $input) { id } }`,
      { input: { campaignId: world.campaignId, date: "2026-11-13" } },
    );
    const id = createSession.id;
    await expectPings("session create", t, "SESSION", "CREATED", id, world.all);

    t = Date.now();
    await world.storyteller.gql(
      `mutation($id: ID!) { attachSessionAttendee(sessionId: $id, userId: "${world.p1.id}") { id } }`,
      { id },
    );
    await expectPings(
      "session attendee",
      t,
      "SESSION",
      "UPDATED",
      id,
      world.all,
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($id: ID!) { setSessionVisibility(id: $id, visibility: PRIVATE) { id } }`,
      { id },
    );
    // Same conservative PRIVATE rule as notes: the attendee can read it.
    await expectPings(
      "session →PRIVATE",
      t,
      "SESSION",
      "UPDATED",
      id,
      [world.owner, world.storyteller],
      { oracleExempt: [world.p1] },
    );
    expect(await canRead(world.p2, "SESSION", id)).toBe(false);
    await expectQuiet();
  });
});

describe("campaignDataChanged — maps, markers, territories", () => {
  it("a feature is only as visible as its map", async () => {
    let t = Date.now();
    const hidden = (
      await world.storyteller.gql<{ createMap: { id: string } }>(
        `mutation($c: ID!) { createMap(campaignId: $c, name: "Secret", visibility: STORYTELLER) { id } }`,
        { c: world.campaignId },
      )
    ).createMap.id;
    await expectPings(
      "map STORYTELLER",
      t,
      "MAP",
      "CREATED",
      hidden,
      [world.owner, world.storyteller],
      { readOracle: false },
    );

    t = Date.now();
    const open = (
      await world.storyteller.gql<{ createMap: { id: string } }>(
        `mutation($c: ID!) { createMap(campaignId: $c, name: "Open", visibility: PUBLIC) { id } }`,
        { c: world.campaignId },
      )
    ).createMap.id;
    await expectPings("map PUBLIC", t, "MAP", "CREATED", open, world.all, {
      readOracle: false,
    });

    const marker = (map: string, visibility: string) =>
      world.storyteller.gql<{ createMarker: { id: string } }>(
        `mutation($input: CreateMarkerInput!) { createMarker(input: $input) { id } }`,
        {
          input: {
            campaignId: world.campaignId,
            mapId: map,
            name: "Pin",
            lat: 1,
            lng: 2,
            visibility,
          },
        },
      );

    t = Date.now();
    // A feature change pings as MAP UPDATED under its map's id, with the
    // stricter of the two visibilities.
    await marker(hidden, "PUBLIC");
    await expectPings(
      "PUBLIC marker on hidden map",
      t,
      "MAP",
      "UPDATED",
      hidden,
      [world.owner, world.storyteller],
      { readOracle: false },
    );

    t = Date.now();
    const m2 = (await marker(open, "PUBLIC")).createMarker.id;
    await expectPings(
      "PUBLIC marker on public map",
      t,
      "MAP",
      "UPDATED",
      open,
      world.all,
      {
        readOracle: false,
      },
    );

    t = Date.now();
    await marker(open, "STORYTELLER");
    await expectPings(
      "hidden marker on public map",
      t,
      "MAP",
      "UPDATED",
      open,
      [world.owner, world.storyteller],
      { readOracle: false },
    );

    t = Date.now();
    await world.storyteller.gql<{ createTerritory: { id: string } }>(
      `mutation($input: CreateTerritoryInput!) { createTerritory(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          mapId: hidden,
          name: "Zone",
          type: "zone",
          geometry: JSON.stringify({
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [0, 1],
                [1, 1],
                [0, 0],
              ],
            ],
          }),
        },
      },
    );
    await expectPings(
      "territory on hidden map",
      t,
      "MAP",
      "UPDATED",
      hidden,
      [world.owner, world.storyteller],
      { readOracle: false },
    );

    // Readability cross-check for maps, done by list since map features have
    // no by-id query.
    const visible = await world.p1.gql<{ markers: { id: string }[] }>(
      `query($c: ID!, $m: ID!) { markers(campaignId: $c, mapId: $m) { id } }`,
      { c: world.campaignId, m: open },
    );
    expect(visible.markers.map((m) => m.id)).toEqual([m2]);
    const hiddenMap = await world.p1
      .gql<{ map: { id: string } | null }>(
        `query($id: ID!) { map(id: $id) { id } }`,
        {
          id: hidden,
        },
      )
      .then((d) => d.map)
      .catch(() => null);
    expect(hiddenMap).toBeNull();

    t = Date.now();
    await world.storyteller.gql(
      `mutation($id: ID!) { setMapVisibility(id: $id, visibility: PUBLIC) { id } }`,
      { id: hidden },
    );
    await expectPings(
      "map hidden→public",
      t,
      "MAP",
      "UPDATED",
      hidden,
      world.all,
      {
        readOracle: false,
      },
    );
    await expectQuiet();
  });
});

describe("campaignDataChanged — relationships, counters, members", () => {
  it("relationships follow their own visibility", async () => {
    const entity = async (name: string) =>
      (
        await world.storyteller.gql<{ createEntity: { id: string } }>(
          `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
          {
            input: {
              campaignId: world.campaignId,
              type: "NPC",
              category: "CHARACTER",
              name,
            },
          },
        )
      ).createEntity.id;
    const a = await entity("Rel A");
    const b = await entity("Rel B");
    // Consume the two entity pings.
    await settle(300);
    world.all.forEach((u) => streams.get(u)!.drain());

    const create = (input: Record<string, unknown>) =>
      world.storyteller.gql<{ createRelationship: { id: string } }>(
        `mutation($input: CreateRelationshipInput!) { createRelationship(input: $input) { id } }`,
        {
          input: {
            campaignId: world.campaignId,
            sourceEntityId: a,
            targetEntityId: b,
            ...input,
          },
        },
      );

    let t = Date.now();
    const pub = (await create({ type: "ally" })).createRelationship.id;
    await expectPings(
      "relationship PUBLIC",
      t,
      "RELATIONSHIP",
      "CREATED",
      pub,
      world.all,
    );

    t = Date.now();
    const st = (await create({ type: "rival", visibility: "STORYTELLER" }))
      .createRelationship.id;
    await expectPings(
      "relationship STORYTELLER",
      t,
      "RELATIONSHIP",
      "CREATED",
      st,
      [world.owner, world.storyteller],
    );

    t = Date.now();
    const tg = (
      await create({
        type: "debtor",
        visibility: "TARGETED",
        recipientIds: [world.p2.id],
      })
    ).createRelationship.id;
    await expectPings(
      "relationship TARGETED p2",
      t,
      "RELATIONSHIP",
      "CREATED",
      tg,
      [world.owner, world.storyteller, world.p2],
    );
    await expectQuiet();
  });

  it("counters: hidden to Players unless visibleToPlayers", async () => {
    let t = Date.now();
    const hidden = (
      await world.storyteller.gql<{ createCounter: { id: string } }>(
        `mutation($input: CreateCounterInput!) { createCounter(input: $input) { id } }`,
        { input: { campaignId: world.campaignId, name: "Doom", stepCount: 4 } },
      )
    ).createCounter.id;
    await expectPings("counter hidden", t, "COUNTER", "CREATED", hidden, [
      world.owner,
      world.storyteller,
    ]);

    t = Date.now();
    const shown = (
      await world.storyteller.gql<{ createCounter: { id: string } }>(
        `mutation($input: CreateCounterInput!) { createCounter(input: $input) { id } }`,
        {
          input: {
            campaignId: world.campaignId,
            name: "Progress",
            stepCount: 4,
            visibleToPlayers: true,
          },
        },
      )
    ).createCounter.id;
    await expectPings(
      "counter visibleToPlayers",
      t,
      "COUNTER",
      "CREATED",
      shown,
      world.all,
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($id: ID!) { advanceCounter(id: $id) { id } }`,
      {
        id: hidden,
      },
    );
    await expectPings(
      "hidden counter advance",
      t,
      "COUNTER",
      "UPDATED",
      hidden,
      [world.owner, world.storyteller],
    );
    await expectQuiet();
  });

  it("a role change pings every member", async () => {
    const t = Date.now();
    await world.owner.gql(
      `mutation($input: UpdateCampaignMemberRoleInput!) { updateCampaignMemberRole(input: $input) { role } }`,
      {
        input: {
          campaignId: world.campaignId,
          userId: world.p2.id,
          role: "OBSERVER",
        },
      },
    );
    for (const user of world.all) {
      const ping = await streams
        .get(user)!
        .take((p) => p.campaignDataChanged?.resource === "MEMBER");
      latency(`member role change → ${user.label}`, t, ping.at);
    }
    await world.owner.gql(
      `mutation($input: UpdateCampaignMemberRoleInput!) { updateCampaignMemberRole(input: $input) { role } }`,
      {
        input: {
          campaignId: world.campaignId,
          userId: world.p2.id,
          role: "PLAYER",
        },
      },
    );
    for (const user of world.all) {
      await streams
        .get(user)!
        .take((p) => p.campaignDataChanged?.resource === "MEMBER");
    }
    await expectQuiet();
  });
});
