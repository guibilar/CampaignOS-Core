/**
 * Scenarios 3 and 4 — the row-carrying feeds: chat (three visibility levels,
 * edits, deletes, gap catch-up), dice rolls per session visibility, timers,
 * the soundscape mix, and a Lanternfall combat encounter's plugin state with
 * per-viewer redaction.
 *
 * "Not delivered" here means nothing at all reaches the socket — not even a
 * null payload, which would itself tell the reader that something they may
 * not see just happened.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ApiServer } from "./harness/servers";
import { E2E_PORT_A } from "./harness/env";
import { createWorld, disconnectAll, type World } from "./harness/world";
import { settle, type Stream, type TestUser } from "./harness/client";
import { latency, timingSummary } from "./harness/timing";

const api = new ApiServer(E2E_PORT_A, "memory");
let world: World;

type Row = Record<string, unknown>;

const CHAT_FIELDS = "id body visibility authorUserId editedAt deletedAt cursor";

const subs = {
  chat: `subscription($c: ID!) { campaignChatMessage(campaignId: $c) { ${CHAT_FIELDS} } }`,
  chatChanged: `subscription($c: ID!) { campaignChatMessageChanged(campaignId: $c) { ${CHAT_FIELDS} } }`,
  dice: `subscription($c: ID!) { campaignDiceRolled(campaignId: $c) { id total sessionId rollerUserId } }`,
  timers: `subscription($c: ID!) { campaignTimerChanged(campaignId: $c) { kind timerId timer { id state label visibleToPlayers roundNumber elapsedSeconds serverNow } } }`,
  soundscape: `subscription($c: ID!) { soundscapeChanged(campaignId: $c) { channels { id state label } } }`,
};

type Streams = Record<keyof typeof subs, Stream<Row>>;
const streams = new Map<TestUser, Streams>();
const s = (user: TestUser) => streams.get(user)!;

/** Each of `receivers` gets exactly this row; nobody else gets anything. */
async function expectDelivered(
  label: string,
  channel: keyof typeof subs,
  t: number,
  receivers: TestUser[],
  pred: (row: Row) => boolean,
): Promise<void> {
  const root = subs[channel].match(/\{\s*(\w+)\(/)![1]!;
  for (const user of receivers) {
    const got = await s(user)[channel].take((d) => {
      const row = d[root] as Row | null;
      return row !== null && pred(row);
    });
    latency(`${label} → ${user.label}`, t, got.at);
  }
  await Promise.all(world.all.map((u) => s(u)[channel].none(() => true, 400)));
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
  console.log(timingSummary("feeds"));
  if (world) await disconnectAll(world);
  await api.stop();
});

const send = (by: TestUser, body: string, extra: Row = {}) =>
  by
    .gql<{ sendChatMessage: { id: string; cursor: string } }>(
      `mutation($input: SendChatMessageInput!) { sendChatMessage(input: $input) { id cursor } }`,
      { input: { campaignId: world.campaignId, body, ...extra } },
    )
    .then((d) => d.sendChatMessage);

describe("chat", () => {
  it("PARTY reaches everyone", async () => {
    const t = Date.now();
    const msg = await send(world.p1, "hello table");
    await expectDelivered(
      "chat PARTY",
      "chat",
      t,
      world.all,
      (r) => r.id === msg.id,
    );
  });

  it("a Player may not post to the Storyteller channel", async () => {
    const err = await world.p1.gqlError(
      `mutation($input: SendChatMessageInput!) { sendChatMessage(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          body: "psst",
          visibility: "STORYTELLER",
        },
      },
    );
    expect(err.code).toBe("FORBIDDEN");
    await Promise.all(world.all.map((u) => s(u).chat.none(() => true, 300)));
  });

  it("STORYTELLER from the Storyteller never reaches players", async () => {
    const t = Date.now();
    const msg = await send(world.storyteller, "GM aside", {
      visibility: "STORYTELLER",
    });
    await expectDelivered(
      "chat STORYTELLER (ST)",
      "chat",
      t,
      [world.owner, world.storyteller],
      (r) => r.id === msg.id,
    );
  });

  it("WHISPER reaches author and recipient only — no Storyteller override", async () => {
    const t = Date.now();
    const msg = await send(world.p1, "just us", {
      visibility: "WHISPER",
      recipientUserIds: [world.p2.id],
    });
    await expectDelivered(
      "chat WHISPER",
      "chat",
      t,
      [world.p1, world.p2],
      (r) => r.id === msg.id,
    );
  });

  it("edits and deletes arrive on the changed channel, to readers only", async () => {
    const whisper = await send(world.p1, "secret plan", {
      visibility: "WHISPER",
      recipientUserIds: [world.p2.id],
    });
    await settle(300);
    world.all.forEach((u) => s(u).chat.drain());

    let t = Date.now();
    await world.p1.gql(
      `mutation($input: EditChatMessageInput!) { editChatMessage(input: $input) { id } }`,
      { input: { messageId: whisper.id, body: "secret plan v2" } },
    );
    await expectDelivered(
      "chat edit (whisper)",
      "chatChanged",
      t,
      [world.p1, world.p2],
      (r) =>
        r.id === whisper.id &&
        r.body === "secret plan v2" &&
        r.editedAt !== null,
    );

    t = Date.now();
    await world.p1.gql(
      `mutation($id: ID!) { deleteChatMessage(messageId: $id) { id } }`,
      {
        id: whisper.id,
      },
    );
    await expectDelivered(
      "chat delete (whisper)",
      "chatChanged",
      t,
      [world.p1, world.p2],
      (r) => r.id === whisper.id && r.deletedAt !== null && r.body === "",
    );

    const party = await send(world.p2, "typo hre");
    await settle(300);
    world.all.forEach((u) => s(u).chat.drain());
    t = Date.now();
    await world.p2.gql(
      `mutation($input: EditChatMessageInput!) { editChatMessage(input: $input) { id } }`,
      { input: { messageId: party.id, body: "typo here" } },
    );
    await expectDelivered(
      "chat edit (party)",
      "chatChanged",
      t,
      world.all,
      (r) => r.id === party.id && r.body === "typo here",
    );

    const err = await world.p1.gqlError(
      `mutation($input: EditChatMessageInput!) { editChatMessage(input: $input) { id } }`,
      { input: { messageId: party.id, body: "not mine" } },
    );
    expect(["FORBIDDEN", "NOT_FOUND"]).toContain(err.code);
  });

  it("a reader who was away catches up exactly what they may read", async () => {
    const page = await world.p2.gql<{
      campaignChatMessages: {
        messages: { id: string; cursor: string }[];
        syncedAt: string;
      };
    }>(
      `query($c: ID!) { campaignChatMessages(campaignId: $c, limit: 50) { messages { id cursor } syncedAt } }`,
      { c: world.campaignId },
    );
    // Cursors order exactly as the server's ORDER BY does (see
    // ChatMessageCursor), whatever order the page itself is in.
    const lastCursor = page.campaignChatMessages.messages
      .map((m) => m.cursor)
      .sort()
      .at(-1)!;
    const syncedAt = page.campaignChatMessages.syncedAt;

    // p2 drops off the socket.
    const p2Streams = s(world.p2);
    await world.p2.disconnect();

    const a = await send(world.p1, "while you were out 1");
    await send(world.storyteller, "GM-only while out", {
      visibility: "STORYTELLER",
    });
    const b = await send(world.owner, "while you were out 2");
    const w = await send(world.p1, "whisper while out", {
      visibility: "WHISPER",
      recipientUserIds: [world.p2.id],
    });
    await world.owner.gql(
      `mutation($input: EditChatMessageInput!) { editChatMessage(input: $input) { id } }`,
      { input: { messageId: b.id, body: "while you were out 2 (edited)" } },
    );

    const since = await world.p2.gql<{
      campaignChatMessagesSince: {
        messages: { id: string }[];
        hasMore: boolean;
      };
    }>(
      `query($c: ID!, $a: String!) { campaignChatMessagesSince(campaignId: $c, after: $a) { messages { id } hasMore } }`,
      { c: world.campaignId, a: lastCursor },
    );
    // The catch-up deliberately backs off SYNC_SKEW_MS (5s) before the
    // cursor, so it may re-deliver messages p2 already holds (the feed merges
    // by id). What matters: every missed message p2 may read is there, in
    // order, and nothing p2 may not read is.
    const caught = since.campaignChatMessagesSince.messages.map((m) => m.id);
    const held = new Set(page.campaignChatMessages.messages.map((m) => m.id));
    expect(caught.filter((id) => !held.has(id))).toEqual([a.id, b.id, w.id]);
    expect(since.campaignChatMessagesSince.hasMore).toBe(false);

    const revisions = await world.p2.gql<{
      campaignChatRevisionsSince: { messages: { id: string; body: string }[] };
    }>(
      `query($c: ID!, $s: String!) { campaignChatRevisionsSince(campaignId: $c, since: $s) { messages { id body } } }`,
      { c: world.campaignId, s: syncedAt },
    );
    expect(revisions.campaignChatRevisionsSince.messages).toContainEqual({
      id: b.id,
      body: "while you were out 2 (edited)",
    });

    // Resubscribe, as the client does on reconnect, and keep going live.
    const fresh = Object.fromEntries(
      Object.entries(subs).map(([key, query]) => [
        key,
        world.p2.subscribe(key, query, { c: world.campaignId }),
      ]),
    ) as Streams;
    streams.set(world.p2, fresh);
    void p2Streams;
    await settle();
    world.all.forEach((u) => s(u).chat.drain());
    world.all.forEach((u) => s(u).chatChanged.drain());
    const t = Date.now();
    const live = await send(world.p1, "back live");
    await expectDelivered(
      "chat after rejoin",
      "chat",
      t,
      world.all,
      (r) => r.id === live.id,
    );
  });

  it("a burst of 30 concurrent messages from three people all arrive, once each, promptly", async () => {
    world.all.forEach((u) => s(u).chat.drain());
    const t = Date.now();
    const sent = await Promise.all(
      [world.p1, world.p2, world.storyteller].flatMap((u) =>
        Array.from({ length: 10 }, (_, i) => send(u, `${u.label} burst ${i}`)),
      ),
    );
    const ids = new Set(sent.map((m) => m.id));
    for (const user of world.all) {
      const stream = s(user).chat;
      const deadline = Date.now() + 3_000;
      while (
        stream.count((d) =>
          ids.has((d.campaignChatMessage as Row | null)?.id as string),
        ) < ids.size &&
        Date.now() < deadline
      ) {
        await settle(25);
      }
      const got = stream.deliveries.filter((d) =>
        ids.has((d.data.campaignChatMessage as Row | null)?.id as string),
      );
      expect(got.length, `${user.label} got every burst message once`).toBe(
        ids.size,
      );
      expect(
        new Set(got.map((d) => (d.data.campaignChatMessage as Row).id)).size,
      ).toBe(ids.size);
      latency(
        `chat burst (last of 30) → ${user.label}`,
        t,
        Math.max(...got.map((d) => d.at)),
      );
      stream.drain();
    }
  });

  it("an Observer reads but cannot post", async () => {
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
    const err = await world.p2.gqlError(
      `mutation($input: SendChatMessageInput!) { sendChatMessage(input: $input) { id } }`,
      { input: { campaignId: world.campaignId, body: "can I?" } },
    );
    expect(err.code).toBe("FORBIDDEN");
    const t = Date.now();
    const msg = await send(world.p1, "observers can read");
    await expectDelivered(
      "chat → observer",
      "chat",
      t,
      world.all,
      (r) => r.id === msg.id,
    );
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
  });
});

describe("dice rolls", () => {
  const roll = (by: TestUser, extra: Row = {}) =>
    by
      .gql<{ rollDice: { id: string } }>(
        `mutation($input: RollDiceInput!) { rollDice(input: $input) { id } }`,
        {
          input: {
            campaignId: world.campaignId,
            groups: [{ sides: 6, count: 2 }],
            ...extra,
          },
        },
      )
      .then((d) => d.rollDice.id);

  it("a campaign roll reaches everyone", async () => {
    const t = Date.now();
    const id = await roll(world.p1);
    await expectDelivered(
      "dice campaign",
      "dice",
      t,
      world.all,
      (r) => r.id === id,
    );
  });

  it("a PRIVATE session's roll reaches its attendees and the Storyteller tier only", async () => {
    const { createSession } = await world.storyteller.gql<{
      createSession: { id: string };
    }>(
      `mutation($input: CreateSessionInput!) { createSession(input: $input) { id } }`,
      { input: { campaignId: world.campaignId, date: "2026-11-13" } },
    );
    const sessionId = createSession.id;
    await world.storyteller.gql(
      `mutation($s: ID!, $u: ID!) { attachSessionAttendee(sessionId: $s, userId: $u) { id } }`,
      { s: sessionId, u: world.p1.id },
    );
    await world.storyteller.gql(
      `mutation($s: ID!) { startSession(id: $s) { id } }`,
      {
        s: sessionId,
      },
    );
    await world.storyteller.gql(
      `mutation($s: ID!) { setSessionVisibility(id: $s, visibility: PRIVATE) { id } }`,
      { s: sessionId },
    );

    let t = Date.now();
    const id = await roll(world.storyteller, { sessionId });
    await expectDelivered(
      "dice PRIVATE session",
      "dice",
      t,
      [world.owner, world.storyteller, world.p1],
      (r) => r.id === id,
    );

    t = Date.now();
    const id2 = await roll(world.p1, { sessionId });
    await expectDelivered(
      "dice PRIVATE session (attendee)",
      "dice",
      t,
      [world.owner, world.storyteller, world.p1],
      (r) => r.id === id2,
    );

    // The non-attendee's history agrees with their live feed.
    const page = await world.p2.gql<{
      campaignDiceRolls: { rolls: { id: string }[] };
    }>(
      `query($c: ID!) { campaignDiceRolls(campaignId: $c) { rolls { id } } }`,
      { c: world.campaignId },
    );
    expect(page.campaignDiceRolls.rolls.map((r) => r.id)).not.toContain(id);
    expect(page.campaignDiceRolls.rolls.map((r) => r.id)).not.toContain(id2);
  });

  // describe() reads the outcome from the dice in the light of the payload, so
  // a Player who could choose either one could record any outcome.
  it("a forged roll is refused and reaches nobody", async () => {
    const lantern = await createWorld(api, { systemId: "lanternfall" });
    try {
      // A Player's skill check must be made for a character they own, at the
      // rating its saved sheet holds — Wits 4 here.
      const { createEntity } = await lantern.storyteller.gql<{
        createEntity: { id: string };
      }>(
        `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
        {
          input: {
            campaignId: lantern.campaignId,
            category: "CHARACTER",
            type: "Lantern Wayfarer",
            name: "Alice",
            isPlayerCharacter: true,
            ownerUserId: lantern.p1.id,
            extensionValues: { wits: 4 },
          },
        },
      );
      const pcId = createEntity.id;
      const SUB = `subscription($c: ID!) { campaignDiceRolled(campaignId: $c) { id } }`;
      const feeds = lantern.all.map((u) =>
        u.subscribe("dice", SUB, { c: lantern.campaignId }),
      );
      await settle();
      const check = {
        attribute: "wits",
        rating: 4,
        difficulty: 12,
        spentLight: false,
      };
      const wellFormed = {
        metadata: check,
        groups: [{ sides: 10, count: 2 }],
        modifier: 4,
      };
      for (const { reason, ...forged } of [
        {
          ...wellFormed,
          reason: "no rating",
          metadata: { ...check, rating: null },
        },
        {
          ...wellFormed,
          reason: "other dice",
          groups: [{ sides: 100, count: 2 }],
        },
        { ...wellFormed, reason: "a bigger modifier", modifier: 40 },
        {
          reason: "a rating that the sheet does not have",
          metadata: { ...check, rating: 9 },
          groups: wellFormed.groups,
          modifier: 9,
        },
      ]) {
        const err = await lantern.p1.gqlError(
          `mutation($input: RollDiceInput!) { rollDice(input: $input) { id } }`,
          {
            input: {
              campaignId: lantern.campaignId,
              entityId: pcId,
              kind: "lanternfall:skillCheck",
              metadataJson: JSON.stringify(forged.metadata),
              groups: forged.groups,
              modifier: forged.modifier,
            },
          },
        );
        expect(err.code, reason).toBe("BAD_USER_INPUT");
      }
      await Promise.all(feeds.map((feed) => feed.none(() => true, 400)));

      // The genuine shape still rolls, for the Player's own character at the
      // value its sheet holds.
      const { rollDice } = await lantern.p1.gql<{ rollDice: { id: string } }>(
        `mutation($input: RollDiceInput!) { rollDice(input: $input) { id } }`,
        {
          input: {
            campaignId: lantern.campaignId,
            entityId: pcId,
            kind: "lanternfall:skillCheck",
            metadataJson: JSON.stringify(wellFormed.metadata),
            groups: wellFormed.groups,
            modifier: wellFormed.modifier,
          },
        },
      );
      expect(rollDice.id).toBeTruthy();
    } finally {
      await disconnectAll(lantern);
    }
  });
});

