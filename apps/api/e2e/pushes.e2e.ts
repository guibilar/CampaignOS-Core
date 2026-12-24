/**
 * Scenario 2 — the Storyteller's pushes: force-open entity window, force-open
 * event window, show an image to players, and force-sync a map viewport.
 * Each is delivered to its targets only, within the fluid bound, and each has
 * its own visibility rule (bypass / publish-first / sealed URL / refuse).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ApiServer } from "./harness/servers";
import { E2E_PORT_A } from "./harness/env";
import {
  createUser,
  createWorld,
  disconnectAll,
  type World,
} from "./harness/world";
import {
  PNG_1X1,
  settle,
  uploadAt,
  type Stream,
  type TestUser,
} from "./harness/client";
import { latency, timingSummary } from "./harness/timing";

const api = new ApiServer(E2E_PORT_A, "memory");
let world: World;

const subs = {
  entity: `subscription($c: ID!) { entityWindowForceOpened(campaignId: $c) { id name visibility description } }`,
  event: `subscription($c: ID!) { eventWindowForceOpened(campaignId: $c) { id title visibility } }`,
  image: `subscription($c: ID!) { imageWindowForceOpened(campaignId: $c) { id url caption } }`,
  viewport: `subscription($c: ID!) { forceSyncViewport(campaignId: $c) { mapId zoom center { lat lng } broadcasterId } }`,
  pings: `subscription($c: ID!) { campaignDataChanged(campaignId: $c, resources: [EVENT]) { resource action id } }`,
};

type Streams = Record<keyof typeof subs, Stream<Record<string, unknown>>>;
const streams = new Map<TestUser, Streams>();
const s = (user: TestUser) => streams.get(user)!;

const everyoneBut = (...except: TestUser[]) =>
  world.all.filter((u) => !except.includes(u));

async function waitForEnded(stream: Stream<Record<string, unknown>>) {
  const deadline = Date.now() + 2_000;
  while (!(
    stream.completed &&
    JSON.stringify(stream.errors).includes("CAMPAIGN_ACCESS_ENDED")
  )) {
    if (Date.now() > deadline) {
      throw new Error(`${stream.label} was not ended by the removal`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function expectNoneOn(channel: keyof typeof subs, users: TestUser[]) {
  await Promise.all(users.map((u) => s(u)[channel].none(() => true, 500)));
}

async function createEntity(input: Record<string, unknown>): Promise<string> {
  const { createEntity } = await world.storyteller.gql<{
    createEntity: { id: string };
  }>(
    `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
    {
      input: {
        campaignId: world.campaignId,
        type: "NPC",
        category: "CHARACTER",
        ...input,
      },
    },
  );
  return createEntity.id;
}

beforeAll(async () => {
  await api.start();
  world = await createWorld(api);
  for (const user of world.all) {
    const entries = Object.entries(subs).map(([key, query]) => [
      key,
      user.subscribe(key, query, { c: world.campaignId }),
    ]);
    streams.set(user, Object.fromEntries(entries) as Streams);
  }
  await settle();
});

afterAll(async () => {
  console.log(timingSummary("pushes"));
  if (world) await disconnectAll(world);
  await api.stop();
});

describe("force-open entity window", () => {
  it("delivers a STORYTELLER-only entity to the one targeted player (bypass by design)", async () => {
    const id = await createEntity({
      name: "The Masked Stranger",
      description: "secret",
      visibility: "STORYTELLER",
    });
    const t = Date.now();
    await world.storyteller.gql(
      `mutation($input: ForceOpenEntityWindowInput!) { forceOpenEntityWindow(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          entityId: id,
          target: { allPlayers: false, userIds: [world.p1.id] },
        },
      },
    );
    const got = await s(world.p1).entity.take();
    latency("forceOpenEntity → p1", t, got.at);
    expect(got.data.entityWindowForceOpened).toMatchObject({
      id,
      name: "The Masked Stranger",
      visibility: "STORYTELLER",
    });
    await expectNoneOn("entity", everyoneBut(world.p1));

    // The push is a one-off view, not a grant: the ordinary read still refuses.
    const err = await world.p1.gqlError(
      `query($id: ID!) { entity(id: $id) { id } }`,
      { id },
    );
    expect(["FORBIDDEN", "NOT_FOUND"]).toContain(err.code);
  });

  it("allPlayers reaches both players and no Storyteller", async () => {
    const id = await createEntity({ name: "Town Crier" });
    const t = Date.now();
    await world.storyteller.gql(
      `mutation($input: ForceOpenEntityWindowInput!) { forceOpenEntityWindow(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          entityId: id,
          target: { allPlayers: true, userIds: [] },
        },
      },
    );
    for (const player of [world.p1, world.p2]) {
      const got = await s(player).entity.take();
      latency(`forceOpenEntity allPlayers → ${player.label}`, t, got.at);
      expect(got.data.entityWindowForceOpened).toMatchObject({ id });
    }
    await expectNoneOn("entity", [world.owner, world.storyteller]);
  });

  it("a Player cannot push", async () => {
    const id = await createEntity({ name: "Nobody" });
    const err = await world.p1.gqlError(
      `mutation($input: ForceOpenEntityWindowInput!) { forceOpenEntityWindow(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          entityId: id,
          target: { allPlayers: true, userIds: [] },
        },
      },
    );
    expect(err.code).toBe("FORBIDDEN");
    await expectNoneOn("entity", world.all);
  });
});

describe("force-open event window", () => {
  it("publishes a STORYTELLER event PUBLIC first, then pushes to the target", async () => {
    const { createEvent } = await world.storyteller.gql<{
      createEvent: { id: string };
    }>(
      `mutation($input: CreateEventInput!) { createEvent(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          title: "The Reveal",
          occurredAt: "Night 3",
          visibility: "STORYTELLER",
        },
      },
    );
    const id = createEvent.id;
    // Drain the create ping.
    await settle(300);
    world.all.forEach((u) => s(u).pings.drain());

    const t = Date.now();
    const { forceOpenEventWindow } = await world.storyteller.gql<{
      forceOpenEventWindow: { visibility: string };
    }>(
      `mutation($input: ForceOpenEventWindowInput!) { forceOpenEventWindow(input: $input) { visibility } }`,
      {
        input: {
          campaignId: world.campaignId,
          eventId: id,
          target: { allPlayers: false, userIds: [world.p2.id] },
        },
      },
    );
    expect(forceOpenEventWindow.visibility).toBe("PUBLIC");

    const got = await s(world.p2).event.take();
    latency("forceOpenEvent → p2", t, got.at);
    expect(got.data.eventWindowForceOpened).toMatchObject({
      id,
      visibility: "PUBLIC",
    });
    await expectNoneOn("event", everyoneBut(world.p2));

    // The reveal is campaign-wide and permanent: every member's timeline hears
    // it, with the id, and p1 (not targeted) can now read the event too.
    for (const user of world.all) {
      const ping = await s(user).pings.take((p) => {
        const c = p.campaignDataChanged as {
          id: string;
          action: string;
        } | null;
        return c?.id === id && c.action === "UPDATED";
      });
      latency(`forceOpenEvent reveal ping → ${user.label}`, t, ping.at);
    }
    const { event } = await world.p1.gql<{ event: { id: string } }>(
      `query($id: ID!) { event(id: $id) { id } }`,
      { id },
    );
    expect(event.id).toBe(id);

    // Pushing it again writes nothing, so it pings nothing.
    await world.storyteller.gql(
      `mutation($input: ForceOpenEventWindowInput!) { forceOpenEventWindow(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          eventId: id,
          target: { allPlayers: true, userIds: [] },
        },
      },
    );
    for (const player of [world.p1, world.p2]) {
      await s(player).event.take();
    }
    await expectNoneOn("pings", world.all);
  });
});

describe("show image to players", () => {
  it("hands targets a sealed URL that works, hides the owner path, and dies with membership", async () => {
    const npc = await createEntity({
      name: "Hidden Raider",
      visibility: "STORYTELLER",
    });
    const { uploadEntityImage } = await uploadAt<{
      uploadEntityImage: { image: string };
    }>(
      api,
      world.storyteller.token,
      `mutation($id: ID!, $file: Upload!) { uploadEntityImage(entityId: $id, file: $file) { image } }`,
      { id: npc },
      "file",
      { name: "portrait.png", type: "image/png", bytes: PNG_1X1 },
    );
    const imagePath = uploadEntityImage.image;
    expect(imagePath).toContain(npc);

    const t = Date.now();
    await world.storyteller.gql(
      `mutation($input: ForceOpenImageWindowInput!) { forceOpenImageWindow(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          imagePath,
          caption: "You see this",
          target: { allPlayers: false, userIds: [world.p1.id] },
        },
      },
    );
    const got = await s(world.p1).image.take();
    latency("forceOpenImage → p1", t, got.at);
    const shared = got.data.imageWindowForceOpened as {
      url: string;
      caption: string;
    };
    expect(shared.caption).toBe("You see this");
    expect(shared.url).toMatch(/^\/shared-images\//);
    await expectNoneOn("image", everyoneBut(world.p1));

    // Neither the URL nor anything decodable from it names the NPC.
    expect(shared.url).not.toContain(npc);
    const token = shared.url.split("/").pop()!;
    for (const part of token.split(".")) {
      const decoded = Buffer.from(part, "base64url").toString("latin1");
      expect(decoded).not.toContain(npc);
      expect(decoded).not.toContain("uploads");
    }

    const fetchAs = (token: string | null) =>
      fetch(`${api.origin}${shared.url}`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });

    const ok = await fetchAs(world.p1.token);
    expect(ok.status).toBe(200);
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(PNG_1X1);

    expect((await fetchAs(null)).status).toBeGreaterThanOrEqual(401);
    const outsider = await createUser("Outsider", api);
    expect([403, 404]).toContain((await fetchAs(outsider.token)).status);

    // The NPC stays hidden.
    const err = await world.p1.gqlError(
      `query($id: ID!) { entity(id: $id) { id } }`,
      {
        id: npc,
      },
    );
    expect(["FORBIDDEN", "NOT_FOUND"]).toContain(err.code);

    // Losing membership revokes the image on the next request, not at expiry.
    await world.owner.gql(
      `mutation($c: ID!, $u: ID!) { removeCampaignMember(campaignId: $c, userId: $u) }`,
      { c: world.campaignId, u: world.p1.id },
    );
    expect([403, 404]).toContain((await fetchAs(world.p1.token)).status);
    const { prisma } = await import("./harness/world");
    // The removal also ended every live push stream p1 held on the campaign,
    // each with a final CAMPAIGN_ACCESS_ENDED result.
    for (const stream of Object.values(s(world.p1))) {
      await waitForEnded(stream);
    }
    await prisma.campaignMember.create({
      data: {
        campaignId: world.campaignId,
        userId: world.p1.id,
        role: "PLAYER",
      },
    });
    // Re-added: subscribe afresh, as a desktop opened again would.
    streams.set(
      world.p1,
      Object.fromEntries(
        Object.entries(subs).map(([key, query]) => [
          key,
          world.p1.subscribe(key, query, { c: world.campaignId }),
        ]),
      ) as Streams,
    );
    await settle();
  });

  it("works for a Storyteller-only event's illustration and a hidden map's image too", async () => {
    const { createEvent } = await world.storyteller.gql<{
      createEvent: { id: string };
    }>(
      `mutation($input: CreateEventInput!) { createEvent(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          title: "Secret scene",
          occurredAt: "later",
          visibility: "STORYTELLER",
        },
      },
    );
    const { uploadEventImage } = await uploadAt<{
      uploadEventImage: { image: string };
    }>(
      api,
      world.storyteller.token,
      `mutation($id: ID!, $file: Upload!) { uploadEventImage(eventId: $id, file: $file) { image } }`,
      { id: createEvent.id },
      "file",
      { name: "scene.png", type: "image/png", bytes: PNG_1X1 },
    );
    const { createMap } = await world.storyteller.gql<{
      createMap: { id: string };
    }>(
      `mutation($c: ID!) { createMap(campaignId: $c, name: "GM map", visibility: STORYTELLER) { id } }`,
      { c: world.campaignId },
    );
    const { uploadMapImage } = await uploadAt<{
      uploadMapImage: { imageUrl: string };
    }>(
      api,
      world.storyteller.token,
      `mutation($id: ID!, $file: Upload!) { uploadMapImage(mapId: $id, file: $file) { imageUrl } }`,
      { id: createMap.id },
      "file",
      { name: "map.png", type: "image/png", bytes: PNG_1X1 },
    );

    for (const [label, imagePath, ownerId] of [
      ["event illustration", uploadEventImage.image, createEvent.id],
      ["map image", uploadMapImage.imageUrl, createMap.id],
    ] as const) {
      const t = Date.now();
      await world.storyteller.gql(
        `mutation($input: ForceOpenImageWindowInput!) { forceOpenImageWindow(input: $input) }`,
        {
          input: {
            campaignId: world.campaignId,
            imagePath,
            target: { allPlayers: true, userIds: [] },
          },
        },
      );
      for (const player of [world.p1, world.p2]) {
        const got = await s(player).image.take();
        latency(`forceOpenImage (${label}) → ${player.label}`, t, got.at);
        const { url } = got.data.imageWindowForceOpened as { url: string };
        expect(url).not.toContain(ownerId);
        const response = await fetch(`${api.origin}${url}`, {
          headers: { authorization: `Bearer ${player.token}` },
        });
        expect(response.status, `${label} fetch for ${player.label}`).toBe(200);
      }
    }
    // The event stays Storyteller-only.
    const err = await world.p1.gqlError(
      `query($id: ID!) { event(id: $id) { id } }`,
      {
        id: createEvent.id,
      },
    );
    expect(["FORBIDDEN", "NOT_FOUND"]).toContain(err.code);
  });

  it("refuses an image path that belongs to another campaign", async () => {
    const other = await createWorld(api);
    const { createEntity } = await other.storyteller.gql<{
      createEntity: { id: string };
    }>(
      `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
      {
        input: {
          campaignId: other.campaignId,
          type: "NPC",
          category: "CHARACTER",
          name: "X",
        },
      },
    );
    const { uploadEntityImage } = await uploadAt<{
      uploadEntityImage: { image: string };
    }>(
      api,
      other.storyteller.token,
      `mutation($id: ID!, $file: Upload!) { uploadEntityImage(entityId: $id, file: $file) { image } }`,
      { id: createEntity.id },
      "file",
      { name: "p.png", type: "image/png", bytes: PNG_1X1 },
    );
    const err = await world.storyteller.gqlError(
      `mutation($input: ForceOpenImageWindowInput!) { forceOpenImageWindow(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          imagePath: uploadEntityImage.image,
          target: { allPlayers: true, userIds: [] },
        },
      },
    );
    expect(["FORBIDDEN", "BAD_USER_INPUT", "NOT_FOUND"]).toContain(err.code);
    await expectNoneOn("image", world.all);
  });
});

describe("force-sync viewport", () => {
  const sync = (by: TestUser, mapId: string, target: Record<string, unknown>) =>
    by.gql(
      `mutation($input: ForceSyncViewportInput!) { forceSyncViewport(input: $input) }`,
      {
        input: {
          campaignId: world.campaignId,
          mapId,
          center: { lat: 12.5, lng: -3.25 },
          zoom: 4,
          target,
        },
      },
    );

  it("is refused for a Storyteller-only map, and nothing is delivered", async () => {
    const { createMap } = await world.storyteller.gql<{
      createMap: { id: string };
    }>(
      `mutation($c: ID!) { createMap(campaignId: $c, name: "Hidden", visibility: STORYTELLER) { id } }`,
      { c: world.campaignId },
    );
    const err = await world.storyteller
      .gql(
        `mutation($input: ForceSyncViewportInput!) { forceSyncViewport(input: $input) }`,
        {
          input: {
            campaignId: world.campaignId,
            mapId: createMap.id,
            center: { lat: 0, lng: 0 },
            zoom: 1,
            target: { allPlayers: true, userIds: [] },
          },
        },
      )
      .then(
        () => null,
        (e) => e,
      );
    expect(err?.code).toBeDefined();
    await expectNoneOn("viewport", world.all);
  });

  it("explicit userIds → that player only; allPlayers → both, never the broadcaster", async () => {
    const { createMap } = await world.storyteller.gql<{
      createMap: { id: string };
    }>(
      `mutation($c: ID!) { createMap(campaignId: $c, name: "World", visibility: PUBLIC) { id } }`,
      { c: world.campaignId },
    );

    let t = Date.now();
    await sync(world.storyteller, createMap.id, {
      allPlayers: false,
      userIds: [world.p2.id],
    });
    const got = await s(world.p2).viewport.take();
    latency("forceSyncViewport → p2", t, got.at);
    expect(got.data.forceSyncViewport).toMatchObject({
      mapId: createMap.id,
      zoom: 4,
      center: { lat: 12.5, lng: -3.25 },
      broadcasterId: world.storyteller.id,
    });
    await expectNoneOn("viewport", everyoneBut(world.p2));

    t = Date.now();
    await sync(world.storyteller, createMap.id, {
      allPlayers: true,
      userIds: [],
    });
    for (const player of [world.p1, world.p2]) {
      const delivery = await s(player).viewport.take();
      latency(`forceSyncViewport allPlayers → ${player.label}`, t, delivery.at);
    }
    await expectNoneOn("viewport", world.all);

    const err = await sync(world.p1, createMap.id, {
      allPlayers: true,
      userIds: [],
    }).then(
      () => null,
      (e) => e,
    );
    expect(err?.code).toBe("FORBIDDEN");
  });

  it("a userIds target outside the campaign is not delivered anywhere", async () => {
    const { createMap } = await world.storyteller.gql<{
      createMap: { id: string };
    }>(
      `mutation($c: ID!) { createMap(campaignId: $c, name: "World 2", visibility: PUBLIC) { id } }`,
      { c: world.campaignId },
    );
    const outsider = await createUser("Outsider2", api);
    const stream = outsider.subscribe("viewport", subs.viewport, {
      c: world.campaignId,
    });
    await settle(300);
    await sync(world.storyteller, createMap.id, {
      allPlayers: false,
      userIds: [outsider.id],
    }).catch(() => null);
    await stream.none(() => true, 500);
    // The outsider's subscribe itself is refused.
    expect(stream.errors.length).toBeGreaterThan(0);
    await expectNoneOn("viewport", world.all);
    await outsider.disconnect();
  });
});
