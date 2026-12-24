/**
 * Scenarios 5, 6 and 8 — what happens to live streams when the world around
 * them changes: membership and role changes mid-stream, the API process dying
 * and coming back, subscription slots surviving thousands of open/close cycles,
 * and a session revoked elsewhere closing the socket with 4403 — at once, on
 * an idle socket, not when the stream next has something to deliver.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";

import { ApiServer } from "./harness/servers";
import { E2E_PORT_A } from "./harness/env";
import { createWorld, disconnectAll, type World } from "./harness/world";
import { gqlAt, settle, type Stream, type TestUser } from "./harness/client";
import { latency, timingSummary } from "./harness/timing";

const api = new ApiServer(E2E_PORT_A, "memory");
let world: World;

type Row = Record<string, unknown>;

const CHAT = `subscription($c: ID!) { campaignChatMessage(campaignId: $c) { id body visibility } }`;
const PINGS = `subscription($c: ID!) { campaignDataChanged(campaignId: $c) { resource action id } }`;

const chat = new Map<TestUser, Stream<Row>>();
const pings = new Map<TestUser, Stream<Row>>();

function subscribeAll(users: TestUser[]) {
  for (const user of users) {
    chat.set(user, user.subscribe("chat", CHAT, { c: world.campaignId }));
    pings.set(user, user.subscribe("pings", PINGS, { c: world.campaignId }));
  }
}

const send = (by: TestUser, body: string, extra: Row = {}) =>
  by
    .gql<{ sendChatMessage: { id: string } }>(
      `mutation($input: SendChatMessageInput!) { sendChatMessage(input: $input) { id } }`,
      { input: { campaignId: world.campaignId, body, ...extra } },
    )
    .then((d) => d.sendChatMessage.id);

const setRole = (userId: string, role: string) =>
  world.owner.gql(
    `mutation($input: UpdateCampaignMemberRoleInput!) { updateCampaignMemberRole(input: $input) { role } }`,
    { input: { campaignId: world.campaignId, userId, role } },
  );

const hiddenEntity = (name: string) =>
  world.owner
    .gql<{ createEntity: { id: string } }>(
      `mutation($input: CreateEntityInput!) { createEntity(input: $input) { id } }`,
      {
        input: {
          campaignId: world.campaignId,
          type: "NPC",
          category: "CHARACTER",
          name,
          visibility: "STORYTELLER",
        },
      },
    )
    .then((d) => d.createEntity.id);

async function receives(user: TestUser, id: string, t: number, label: string) {
  const got = await chat
    .get(user)!
    .take((d) => (d.campaignChatMessage as Row | null)?.id === id);
  latency(`${label} → ${user.label}`, t, got.at);
}

/** Resolves when `stream` was ended by the server with CAMPAIGN_ACCESS_ENDED. */
async function endedWith(stream: Stream<Row>, reason: string) {
  await waitFor(
    () =>
      stream.completed &&
      JSON.stringify(stream.errors).includes("CAMPAIGN_ACCESS_ENDED") &&
      JSON.stringify(stream.errors).includes(reason),
    2_000,
    `${stream.label} to end with ${reason}`,
  );
  return Date.now();
}