describe("timers", () => {
  const timer = (mutation: string, id: string, extra = "") =>
    world.storyteller.gql(
      `mutation($id: ID!) { ${mutation}(id: $id${extra}) { id state } }`,
      {
        id,
      },
    );

  it("a hidden timer is Storyteller-tier only; revealing and re-hiding behaves", async () => {
    let t = Date.now();
    const { createCampaignTimer } = await world.storyteller.gql<{
      createCampaignTimer: { id: string };
    }>(
      `mutation($input: CreateCampaignTimerInput!) { createCampaignTimer(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          label: "Ritual",
          mode: "COUNTDOWN",
          durationSeconds: 600,
          visibleToPlayers: false,
        },
      },
    );
    const id = createCampaignTimer.id;
    await expectDelivered(
      "timer create hidden",
      "timers",
      t,
      [world.owner, world.storyteller],
      (r) => r.timerId === id,
    );

    t = Date.now();
    await timer("startCampaignTimer", id);
    await expectDelivered(
      "timer start hidden",
      "timers",
      t,
      [world.owner, world.storyteller],
      (r) => r.timerId === id && (r.timer as Row).state === "RUNNING",
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: UpdateCampaignTimerInput!) { updateCampaignTimer(input: $input) { id } }`,
      { input: { id, visibleToPlayers: true } },
    );
    await expectDelivered(
      "timer reveal",
      "timers",
      t,
      world.all,
      (r) =>
        r.timerId === id &&
        r.kind === "UPDATED" &&
        (r.timer as Row).state === "RUNNING",
    );

    t = Date.now();
    await timer("pauseCampaignTimer", id);
    await expectDelivered(
      "timer pause",
      "timers",
      t,
      world.all,
      (r) => r.timerId === id && (r.timer as Row).state === "PAUSED",
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($input: UpdateCampaignTimerInput!) { updateCampaignTimer(input: $input) { id } }`,
      { input: { id, visibleToPlayers: false } },
    );
    for (const player of [world.p1, world.p2]) {
      const got = await s(player).timers.take((d) => {
        const r = d.campaignTimerChanged as Row | null;
        return r?.timerId === id && r.kind === "DELETED";
      });
      latency(`timer re-hide → ${player.label} (DELETED)`, t, got.at);
      expect((got.data.campaignTimerChanged as Row).timer).toBeNull();
    }
    for (const st of [world.owner, world.storyteller]) {
      await s(st).timers.take(
        (d) => (d.campaignTimerChanged as Row | null)?.kind === "UPDATED",
      );
    }
    await Promise.all(world.all.map((u) => s(u).timers.none(() => true, 400)));
  });

  it("round clock advance is delivered with the round number", async () => {
    const { createCampaignTimer } = await world.storyteller.gql<{
      createCampaignTimer: { id: string };
    }>(
      `mutation($input: CreateCampaignTimerInput!) { createCampaignTimer(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          label: "Turn",
          mode: "ROUND",
          durationSeconds: 30,
          visibleToPlayers: true,
        },
      },
    );
    const id = createCampaignTimer.id;
    await settle(300);
    world.all.forEach((u) => s(u).timers.drain());

    const t = Date.now();
    await world.storyteller.gql(
      `mutation($id: ID!) { advanceCampaignTimerRound(id: $id, round: 3) { id roundNumber } }`,
      { id },
    );
    await expectDelivered(
      "timer advance round",
      "timers",
      t,
      world.all,
      (r) => r.timerId === id && (r.timer as Row).roundNumber === 3,
    );

    const err = await world.p1.gqlError(
      `mutation($id: ID!) { startCampaignTimer(id: $id) { id } }`,
      { id },
    );
    expect(err.code).toBe("FORBIDDEN");
  });
});

