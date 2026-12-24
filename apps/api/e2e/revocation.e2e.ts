/**
 * Scenario 9 — revocation takes effect *now*, on every instance, on an idle
 * socket, and a transient server failure never sends a fatal close code.
 *
 * Two API instances on PUBSUB_DRIVER=postgres. The actors who revoke (an
 * Owner, a SysAdmin, the user on another device) talk to instance A; the
 * sockets that must react live on instance B, so every revocation below
 * crossed Postgres LISTEN/NOTIFY before it could close anything. Nothing is
 * published to the campaign in between — the old behaviour only noticed a
 * revocation when a stream next had something to deliver, so a quiet table
 * kept a dead credential's socket open indefinitely.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";

import { ApiServer } from "./harness/servers";
import { E2E_PORT_A, E2E_PORT_B } from "./harness/env";
import {
  createUser,
  createWorld,
  disconnectAll,
  prisma,
  type World,
} from "./harness/world";
import { gqlAt, settle, type Stream, type TestUser } from "./harness/client";
import { latency, timingSummary } from "./harness/timing";

const a = new ApiServer(E2E_PORT_A, "postgres", "api:A");
const b = new ApiServer(E2E_PORT_B, "postgres", "api:B");
let world: World;

type Row = Record<string, unknown>;

const CHAT = `subscription($c: ID!) { campaignChatMessage(campaignId: $c) { id } }`;
const PINGS = `subscription($c: ID!) { campaignDataChanged(campaignId: $c) { resource } }`;
const TIMERS = `subscription($c: ID!) { campaignTimerChanged(campaignId: $c) { kind } }`;

async function waitFor(cond: () => boolean, timeoutMs: number, what: string) {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function endedWith(stream: Stream<Row>, reason: string) {
  await waitFor(
    () =>
      stream.completed &&
      JSON.stringify(stream.errors).includes("CAMPAIGN_ACCESS_ENDED") &&
      JSON.stringify(stream.errors).includes(`"reason":"${reason}"`),
    3_000,
    `${stream.label} to end with ${reason}`,
  );
  return Date.now();
}

/** Every user's socket lives on B; their mutations go to A. */
function onB(user: TestUser) {
  return {
    chat: user.subscribe("chat", CHAT, { c: world.campaignId }, b),
    pings: user.subscribe("pings", PINGS, { c: world.campaignId }, b),
  };
}

const closesOn4403 = (user: TestUser, from: number) =>
  user.closes.slice(from).find((c) => c.code === 4403);

beforeAll(async () => {
  await Promise.all([a.start(), b.start()]);
  world = await createWorld(a);
});

afterAll(async () => {
  console.log(timingSummary("revocation"));
  if (world) await disconnectAll(world);
  await Promise.all([a.stop(), b.stop()]);
});