async function waitFor(cond: () => boolean, timeoutMs: number, what: string) {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

beforeAll(async () => {
  await api.start();
  world = await createWorld(api);
  subscribeAll(world.all);
  await settle();
});

afterAll(async () => {
  console.log(timingSummary("lifecycle"));
  if (world) await disconnectAll(world);
  await api.stop();
});

describe("scenario 5 — membership changes mid-stream", () => {
  it("a demoted Storyteller stops getting Storyteller-only messages and ids at once", async () => {
    await setRole(world.storyteller.id, "PLAYER");
    await settle(200);
    world.all.forEach((u) => {
      chat.get(u)!.drain();
      pings.get(u)!.drain();
    });

    let t = Date.now();
    const aside = await send(world.owner, "owner aside", {
      visibility: "STORYTELLER",
    });
    await receives(world.owner, aside, t, "ST chat after demotion");
    await chat.get(world.storyteller)!.none(() => true, 500);

    t = Date.now();
    const secret = await hiddenEntity("Demotion Secret");
    const ping = await pings
      .get(world.storyteller)!
      .take(
        (d) => (d.campaignDataChanged as Row | null)?.resource === "ENTITY",
      );
    latency("hidden ping after demotion", t, ping.at);
    expect((ping.data.campaignDataChanged as Row).id).toBeNull();
    void secret;
  });

  it("a promoted player starts getting them at once", async () => {
    await setRole(world.p1.id, "CO_STORYTELLER");
    await settle(200);
    world.all.forEach((u) => {
      chat.get(u)!.drain();
      pings.get(u)!.drain();
    });

    let t = Date.now();
    const aside = await send(world.owner, "welcome to the screen", {
      visibility: "STORYTELLER",
    });
    await receives(world.p1, aside, t, "ST chat after promotion");

    t = Date.now();
    const secret = await hiddenEntity("Promotion Secret");
    const ping = await pings
      .get(world.p1)!
      .take(
        (d) => (d.campaignDataChanged as Row | null)?.resource === "ENTITY",
      );
    latency("hidden ping after promotion", t, ping.at);
    expect((ping.data.campaignDataChanged as Row).id).toBe(secret);

    await setRole(world.p1.id, "PLAYER");
    await setRole(world.storyteller.id, "STORYTELLER");
  });

  it("a removed member's streams end at once with a reason, and they cannot resubscribe", async () => {
    const pushedEntity = world.p2.subscribe(
      "entity-push",
      `subscription($c: ID!) { entityWindowForceOpened(campaignId: $c) { id name } }`,
      { c: world.campaignId },
    );
    const pushedView = world.p2.subscribe(
      "viewport-push",
      `subscription($c: ID!) { forceSyncViewport(campaignId: $c) { mapId } }`,
      { c: world.campaignId },
    );
    await settle();
    const removedAt = Date.now();
    await world.owner.gql(
      `mutation($c: ID!, $u: ID!) { removeCampaignMember(campaignId: $c, userId: $u) }`,
      { c: world.campaignId, u: world.p2.id },
    );
    // Nothing else happens at the table: the removal alone ends every one of
    // p2's streams on this campaign, each with a final result saying why, so
    // an open desktop can say so instead of going quiet.
    for (const stream of [
      chat.get(world.p2)!,
      pings.get(world.p2)!,
      pushedEntity,
      pushedView,
    ]) {
      latency(
        `removal ends ${stream.label}`,
        removedAt,
        await endedWith(stream, "REMOVED"),
      );
    }
    // The rest of the table is untouched.
    for (const user of [world.owner, world.storyteller, world.p1]) {
      expect(chat.get(user)!.completed, user.label).toBe(false);
      expect(chat.get(user)!.errors, user.label).toEqual([]);
    }
    await settle(200);
    world.all.forEach((u) => {
      chat.get(u)!.drain();
      pings.get(u)!.drain();
    });

    const t = Date.now();
    const msg = await send(world.p1, "is p2 still here?");
    await receives(world.p1, msg, t, "chat after removal");
    await hiddenEntity("After Removal");
    await Promise.all([
      chat.get(world.p2)!.none(() => true, 600),
      pings.get(world.p2)!.none(() => true, 0),
    ]);

    // Pushes explicitly addressed to the ex-member's user id, on streams they
    // opened while still a member, go nowhere.
    const secret = await hiddenEntity("Pushed To Ex-member");
    await world.owner
      .gql(
        `mutation($input: ForceOpenEntityWindowInput!) { forceOpenEntityWindow(input: $input) }`,
        {
          input: {
            campaignId: world.campaignId,
            entityId: secret,
            target: { allPlayers: false, userIds: [world.p2.id] },
          },
        },
      )
      .catch(() => null);
    const { createMap } = await world.owner.gql<{ createMap: { id: string } }>(
      `mutation($c: ID!) { createMap(campaignId: $c, name: "Ex", visibility: PUBLIC) { id } }`,
      { c: world.campaignId },
    );
    await world.owner
      .gql(
        `mutation($input: ForceSyncViewportInput!) { forceSyncViewport(input: $input) }`,
        {
          input: {
            campaignId: world.campaignId,
            mapId: createMap.id,
            center: { lat: 0, lng: 0 },
            zoom: 2,
            target: { allPlayers: false, userIds: [world.p2.id] },
          },
        },
      )
      .catch(() => null);
    await Promise.all([
      pushedEntity.none(() => true, 600),
      pushedView.none(() => true, 0),
    ]);
    pushedEntity.unsubscribe();
    pushedView.unsubscribe();

    const again = world.p2.subscribe("chat-again", CHAT, {
      c: world.campaignId,
    });
    await settle(400);
    expect(again.errors.length).toBeGreaterThan(0);
    again.unsubscribe();

    const { prisma } = await import("./harness/world");
    await prisma.campaignMember.create({
      data: {
        campaignId: world.campaignId,
        userId: world.p2.id,
        role: "PLAYER",
      },
    });
    // The ended streams stay ended; a re-added member subscribes afresh, as
    // their desktop does when they open the campaign again.
    chat.set(
      world.p2,
      world.p2.subscribe("chat", CHAT, { c: world.campaignId }),
    );
    pings.set(
      world.p2,
      world.p2.subscribe("pings", PINGS, { c: world.campaignId }),
    );
    await settle();
    const t2 = Date.now();
    const back = await send(world.p1, "welcome back");
    await receives(world.p2, back, t2, "chat after re-add");
  });
});

describe("scenario 6 — the API process dies and comes back", () => {
  for (const mode of ["graceful (SIGTERM)", "abrupt (SIGKILL)"] as const) {
    it(`${mode}: every client reconnects, resubscribes, and gets each event exactly once`, async () => {
      const before = new Map(world.all.map((u) => [u, u.connectedCount]));
      world.all.forEach((u) => chat.get(u)!.drain());

      const down = Date.now();
      if (mode === "graceful (SIGTERM)") await api.stop();
      else await api.kill();
      await api.start();
      const up = Date.now();

      await waitFor(
        () => world.all.every((u) => u.connectedCount > before.get(u)!),
        10_000,
        "every client to reconnect",
      );
      const reconnected = Date.now();
      console.log(
        `[timing] ${mode}: restart ${up - down}ms, all clients back ${reconnected - up}ms after ready`,
      );
      expect(reconnected - up).toBeLessThan(3_000);
      await settle();

      const t = Date.now();
      const id = await send(world.p1, `after ${mode}`);
      for (const user of world.all) {
        await receives(user, id, t, `chat after ${mode}`);
      }
      await settle(500);
      for (const user of world.all) {
        expect(
          chat
            .get(user)!
            .count((d) => (d.campaignChatMessage as Row | null)?.id === id),
          `${user.label} got the message once`,
        ).toBe(1);
        expect(chat.get(user)!.errors).toEqual([]);
      }
    });
  }
});

describe("scenario 6 — subscription slots do not leak", () => {
  it("150 subscribe/unsubscribe cycles on one socket leave the cap intact", async () => {
    for (let i = 0; i < 150; i += 1) {
      const stream = world.p1.subscribe(`cycle-${i}`, CHAT, {
        c: world.campaignId,
      });
      if (i % 10 === 0) await settle(20);
      stream.unsubscribe();
    }
    await settle(500);
    const probe = world.p1.subscribe("probe", CHAT, { c: world.campaignId });
    await settle();
    const t = Date.now();
    const id = await send(world.owner, "probe after cycles");
    const got = await probe.take(
      (d) => (d.campaignChatMessage as Row | null)?.id === id,
    );
    latency("probe after 150 cycles", t, got.at);
    expect(probe.errors).toEqual([]);
    probe.unsubscribe();
  });

  it("70 sockets that vanish without a goodbye give their slots back", async () => {
    const init = JSON.stringify({ type: "connection_init" });
    for (let i = 0; i < 70; i += 1) {
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(api.wsUrl, "graphql-transport-ws", {
          headers: { authorization: `Bearer ${world.p2.token}` },
        });
        ws.on("error", reject);
        ws.on("open", () => ws.send(init));
        ws.on("message", (raw) => {
          const message = JSON.parse(raw.toString()) as { type: string };
          if (message.type === "connection_ack") {
            ws.send(
              JSON.stringify({
                id: "1",
                type: "subscribe",
                payload: { query: CHAT, variables: { c: world.campaignId } },
              }),
            );
            setTimeout(() => {
              ws.terminate();
              resolve();
            }, 30);
          }
        });
      });
    }
    await settle(800);

    // A fresh socket for p2, so this is not riding the long-lived one.
    await world.p2.disconnect();
    const fresh = world.p2.subscribe("fresh", CHAT, { c: world.campaignId });
    chat.set(world.p2, fresh);
    pings.set(
      world.p2,
      world.p2.subscribe("pings", PINGS, { c: world.campaignId }),
    );
    await settle();
    const t = Date.now();
    const id = await send(world.owner, "probe after vanished sockets");
    const got = await fresh.take(
      (d) => (d.campaignChatMessage as Row | null)?.id === id,
    );
    latency("probe after 70 vanished sockets", t, got.at);
    expect(fresh.errors).toEqual([]);
  });

  it("the cap itself still holds: the 61st concurrent subscription is refused", async () => {
    const extra = await import("./harness/world").then((m) =>
      m.createUser("Capped", api),
    );
    const { prisma } = await import("./harness/world");
    await prisma.campaignMember.create({
      data: { campaignId: world.campaignId, userId: extra.id, role: "PLAYER" },
    });
    const streams = Array.from({ length: 61 }, (_, i) =>
      extra.subscribe(`cap-${i}`, CHAT, { c: world.campaignId }),
    );
    await settle(1_500);
    const refused = streams.filter((s) => s.errors.length > 0);
    expect(refused.length).toBe(1);
    expect(JSON.stringify(refused[0]!.errors)).toContain("TOO_MANY_REQUESTS");
    streams.forEach((s) => s.unsubscribe());
    await settle(500);
    const again = extra.subscribe("after-cap", CHAT, { c: world.campaignId });
    await settle();
    const id = await send(world.owner, "after cap");
    await again.take((d) => (d.campaignChatMessage as Row | null)?.id === id);
    await extra.disconnect();
  });
});

