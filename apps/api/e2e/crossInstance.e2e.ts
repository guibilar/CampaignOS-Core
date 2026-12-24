/**
 * Scenario 7 — two API instances on PUBSUB_DRIVER=postgres. The Storyteller
 * is connected to instance A, the players to instance B, so every delivery a
 * player sees crossed Postgres LISTEN/NOTIFY. Then the LISTEN connections are
 * cut out from under both instances: each must notice, re-LISTEN, and close
 * every socket with 1012 so clients reconnect and catch up what the gap ate.
 * Finally instance B is killed outright while A keeps publishing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { ApiServer } from "./harness/servers";
import { E2E_DATABASE_URL, E2E_PORT_A, E2E_PORT_B } from "./harness/env";
import { createWorld, disconnectAll, type World } from "./harness/world";
import {
  PNG_1X1,
  settle,
  uploadAt,
  type Stream,
  type TestUser,
} from "./harness/client";
import { latency, timingSummary } from "./harness/timing";

const a = new ApiServer(E2E_PORT_A, "postgres", "api:A");
const b = new ApiServer(E2E_PORT_B, "postgres", "api:B");
let world: World;
let lantern: World;

type Row = Record<string, unknown>;

const subs = {
  pings: `subscription($c: ID!) { campaignDataChanged(campaignId: $c) { resource action id } }`,
  chat: `subscription($c: ID!) { campaignChatMessage(campaignId: $c) { id body cursor } }`,
  chatChanged: `subscription($c: ID!) { campaignChatMessageChanged(campaignId: $c) { id body } }`,
  dice: `subscription($c: ID!) { campaignDiceRolled(campaignId: $c) { id } }`,
  timers: `subscription($c: ID!) { campaignTimerChanged(campaignId: $c) { kind timerId } }`,
  soundscape: `subscription($c: ID!) { soundscapeChanged(campaignId: $c) { channels { id } } }`,
  entity: `subscription($c: ID!) { entityWindowForceOpened(campaignId: $c) { id name } }`,
  event: `subscription($c: ID!) { eventWindowForceOpened(campaignId: $c) { id } }`,
  image: `subscription($c: ID!) { imageWindowForceOpened(campaignId: $c) { url } }`,
  viewport: `subscription($c: ID!) { forceSyncViewport(campaignId: $c) { mapId zoom } }`,
};
const COMBAT = `subscription($c: ID!) { pluginStateChanged(campaignId: $c, pluginId: "lanternfall", key: "combatEncounter") { state } }`;

type Streams = Record<keyof typeof subs, Stream<Row>>;
const streams = new Map<TestUser, Streams>();
const s = (user: TestUser) => streams.get(user)!;

function subscribeEverything(user: TestUser) {
  streams.set(
    user,
    Object.fromEntries(
      Object.entries(subs).map(([key, query]) => [
        key,
        user.subscribe(key, query, { c: world.campaignId }),
      ]),
    ) as Streams,
  );
}

const players = () => [world.p1, world.p2];

/** Every player (on instance B) gets one matching delivery in time. */
async function crossed(
  label: string,
  channel: keyof typeof subs,
  t: number,
  pred: (row: Row) => boolean = () => true,
  receivers: TestUser[] = players(),
) {
  for (const user of receivers) {
    const got = await s(user)[channel].take((d) => {
      const row = Object.values(d)[0] as Row | null;
      return row !== null && pred(row);
    });
    latency(`A→B ${label} → ${user.label}`, t, got.at);
  }
}

async function terminateListeners(): Promise<number> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ pid: number }>(
      `SELECT pg_terminate_backend(pid) AS ok, pid FROM pg_stat_activity
        WHERE datname = current_database() AND query ILIKE 'LISTEN%' AND pid <> pg_backend_pid()`,
    );
    return rows.length;
  } finally {
    await client.end();
  }
}