describe("scenario 9 — immediate revocation across instances", () => {
  it("a logout on another device closes the idle socket on the other instance with 4403", async () => {
    onB(world.p1);
    onB(world.p2);
    await settle(800);
    const p1Before = world.p1.closes.length;
    const p2Before = world.p2.closes.length;

    const other = await gqlAt<{ login: { token: string } }>(
      a,
      null,
      `mutation($input: LoginInput!) { login(input: $input) { token } }`,
      { input: { email: world.p1.email, password: world.p1.password } },
    );
    // JWT iat has one-second resolution; let it tick past the socket's token.
    await settle(1_100);

    const t = Date.now();
    await gqlAt(a, other.login.token, `mutation { logout }`);
    await waitFor(
      () => closesOn4403(world.p1, p1Before) !== undefined,
      3_000,
      "p1's 4403",
    );
    latency("logout on A → 4403 on B", t, closesOn4403(world.p1, p1Before)!.at);

    // Keyed by user: p2, on the same instance, was not even re-checked into
    // a close.
    await settle(300);
    expect(world.p2.closes.length).toBe(p2Before);
    await world.p1.disconnect(b);
    await world.p1.login(a);
  });

  it("a ban closes it too", async () => {
    const admin = await createUser("Admin", a);
    await prisma.user.update({
      where: { id: admin.id },
      data: { role: "SYSADMIN" },
    });
    onB(world.p2);
    await settle(800);
    const before = world.p2.closes.length;

    const t = Date.now();
    await admin.gql(`mutation($u: ID!) { banUser(userId: $u) { id } }`, {
      u: world.p2.id,
    });
    await waitFor(
      () => closesOn4403(world.p2, before) !== undefined,
      3_000,
      "p2's 4403",
    );
    latency("ban on A → 4403 on B", t, closesOn4403(world.p2, before)!.at);

    await admin.gql(`mutation($u: ID!) { unbanUser(userId: $u) { id } }`, {
      u: world.p2.id,
    });
    await world.p2.disconnect(b);
    await world.p2.login(a);
  });

  it("a removed member's streams on the other instance end with REMOVED, nobody else's", async () => {
    const p1 = onB(world.p1);
    const p2 = onB(world.p2);
    const ownerChat = world.owner.subscribe(
      "chat",
      CHAT,
      { c: world.campaignId },
      b,
    );
    await settle(800);

    const t = Date.now();
    await world.owner.gql(
      `mutation($c: ID!, $u: ID!) { removeCampaignMember(campaignId: $c, userId: $u) }`,
      { c: world.campaignId, u: world.p2.id },
      a,
    );
    latency(
      "removal on A → p2 chat on B",
      t,
      await endedWith(p2.chat, "REMOVED"),
    );
    latency(
      "removal on A → p2 pings on B",
      t,
      await endedWith(p2.pings, "REMOVED"),
    );

    await settle(300);
    for (const stream of [p1.chat, p1.pings, ownerChat]) {
      expect(stream.completed, stream.label).toBe(false);
      expect(stream.errors, stream.label).toEqual([]);
    }

    // The socket itself stays up: only that campaign's operations ended.
    const before = world.p2.closes.length;
    await settle(200);
    expect(world.p2.closes.length).toBe(before);

    await prisma.campaignMember.create({
      data: {
        campaignId: world.campaignId,
        userId: world.p2.id,
        role: "PLAYER",
      },
    });
    ownerChat.unsubscribe();
  });

  it("leaving from another tab ends that tab's streams with LEFT", async () => {
    const p2 = onB(world.p2);
    await settle(800);
    const t = Date.now();
    await world.p2.gql(
      `mutation($c: ID!) { leaveCampaign(campaignId: $c) }`,
      { c: world.campaignId },
      a,
    );
    latency("leave on A → p2 chat on B", t, await endedWith(p2.chat, "LEFT"));
    await prisma.campaignMember.create({
      data: {
        campaignId: world.campaignId,
        userId: world.p2.id,
        role: "PLAYER",
      },
    });
  });

  it("archiving the campaign ends every member's streams on it with ARCHIVED", async () => {
    const extra = await createWorld(a);
    const streams = extra.all.map((user) => ({
      user,
      chat: user.subscribe("archive-chat", CHAT, { c: extra.campaignId }, b),
      timers: user.subscribe(
        "archive-timers",
        TIMERS,
        { c: extra.campaignId },
        b,
      ),
    }));
    // A stream on a different campaign must survive.
    const elsewhere = world.p1.subscribe(
      "elsewhere",
      CHAT,
      { c: world.campaignId },
      b,
    );
    await settle(800);

    const t = Date.now();
    await extra.owner.gql(`mutation($id: ID!) { archiveCampaign(id: $id) }`, {
      id: extra.campaignId,
    });
    for (const { user, chat, timers } of streams) {
      latency(
        `archive → ${user.label} chat`,
        t,
        await endedWith(chat, "ARCHIVED"),
      );
      await endedWith(timers, "ARCHIVED");
    }
    await settle(300);
    expect(elsewhere.completed).toBe(false);
    expect(elsewhere.errors).toEqual([]);
    elsewhere.unsubscribe();
    await disconnectAll(extra);
  });
});

describe("scenario 9 — a broken operation never closes the socket with a fatal code", () => {
  it("a subscription that does not parse fails alone; the socket and its siblings live on", async () => {
    const chat = world.owner.subscribe(
      "sibling",
      CHAT,
      { c: world.campaignId },
      b,
    );
    await settle(500);

    // A raw socket, so the bad frame is exactly what a buggy client sends.
    const ws = new WebSocket(b.wsUrl, "graphql-transport-ws", {
      headers: { authorization: `Bearer ${world.owner.token}` },
    });
    const messages: { id?: string; type: string }[] = [];
    let closeCode: number | null = null;
    ws.on("message", (raw) => messages.push(JSON.parse(String(raw))));
    ws.on("close", (code) => {
      closeCode = code;
    });
    await new Promise<void>((resolve) => ws.once("open", () => resolve()));
    ws.send(JSON.stringify({ type: "connection_init" }));
    await waitFor(
      () => messages.some((m) => m.type === "connection_ack"),
      2_000,
      "ack",
    );
    ws.send(
      JSON.stringify({
        id: "good",
        type: "subscribe",
        payload: { query: CHAT, variables: { c: world.campaignId } },
      }),
    );
    ws.send(
      JSON.stringify({
        id: "bad",
        type: "subscribe",
        payload: { query: "subscription { campaignChatMessage(" },
      }),
    );
    await waitFor(
      () => messages.some((m) => m.id === "bad" && m.type === "error"),
      2_000,
      "the bad operation's error",
    );
    // Before: graphql-ws answered the parse throw with 4500 — fatal to the
    // browser client — taking every other subscription on the socket with it.
    expect(closeCode).toBeNull();
    await settle(300);

    const { sendChatMessage } = await world.p1.gql<{
      sendChatMessage: { id: string };
    }>(
      `mutation($input: SendChatMessageInput!) { sendChatMessage(input: $input) { id } }`,
      { input: { campaignId: world.campaignId, body: "still live" } },
      a,
    );
    await waitFor(
      () =>
        messages.some(
          (m) =>
            m.id === "good" &&
            m.type === "next" &&
            JSON.stringify(m).includes(sendChatMessage.id),
        ),
      2_000,
      "the sibling on the raw socket to deliver",
    );
    await chat.take(
      (d) => (d.campaignChatMessage as Row | null)?.id === sendChatMessage.id,
    );
    expect(closeCode).toBeNull();
    ws.close();
    chat.unsubscribe();
  });
});