describe("scenario 8 — a session revoked elsewhere closes the socket with 4403", () => {
  async function revokeAndExpect4403(
    user: TestUser,
    revoke: () => Promise<void>,
  ) {
    const closesBefore = user.closes.length;
    const othersBefore = new Map(
      world.all.filter((u) => u !== user).map((u) => [u, u.closes.length]),
    );
    const t = Date.now();
    await revoke();

    // At once, on an idle socket: nothing is sent to nudge the stream.
    await waitFor(
      () => user.closes.slice(closesBefore).some((c) => c.code === 4403),
      2_000,
      `${user.label}'s 4403`,
    );
    const close = user.closes.slice(closesBefore).find((c) => c.code === 4403)!;
    latency(`4403 close → ${user.label}`, t, close.at);
    // Only the revoked user's socket: everyone else's stayed open.
    for (const [other, before] of othersBefore) {
      expect(other.closes.length, `${other.label} untouched`).toBe(before);
    }

    // The client retries (4403 is non-fatal); its stale credential is now
    // refused at subscribe, so nothing more is delivered on it.
    await settle(1_000);
    chat.get(user)!.drain();
    await send(world.owner, "after revocation");
    await chat.get(user)!.none(() => true, 500);
  }

  it("logout on another device", async () => {
    const other = await gqlAt<{ login: { token: string } }>(
      api,
      null,
      `mutation($input: LoginInput!) { login(input: $input) { token } }`,
      { input: { email: world.p1.email, password: world.p1.password } },
    );
    // JWT iat has one-second resolution and revocation is "issued strictly
    // before", so let the clock tick past the socket's token first.
    await settle(1_100);
    await revokeAndExpect4403(world.p1, async () => {
      await gqlAt(api, other.login.token, `mutation { logout }`);
    });
  });

  it("a password change", async () => {
    await settle(1_100);
    await revokeAndExpect4403(world.storyteller, async () => {
      // A second session for the same account changes the password; its own
      // response re-issues a token, every other session ends.
      const other = await gqlAt<{ login: { token: string } }>(
        api,
        null,
        `mutation($input: LoginInput!) { login(input: $input) { token } }`,
        {
          input: {
            email: world.storyteller.email,
            password: world.storyteller.password,
          },
        },
      );
      await settle(1_100);
      await gqlAt(
        api,
        other.login.token,
        `mutation($input: ChangePasswordInput!) { changePassword(input: $input) { token } }`,
        {
          input: {
            currentPassword: world.storyteller.password,
            newPassword: "e2e-new-password-long-enough-2",
          },
        },
      );
    });
  });

  it("a ban by a SysAdmin", async () => {
    const { createUser, prisma } = await import("./harness/world");
    const admin = await createUser("Admin", api);
    await prisma.user.update({
      where: { id: admin.id },
      data: { role: "SYSADMIN" },
    });
    await revokeAndExpect4403(world.p2, async () => {
      await admin.gql(`mutation($u: ID!) { banUser(userId: $u) { id } }`, {
        u: world.p2.id,
      });
    });
    await admin.gql(`mutation($u: ID!) { unbanUser(userId: $u) { id } }`, {
      u: world.p2.id,
    });
  });

  it("an API token revoked while its subscription is open", async () => {
    // p1's session was revoked above; sign in again to mint the token.
    await settle(1_100);
    await world.p1.login();
    const { createApiToken } = await world.p1.gql<{
      createApiToken: { token: string; apiToken: { id: string } };
    }>(
      `mutation($input: CreateApiTokenInput!) { createApiToken(input: $input) { token apiToken { id } } }`,
      {
        input: {
          name: "e2e assistant",
          currentPassword: world.p1.password,
          campaignIds: [world.campaignId],
        },
      },
    );
    const { TestUser } = await import("./harness/client");
    const bot = new TestUser(
      "P1-token",
      world.p1.email,
      world.p1.password,
      world.p1.id,
      api,
    );
    bot.token = createApiToken.token;
    const stream = bot.subscribe("chat", CHAT, { c: world.campaignId });
    await settle();
    let t = Date.now();
    const first = await send(world.owner, "token can hear this");
    const got = await stream.take(
      (d) => (d.campaignChatMessage as Row | null)?.id === first,
    );
    latency("chat → API-token subscriber", t, got.at);

    const p1ClosesBefore = world.p1.closes.length;
    t = Date.now();
    await world.p1.gql(`mutation($id: ID!) { revokeApiToken(id: $id) }`, {
      id: createApiToken.apiToken.id,
    });
    // Immediately, with nothing sent: the token's socket closes...
    await waitFor(
      () => bot.closes.some((c) => c.code === 4403),
      2_000,
      "token 4403",
    );
    latency(
      "4403 close → API-token subscriber",
      t,
      bot.closes.find((c) => c.code === 4403)!.at,
    );
    // ...and the owner's browser session, re-checked by the same event, does
    // not: its credential is not that token.
    await settle(300);
    expect(world.p1.closes.length).toBe(p1ClosesBefore);
    await settle(800);
    stream.drain();
    await send(world.owner, "still not");
    await stream.none(() => true, 500);
    await bot.disconnect();
  });

  // RFC 6749 §4.1.2: a spent authorization code presented again means it
  // leaked, so the token it bought is revoked. The token's live sockets must
  // close then too — the service revokes on its own, with no resolver around
  // it to publish, which is how this one used to be missed.
  it("an OAuth token whose authorization code is replayed", async () => {
    const origin = new URL(api.httpUrl).origin;
    const redirectUri = "http://127.0.0.1:9/callback";
    const registered = (await (
      await fetch(`${origin}/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "e2e replay client",
          redirect_uris: [redirectUri],
        }),
      })
    ).json()) as { client_id: string };

    const { createHash, randomBytes } = await import("node:crypto");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const { approveOAuthAuthorization } = await world.p1.gql<{
      approveOAuthAuthorization: string;
    }>(
      `mutation($input: ApproveOAuthAuthorizationInput!) { approveOAuthAuthorization(input: $input) }`,
      {
        input: {
          clientId: registered.client_id,
          redirectUri,
          codeChallenge: challenge,
          codeChallengeMethod: "S256",
          scope: "READ_ONLY",
          campaignIds: [world.campaignId],
          currentPassword: world.p1.password,
        },
      },
    );
    const code = new URL(approveOAuthAuthorization).searchParams.get("code")!;
    const exchange = (codeVerifier: string) =>
      fetch(`${origin}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: registered.client_id,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        }).toString(),
      });
    const first = await exchange(verifier);
    expect(first.status).toBe(200);
    const { access_token } = (await first.json()) as { access_token: string };

    const { TestUser } = await import("./harness/client");
    const bot = new TestUser(
      "P1-oauth",
      world.p1.email,
      world.p1.password,
      world.p1.id,
      api,
    );
    bot.token = access_token;
    const stream = bot.subscribe("chat", CHAT, { c: world.campaignId });
    await settle();
    const heard = await send(world.owner, "oauth token can hear this");
    await stream.take(
      (d) => (d.campaignChatMessage as Row | null)?.id === heard,
    );

    const p1ClosesBefore = world.p1.closes.length;
    const t = Date.now();
    // The replay itself fails PKCE — the usual shape of an interception.
    const replay = await exchange("not-the-verifier");
    expect(replay.status).toBe(400);
    await waitFor(
      () => bot.closes.some((c) => c.code === 4403),
      2_000,
      "replayed OAuth token 4403",
    );
    latency(
      "code replay → 4403 on its token's socket",
      t,
      bot.closes.find((c) => c.code === 4403)!.at,
    );
    await settle(300);
    expect(world.p1.closes.length).toBe(p1ClosesBefore);
    await bot.disconnect();
  });
});
