import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ChatMessage, User } from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";

import { PostgresPubSub } from "./PostgresPubSub";
import { PrismaChatMessageRepository } from "../../modules/chat/infrastructure/PrismaChatMessageRepository";
import { pluginStateScope } from "../../modules/pluginState/graphql/guards";

const CONNECTION_STRING = process.env.DATABASE_URL!;
const messages = new PrismaChatMessageRepository();

const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];
const openBuses: PostgresPubSub[] = [];

function makeBus(): PostgresPubSub {
  const bus = new PostgresPubSub(CONNECTION_STRING);
  openBuses.push(bus);
  return bus;
}

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(): Promise<string> {
  const rawEmail = `test-user-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

/** Reads one value, or gives up — a hang here should fail, not stall the run. */
async function nextWithin<T>(
  source: AsyncIterable<T>,
  ms: number,
): Promise<T | null> {
  const iterator = source[Symbol.asyncIterator]();
  // `setTimeout(resolve, ms)` would resolve with undefined, not null — the
  // timer passes no argument.
  const timeout = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), ms),
  );

  try {
    return await Promise.race([
      iterator.next().then((result) => (result.done ? null : result.value)),
      timeout,
    ]);
  } finally {
    void iterator.return?.();
  }
}

/**
 * Resolves once `subscriber`'s LISTEN connection is live, proven end to end:
 * a probe on a scope of its own is re-published until it arrives. NOTIFY has
 * no replay, so a test that publishes before this would lose the message — and
 * a fixed sleep only guessed at how long the lazy connect takes. Every
 * subscription on a bus shares its one LISTEN, so a stream read from after
 * this is registered on a connection already known to be live.
 */
async function untilListening(
  publisher: PostgresPubSub,
  subscriber: PostgresPubSub,
): Promise<void> {
  const scope = randomUUID();
  const probe = subscriber.subscribe("forceSyncViewport", scope);
  const iterator = probe[Symbol.asyncIterator]();
  let arrived = false;
  const first = iterator.next().then(() => {
    arrived = true;
  });

  try {
    for (let attempt = 0; attempt < 100 && !arrived; attempt += 1) {
      publisher.publish("forceSyncViewport", scope, {
        campaignId: scope,
        mapId: "probe",
        center: { lat: 0, lng: 0 },
        zoom: 1,
        broadcasterId: "probe",
        targetUserIds: [],
      });
      await Promise.race([
        first,
        new Promise((resolve) => setTimeout(resolve, 50)),
      ]);
    }
  } finally {
    void iterator.return?.();
  }

  if (!arrived) {
    throw new Error("The subscriber never started listening.");
  }
}

afterEach(async () => {
  await Promise.all(openBuses.splice(0).map((bus) => bus.close()));
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PostgresPubSub", () => {
  /**
   * The test this whole driver exists for. Two buses on separate connections
   * stand in for two API instances: with the in-memory pub/sub this is two
   * halves of a table that cannot hear each other, and for chat that is a lost
   * sentence rather than a degraded experience.
   */
  it("delivers a message published on one connection to a subscriber on another", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = ChatMessage.send({
      campaignId,
      authorUserId,
      body: "across the wire",
    });
    await messages.create(message);

    const publisher = makeBus();
    const subscriber = makeBus();
    const stream = subscriber.subscribe("campaignChatMessage", campaignId);
    await untilListening(publisher, subscriber);
    const received = nextWithin(stream, 5000);

    publisher.publish("campaignChatMessage", campaignId, {
      chatMessage: message,
    });

    const payload = await received;

    expect(payload?.chatMessage.Id.toString()).toBe(message.Id.toString());
    // Re-loaded on the receiving side rather than shipped over the wire — the
    // aggregate arrives whole, not as a bag of fields.
    expect(payload?.chatMessage.Body).toBe("across the wire");
  });

  it("does not deliver across campaign scopes", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = ChatMessage.send({
      campaignId: otherCampaignId,
      authorUserId,
      body: "not for you",
    });
    await messages.create(message);

    const publisher = makeBus();
    const subscriber = makeBus();
    const stream = subscriber.subscribe("campaignChatMessage", campaignId);
    await untilListening(publisher, subscriber);
    const received = nextWithin(stream, 1500);

    publisher.publish("campaignChatMessage", otherCampaignId, {
      chatMessage: message,
    });

    await expect(received).resolves.toBeNull();
  });

  // The row can be deleted between the publish and the receive. Dropping the
  // event is what every subscription resolver already does with a null.
  it("drops an event whose row has gone", async () => {
    const campaignId = await createCampaign();
    const authorUserId = await createUser();
    const message = ChatMessage.send({
      campaignId,
      authorUserId,
      body: "fleeting",
    });
    await messages.create(message);

    const publisher = makeBus();
    const subscriber = makeBus();
    const stream = subscriber.subscribe("campaignChatMessage", campaignId);
    await untilListening(publisher, subscriber);
    const received = nextWithin(stream, 1500);

    await prisma.chatMessage.delete({ where: { id: message.Id.toString() } });
    publisher.publish("campaignChatMessage", campaignId, {
      chatMessage: message,
    });

    await expect(received).resolves.toBeNull();
  });

  // Ephemeral channels have nothing to re-load, so they travel as themselves.
  it("round-trips an ephemeral payload without touching the database", async () => {
    const campaignId = await createCampaign();

    const publisher = makeBus();
    const subscriber = makeBus();
    // forceSyncViewport, since mediaSynced was retired with the soundscape
    // replacing it. It has to stay an EPHEMERAL channel: soundscapeChanged
    // would re-load through a repository, which is the opposite of what this
    // test pins.
    const stream = subscriber.subscribe("forceSyncViewport", campaignId);
    await untilListening(publisher, subscriber);
    const received = nextWithin(stream, 5000);

    publisher.publish("forceSyncViewport", campaignId, {
      campaignId,
      mapId: "map-1",
      center: { lat: 12, lng: 34 },
      zoom: 3,
      broadcasterId: "user-1",
      targetUserIds: ["user-2"],
    });

    await expect(received).resolves.toMatchObject({
      mapId: "map-1",
      center: { lat: 12, lng: 34 },
      zoom: 3,
    });
  });

  // A plugin's state has no size bound — a large fight runs past NOTIFY's
  // 8000 bytes — so it travels by reference and the subscription resolver
  // re-loads it. This used to be the payload the oversize guard dropped.
  it("carries a large plugin state across by reference rather than dropping it", async () => {
    const publisher = makeBus();
    const subscriber = makeBus();
    const pluginCampaignId = randomUUID();
    const scopeId = pluginStateScope(pluginCampaignId, "lanternfall", "combat");
    const stream = subscriber.subscribe("pluginStateChanged", scopeId);
    await untilListening(publisher, subscriber);
    const received = nextWithin(stream, 2000);

    publisher.publish("pluginStateChanged", scopeId, {
      campaignId: pluginCampaignId,
      pluginId: "lanternfall",
      key: "combat",
      state: "x".repeat(20_000),
    });

    expect(await received).toEqual({
      campaignId: pluginCampaignId,
      pluginId: "lanternfall",
      key: "combat",
      state: null,
      stateByReference: true,
    });
  });

  /**
   * NOTIFY caps a payload at 8000 bytes and *fails the transaction* past it,
   * so an oversize one is refused before it is sent.
   *
   * Dropped and logged rather than thrown, which is the part worth pinning:
   * `publish` runs after its mutation has already committed, so raising here
   * would report a successful write as a failure — and only under
   * `PUBSUB_DRIVER=postgres`, breaking the property that the driver is a
   * config swap. No channel should reach it any more (every envelope is ids
   * or small plain data), so reaching it at all is a bug worth a log line.
   */
  it("splits a push whose recipient list outgrows one NOTIFY, delivering it", async () => {
    const publisher = makeBus();
    const subscriber = makeBus();
    const scope = randomUUID();
    const stream = subscriber.subscribe("forceSyncViewport", scope);
    await untilListening(publisher, subscriber);
    const iterator = stream[Symbol.asyncIterator]();
    const targetUserIds = Array.from(
      { length: 400 },
      (_, index) =>
        `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
    );

    expect(() =>
      publisher.publish("forceSyncViewport", scope, {
        campaignId: scope,
        mapId: "map-1",
        center: { lat: 1, lng: 2 },
        zoom: 3,
        broadcasterId: "user-1",
        targetUserIds,
      }),
    ).not.toThrow();

    // Every recipient arrives in exactly one of the pieces.
    const seen: string[] = [];
    while (seen.length < targetUserIds.length) {
      const next = await Promise.race([
        iterator.next(),
        new Promise<"timeout">((resolve) =>
          setTimeout(() => resolve("timeout"), 2000),
        ),
      ]);
      if (next === "timeout" || next.done) break;
      seen.push(...(next.value as { targetUserIds: string[] }).targetUserIds);
    }
    await iterator.return?.();
    expect(seen.sort()).toEqual([...targetUserIds].sort());
  });

  it("drops a payload it cannot split instead of failing the committed mutation", async () => {
    const publisher = makeBus();
    const logged: string[] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      expect(() =>
        publisher.publish("forceSyncViewport", randomUUID(), {
          campaignId: "c",
          mapId: "x".repeat(9000),
          center: { lat: 1, lng: 2 },
          zoom: 3,
          broadcasterId: "user-1",
          targetUserIds: ["only-one"],
        }),
      ).not.toThrow();
    } finally {
      console.error = originalError;
    }
    expect(logged.join("\n")).toMatch(/dropped an oversize payload/);
  });
});