describe("soundscape", () => {
  it("every mix change reaches every member as the whole mix", async () => {
    let t = Date.now();
    const { addSoundscapeChannel } = await world.storyteller.gql<{
      addSoundscapeChannel: { channels: { id: string }[] };
    }>(
      `mutation($input: AddSoundscapeChannelInput!) { addSoundscapeChannel(input: $input) { channels { id } } }`,
      {
        input: {
          campaignId: world.campaignId,
          source: "YOUTUBE",
          videoId: "dQw4w9WgXcQ",
          label: "Rain",
        },
      },
    );
    const channelId = addSoundscapeChannel.channels[0]!.id;
    await expectDelivered("soundscape add", "soundscape", t, world.all, (r) =>
      (r.channels as Row[]).some((c) => c.id === channelId),
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($id: ID!) { playSoundscapeChannel(id: $id) { campaignId } }`,
      { id: channelId },
    );
    await expectDelivered("soundscape play", "soundscape", t, world.all, (r) =>
      (r.channels as Row[]).some(
        (c) => c.id === channelId && c.state === "PLAYING",
      ),
    );

    t = Date.now();
    await world.storyteller.gql(
      `mutation($id: ID!) { removeSoundscapeChannel(id: $id) { campaignId } }`,
      { id: channelId },
    );
    await expectDelivered(
      "soundscape remove",
      "soundscape",
      t,
      world.all,
      (r) => (r.channels as Row[]).length === 0,
    );

    const err = await world.p1.gqlError(
      `mutation($c: ID!) { clearSoundscape(campaignId: $c) { campaignId } }`,
      { c: world.campaignId },
    );
    expect(err.code).toBe("FORBIDDEN");
  });
});

describe("plugin state — Lanternfall combat encounter", () => {
  let lantern: World;

  afterAll(async () => {
    if (lantern) await disconnectAll(lantern);
  });

  it("delivers every change, redacted per viewer", async () => {
    lantern = await createWorld(api, { systemId: "lanternfall" });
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
    const thug = await npc("Thug", "PUBLIC");
    const horror = await npc("Lurking Horror", "STORYTELLER");

    const SUB = `subscription($c: ID!) { pluginStateChanged(campaignId: $c, pluginId: "lanternfall", key: "combatEncounter") { state } }`;
    const combat = new Map(
      lantern.all.map((u) => [
        u,
        u.subscribe("combat", SUB, { c: lantern.campaignId }),
      ]),
    );
    await settle();

    const mutate = (method: string, args: Row) =>
      lantern.storyteller.gql(
        `mutation($c: ID!, $m: String!, $a: String!) { mutatePluginState(campaignId: $c, pluginId: "lanternfall", key: "combatEncounter", method: $m, argsJson: $a) { state } }`,
        { c: lantern.campaignId, m: method, a: JSON.stringify(args) },
      );

    const ids = (state: string | null) =>
      state === null
        ? null
        : (
            JSON.parse(state) as { participants: { entityId: string }[] }
          ).participants.map((p) => p.entityId);

    let t = Date.now();
    await mutate("start", {
      spawns: [
        { entityId: thug, entityType: "Lantern NPC", name: "Thug", count: 1 },
        {
          entityId: horror,
          entityType: "Lantern NPC",
          name: "Lurking Horror",
          count: 1,
        },
      ],
    });
    for (const user of lantern.all) {
      const got = await combat
        .get(user)!
        .take((d) => d.pluginStateChanged !== null);
      latency(`combat start → ${user.label}`, t, got.at);
      const seen = ids(
        (got.data.pluginStateChanged as { state: string | null }).state,
      );
      if (user === lantern.owner || user === lantern.storyteller) {
        expect(seen?.sort()).toEqual([thug, horror].sort());
      } else {
        expect(seen, `${user.label} sees the hidden combatant`).toEqual([thug]);
        expect(
          (got.data.pluginStateChanged as { state: string }).state,
        ).not.toContain(horror);
      }
    }

    // A player's read agrees with their live view.
    const read = await lantern.p1.gql<{ pluginState: { state: string } }>(
      `query($c: ID!) { pluginState(campaignId: $c, pluginId: "lanternfall", key: "combatEncounter") { state } }`,
      { c: lantern.campaignId },
    );
    expect(ids(read.pluginState.state)).toEqual([thug]);

    t = Date.now();
    await mutate("advanceTurn", {});
    for (const user of lantern.all) {
      const got = await combat
        .get(user)!
        .take((d) => d.pluginStateChanged !== null);
      latency(`combat advance → ${user.label}`, t, got.at);
      expect(
        (got.data.pluginStateChanged as { state: string }).state.includes(
          horror,
        ),
      ).toBe(user === lantern.owner || user === lantern.storyteller);
    }

    const err = await lantern.p1.gqlError(
      `mutation($c: ID!) { mutatePluginState(campaignId: $c, pluginId: "lanternfall", key: "combatEncounter", method: "end", argsJson: "{}") { state } }`,
      { c: lantern.campaignId },
    );
    expect(err.code).toBe("FORBIDDEN");

    t = Date.now();
    await mutate("end", {});
    for (const user of lantern.all) {
      const got = await combat.get(user)!.take();
      latency(`combat end → ${user.label}`, t, got.at);
      expect(
        (got.data.pluginStateChanged as { state: string | null }).state,
      ).toBeNull();
    }
    for (const stream of combat.values()) {
      await stream.none(() => true, 300);
    }
  });
});