async function waitFor(cond: () => boolean, timeoutMs: number, what: string) {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const send = (by: TestUser, body: string, server = a) =>
  by
    .gql<{ sendChatMessage: { id: string; cursor: string } }>(
      `mutation($input: SendChatMessageInput!) { sendChatMessage(input: $input) { id cursor } }`,
      { input: { campaignId: world.campaignId, body } },
      server,
    )
    .then((d) => d.sendChatMessage);

beforeAll(async () => {
  await Promise.all([a.start(), b.start()]);
  world = await createWorld(a);
  for (const player of players()) {
    player.server = b;
  }
  world.all.forEach(subscribeEverything);
  await settle(800);
});

afterAll(async () => {
  console.log(timingSummary("crossInstance"));
  if (world) await disconnectAll(world);
  if (lantern) await disconnectAll(lantern);
  await Promise.all([a.stop(), b.stop()]);
});

describe("scenario 7 — publisher on A, subscribers on B", () => {
  it("campaignDataChanged, with ids still filtered on the receiving instance", async () => {
    let t = Date.now();
    const { createEntity } = await world.storyteller.gql<{
      createEntity: { id: string };
    }>(
      `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          type: "NPC",
          category: "CHARACTER",
          name: "Cross",
        },
      },
    );
    await crossed("ping public", "pings", t, (r) => r.id === createEntity.id);

    t = Date.now();
    const hidden = await world.storyteller.gql<{
      createEntity: { id: string };
    }>(
      `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          type: "NPC",
          category: "CHARACTER",
          name: "Cross Secret",
          visibility: "STORYTELLER",
        },
      },
    );
    await crossed(
      "ping hidden",
      "pings",
      t,
      (r) => r.resource === "ENTITY" && r.id === null,
    );
    const st = await s(world.owner).pings.take(
      (d) => (d.campaignDataChanged as Row).id === hidden.createEntity.id,
    );
    expect(st).toBeDefined();
  });

  it("chat, edits, dice, timers and the soundscape", async () => {
    let t = Date.now();
    const msg = await send(world.storyteller, "across instances");
    await crossed("chat", "chat", t, (r) => r.id === msg.id);

    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: EditChatMessageInput!) { editChatMessage(input: $input) { id } }`,
      { input: { messageId: msg.id, body: "across instances (edited)" } },
    );
    await crossed("chat edit", "chatChanged", t, (r) => r.id === msg.id);

    t = Date.now();
    const { rollDice } = await world.storyteller.gql<{
      rollDice: { id: string };
    }>(`mutation($input: RollDiceInput!) { rollDice(input: $input) { id } }`, {
      input: {
        campaignId: world.campaignId,
        groups: [{ sides: 20, count: 1 }],
      },
    });
    await crossed("dice", "dice", t, (r) => r.id === rollDice.id);

    t = Date.now();
    const { createCampaignTimer } = await world.storyteller.gql<{
      createCampaignTimer: { id: string };
    }>(
      `mutation($input: CreateCampaignTimerInput!) { createCampaignTimer(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          label: "X",
          mode: "STOPWATCH",
          visibleToPlayers: true,
        },
      },
    );
    await crossed(
      "timer",
      "timers",
      t,
      (r) => r.timerId === createCampaignTimer.id,
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: AddSoundscapeChannelInput!) { addSoundscapeChannel(input: $input) { campaignId } }`,
      {
        input: {
          campaignId: world.campaignId,
          source: "YOUTUBE",
          videoId: "dQw4w9WgXcQ",
        },
      },
    );
    await crossed(
      "soundscape",
      "soundscape",
      t,
      (r) => (r.channels as Row[]).length === 1,
    );

    // A player publishing on B reaches the Storyteller on A, too.
    t = Date.now();
    const back = await send(world.p1, "B to A", b);
    await crossed("chat B→A", "chat", t, (r) => r.id === back.id, [
      world.owner,
      world.storyteller,
    ]);
  });

  it("the four Storyteller pushes, to their targets only", async () => {
    const { createEntity } = await world.storyteller.gql<{
      createEntity: { id: string };
    }>(
      `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          type: "NPC",
          category: "CHARACTER",
          name: "Pushed Secret",
          visibility: "STORYTELLER",
        },
      },
    );
    let t = Date.now();
    await world.storyteller.gql(
      `mutation($input: ForceOpenEntityWindowInput!) { forceOpenEntityWindow(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          entityId: createEntity.id,
          target: { allPlayers: false, userIds: [world.p1.id] },
        },
      },
    );
    await crossed(
      "force-open entity",
      "entity",
      t,
      (r) => r.id === createEntity.id,
      [world.p1],
    );
    await s(world.p2).entity.none(() => true, 400);

    const { createEvent } = await world.storyteller.gql<{
      createEvent: { id: string };
    }>(
      `mutation($input: CreateEventInput!) { createEvent(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          title: "Cross reveal",
          occurredAt: "now",
          visibility: "STORYTELLER",
        },
      },
    );
    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: ForceOpenEventWindowInput!) { forceOpenEventWindow(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          eventId: createEvent.id,
          target: { allPlayers: true, userIds: [] },
        },
      },
    );
    await crossed(
      "force-open event",
      "event",
      t,
      (r) => r.id === createEvent.id,
    );

    const { uploadEntityImage } = await uploadAt<{
      uploadEntityImage: { image: string };
    }>(
      a,
      world.storyteller.token,
      `mutation($id: ID!, $file: Upload!) { uploadEntityImage(entityId: $id, file: $file) { image } }`,
      { id: createEntity.id },
      "file",
      { name: "p.png", type: "image/png", bytes: PNG_1X1 },
    );
    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: ForceOpenImageWindowInput!) { forceOpenImageWindow(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          imagePath: uploadEntityImage.image,
          target: { allPlayers: false, userIds: [world.p2.id] },
        },
      },
    );
    await crossed("show image", "image", t, () => true, [world.p2]);
    await s(world.p1).image.none(() => true, 400);
    // The sealed URL minted on A is honoured by B (same JWT_SECRET-derived key).
    const url = (
      s(world.p2).image.deliveries.at(-1)!.data.imageWindowForceOpened as {
        url: string;
      }
    ).url;
    const response = await fetch(`${b.origin}${url}`, {
      headers: { authorization: `Bearer ${world.p2.token}` },
    });
    expect(response.status).toBe(200);

    const { createMap } = await world.storyteller.gql<{
      createMap: { id: string };
    }>(
      `mutation($c: ID!) { createMap(campaignId: $c, name: "Cross map", visibility: PUBLIC) { id } }`,
      { c: world.campaignId },
    );
    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: ForceSyncViewportInput!) { forceSyncViewport(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          mapId: createMap.id,
          center: { lat: 1, lng: 1 },
          zoom: 3,
          target: { allPlayers: true, userIds: [] },
        },
      },
    );
    await crossed("viewport", "viewport", t, (r) => r.mapId === createMap.id);
    await s(world.storyteller).viewport.none(() => true, 300);
  });

  it("plugin state (Lanternfall combat), redacted on the receiving instance", async () => {
    lantern = await createWorld(a, { systemId: "lanternfall" });
    lantern.p1.server = b;
    const npc = async (name: string, visibility: string) =>
      (
        await lantern.storyteller.gql<{ createEntity: { id: string } }>(
          `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
          {
            input: {
              campaignId: lantern.campaignId,
              type: "Lantern NPC",
              category: "CHARACTER",
              name,
              visibility,
            },
          },
        )
      ).createEntity.id;
    const seen = await npc("Seen", "PUBLIC");
    const unseen = await npc("Unseen", "STORYTELLER");
    const combat = lantern.p1.subscribe("combat", COMBAT, {
      c: lantern.campaignId,
    });
    await settle();
    const t = Date.now();
    await lantern.storyteller.gql(
      `mutation($c: ID!, $a: String!) { mutatePluginState(campaignId: $c, pluginId: "lanternfall", key: "combatEncounter", method: "start", argsJson: $a) { state } }`,
      {
        c: lantern.campaignId,
        a: JSON.stringify({
          spawns: [
            {
              entityId: seen,
              entityType: "Lantern NPC",
              name: "Seen",
              count: 1,
            },
            {
              entityId: unseen,
              entityType: "Lantern NPC",
              name: "Unseen",
              count: 1,
            },
          ],
        }),
      },
    );
    const got = await combat.take();
    latency("A→B combat start → p1", t, got.at);
    const state = (got.data.pluginStateChanged as { state: string }).state;
    expect(state).toContain(seen);
    expect(state).not.toContain(unseen);
  });
});

describe("scenario 7 — the LISTEN connection drops", () => {
  it("both instances re-LISTEN, close every socket 1012, and clients catch up the gap", async () => {
    const page = await world.p1.gql<{
      campaignChatMessages: { messages: { cursor: string }[] };
    }>(
      `query($c: ID!) { campaignChatMessages(campaignId: $c, limit: 50) { messages { cursor } } }`,
      { c: world.campaignId },
    );
    const lastCursor = page.campaignChatMessages.messages
      .map((m) => m.cursor)
      .sort()
      .at(-1)!;
    const closesBefore = new Map(world.all.map((u) => [u, u.closes.length]));
    const connectsBefore = new Map(world.all.map((u) => [u, u.connectedCount]));

    const killed = await terminateListeners();
    expect(killed).toBeGreaterThanOrEqual(2);

    // Published inside the gap: no instance is listening, so nobody hears it.
    const lost = await send(world.storyteller, "said during the outage");

    await waitFor(
      () =>
        world.all.every((u) =>
          u.closes.slice(closesBefore.get(u)!).some((c) => c.code === 1012),
        ),
      10_000,
      "every client to be sent away with 1012",
    );
    await waitFor(
      () => world.all.every((u) => u.connectedCount > connectsBefore.get(u)!),
      10_000,
      "every client to reconnect",
    );
    await settle();

    // The catch-up a reconnect triggers in apps/web finds the lost message.
    for (const player of players()) {
      const since = await player.gql<{
        campaignChatMessagesSince: { messages: { id: string }[] };
      }>(
        `query($c: ID!, $a: String!) { campaignChatMessagesSince(campaignId: $c, after: $a) { messages { id } } }`,
        { c: world.campaignId, a: lastCursor },
      );
      expect(
        since.campaignChatMessagesSince.messages.map((m) => m.id),
      ).toContain(lost.id);
    }

    // And live delivery works again, once each.
    world.all.forEach((u) => s(u).chat.drain());
    const t = Date.now();
    const after = await send(world.storyteller, "after the outage");
    await crossed(
      "chat after LISTEN recovery",
      "chat",
      t,
      (r) => r.id === after.id,
    );
    await settle(400);
    for (const player of players()) {
      expect(
        s(player).chat.count(
          (d) => (d.campaignChatMessage as Row | null)?.id === after.id,
        ),
      ).toBe(1);
    }
  });
});

describe("scenario 7 — instance B dies while A keeps publishing", () => {
  it("players reconnect to B and catch up", async () => {
    const page = await world.p1.gql<{
      campaignChatMessages: { messages: { cursor: string }[] };
    }>(
      `query($c: ID!) { campaignChatMessages(campaignId: $c, limit: 50) { messages { cursor } } }`,
      { c: world.campaignId },
    );
    const lastCursor = page.campaignChatMessages.messages
      .map((m) => m.cursor)
      .sort()
      .at(-1)!;
    const connectsBefore = new Map(players().map((u) => [u, u.connectedCount]));

    await b.kill();
    const missed = await send(world.storyteller, "while B was down");
    await b.start();
    await waitFor(
      () => players().every((u) => u.connectedCount > connectsBefore.get(u)!),
      10_000,
      "players to reconnect to B",
    );
    await settle();

    for (const player of players()) {
      const since = await player.gql<{
        campaignChatMessagesSince: { messages: { id: string }[] };
      }>(
        `query($c: ID!, $a: String!) { campaignChatMessagesSince(campaignId: $c, after: $a) { messages { id } } }`,
        { c: world.campaignId, a: lastCursor },
      );
      expect(
        since.campaignChatMessagesSince.messages.map((m) => m.id),
      ).toContain(missed.id);
    }

    world.all.forEach((u) => s(u).chat.drain());
    const t = Date.now();
    const live = await send(world.storyteller, "B is back");
    await crossed("chat after B restart", "chat", t, (r) => r.id === live.id);
  });
});
