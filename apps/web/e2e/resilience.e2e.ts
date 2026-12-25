/**
 * Scenario 6 — resilience. The API restarts mid-session, and separately a
 * Player's browser drops offline; in both cases the tray says so, recovers on
 * its own, and whatever changed meanwhile is on screen afterwards without a
 * manual reload.
 *
 * The pub/sub has no replay, so these are exactly the cases where an event is
 * lost and only the client's catch-up path (reconnect -> re-read) saves the
 * screen from going stale.
 */
import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";

import {
  addMember,
  admin,
  createCampaign,
  gqlAs,
  registerUser,
  unique,
  type Account,
  type Gql,
} from "./harness/api";
import {
  openWindow,
  realErrors,
  record,
  shot,
  sit,
  windowNamed,
  type Seat,
} from "./harness/fixtures";
import { CONTROL_URL } from "./harness/stack";

test.describe.configure({ mode: "serial" });

let st: Account;
let p1: Account;
let campaignId: string;
let g: Gql;
let alice: Seat;
let timerId: string;

test.beforeAll(async ({ browser }) => {
  st = await admin();
  p1 = await registerUser(`res-a-${Date.now()}@e2e.test`, "Alice");
  campaignId = await createCampaign(st, { name: unique("Resilience") });
  await addMember(st, campaignId, p1, "PLAYER");
  g = gqlAs(st.token);
  const t = await g<{ createCampaignTimer: { id: string } }>(
    `mutation($i: CreateCampaignTimerInput!) { createCampaignTimer(input: $i) { id } }`,
    {
      i: {
        campaignId,
        label: "Doom",
        mode: "COUNTDOWN",
        durationSeconds: 600,
        visibleToPlayers: true,
      },
    },
  );
  timerId = t.createCampaignTimer.id;
  alice = await sit(browser, p1, campaignId);
});

test.afterAll(async () => {
  // A dropped socket logs its own failed reconnect attempts; nothing else.
  expect(realErrors(alice), "player console errors").toEqual([]);
  await alice.context.close();
});

const pill = (page: Page) =>
  page.locator('[data-state="reconnecting"], [data-state="offline"]');

async function control(path: string) {
  const res = await fetch(`${CONTROL_URL}${path}`, { method: "POST" });
  if (!res.ok) throw new Error(`${path}: ${await res.text()}`);
}

async function worldChanges(tag: string) {
  await g(
    `mutation($i: CreateEntityInput!) { createEntity(input: $i) { id } }`,
    {
      i: {
        campaignId,
        type: "NPC",
        category: "CHARACTER",
        name: `Missed NPC ${tag}`,
      },
    },
  );
  await g(`mutation($i: CreateEventInput!) { createEvent(input: $i) { id } }`, {
    i: { campaignId, title: `Missed Event ${tag}`, occurredAt: "Later" },
  });
  await g(
    `mutation($i: SendChatMessageInput!) { sendChatMessage(input: $i) { id } }`,
    {
      i: { campaignId, body: `Missed message ${tag}` },
    },
  );
}

async function expectCaughtUp(tag: string) {
  await Promise.all([
    expect(
      windowNamed(alice.page, "Explorer").getByText(`Missed NPC ${tag}`),
    ).toBeVisible({
      timeout: 30_000,
    }),
    expect(
      windowNamed(alice.page, "Timeline").getByText(`Missed Event ${tag}`),
    ).toBeVisible({
      timeout: 30_000,
    }),
    expect(
      windowNamed(alice.page, "Chat").getByText(`Missed message ${tag}`),
    ).toBeVisible({
      timeout: 30_000,
    }),
  ]);
}

test("API restart: tray shows reconnecting, then everything catches up", async () => {
  test.setTimeout(240_000);
  await openWindow(alice.page, "Explorer");
  await openWindow(alice.page, "Timeline");
  await openWindow(alice.page, "Timers");
  await openWindow(alice.page, "Chat");

  await control("/_api/stop");
  await expect(pill(alice.page)).toHaveText(/Reconnecting|Offline/, {
    timeout: 20_000,
  });
  await shot(alice.page, "06-alice-reconnecting");

  await control("/_api/start");
  const upAt = Date.now();
  // Changed right after the server is back — before the client's backoff has
  // necessarily reconnected, so these events can be published to nobody.
  await worldChanges("A");
  await g(`mutation($id: ID!) { startCampaignTimer(id: $id) { id } }`, {
    id: timerId,
  });

  await expectCaughtUp("A");
  await expect(
    windowNamed(alice.page, "Timers").locator('[aria-label^="Doom: "]'),
  ).not.toHaveAttribute("aria-label", /stopped/, { timeout: 30_000 });
  record("API restart -> player caught up (from API up)", Date.now() - upAt);
  await expect(pill(alice.page)).toHaveCount(0);

  // And live again, not just re-read once.
  await g(
    `mutation($i: SendChatMessageInput!) { sendChatMessage(input: $i) { id } }`,
    {
      i: { campaignId, body: "Live after restart" },
    },
  );
  await expect(
    windowNamed(alice.page, "Chat").getByText("Live after restart"),
  ).toBeVisible();
});

test("player offline then online: catch-up without a reload", async () => {
  test.setTimeout(240_000);
  await alice.context.setOffline(true);
  await expect(pill(alice.page)).toHaveText(/Offline|Reconnecting/, {
    timeout: 20_000,
  });
  await shot(alice.page, "06-alice-offline");

  await worldChanges("B");
  await g(`mutation($id: ID!) { pauseCampaignTimer(id: $id) { id } }`, {
    id: timerId,
  });
  await alice.page.waitForTimeout(1000);

  const onlineAt = Date.now();
  await alice.context.setOffline(false);
  await expectCaughtUp("B");
  await expect(
    windowNamed(alice.page, "Timers").locator('[aria-label^="Doom: "]'),
  ).toHaveAttribute("aria-label", /stopped/, { timeout: 30_000 });
  record("offline -> online -> player caught up", Date.now() - onlineAt);
  await expect(pill(alice.page)).toHaveCount(0, { timeout: 15_000 });
});

test("one player's socket drops while the server stays up: missed events are re-read", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const p2 = await registerUser(`res-b-${Date.now()}@e2e.test`, "Bob");
  await addMember(st, campaignId, p2, "PLAYER");

  // Bob's sockets go through a route the test can cut, standing in for a
  // network path that dies on his side only.
  let severed = false;
  const live: WebSocketRoute[] = [];
  const bob = await sit(browser, p2, campaignId);
  await bob.context.routeWebSocket(/\/graphql/, (ws) => {
    if (severed) {
      // 1013 "Try Again Later": a non-fatal close, like a network failure
      // (1006) which a script cannot send. (Codes graphql-ws alone would
      // treat as fatal now reconnect too — see access.e2e.ts.)
      void ws.close({ code: 1013, reason: "e2e: network down" });
      return;
    }
    ws.connectToServer();
    live.push(ws);
  });
  // Reload so the desktop's socket is opened through the route.
  await bob.page.reload();
  await expect(
    bob.page.getByRole("button", { name: "CampaignOS" }),
  ).toBeVisible();
  await bob.page.waitForTimeout(800);
  await openWindow(bob.page, "Explorer");
  await openWindow(bob.page, "Chat");
  expect(live.length).toBeGreaterThan(0);

  severed = true;
  await Promise.all(
    live.map((ws) => ws.close({ code: 1001, reason: "e2e: cut" })),
  );
  await expect(pill(bob.page)).toHaveText(/Reconnecting/, { timeout: 20_000 });

  await g(
    `mutation($i: CreateEntityInput!) { createEntity(input: $i) { id } }`,
    {
      i: {
        campaignId,
        type: "NPC",
        category: "CHARACTER",
        name: "Missed NPC C",
      },
    },
  );
  await g(
    `mutation($i: SendChatMessageInput!) { sendChatMessage(input: $i) { id } }`,
    {
      i: { campaignId, body: "Missed message C" },
    },
  );
  await bob.page.waitForTimeout(1500);
  await expect(
    windowNamed(bob.page, "Chat").getByText("Missed message C"),
  ).toHaveCount(0);

  const restoredAt = Date.now();
  severed = false;
  await Promise.all([
    expect(
      windowNamed(bob.page, "Explorer").getByText("Missed NPC C"),
    ).toBeVisible({
      timeout: 40_000,
    }),
    expect(
      windowNamed(bob.page, "Chat").getByText("Missed message C"),
    ).toBeVisible({
      timeout: 40_000,
    }),
  ]);
  record(
    "one client's socket restored -> missed events re-read",
    Date.now() - restoredAt,
  );
  await expect(pill(bob.page)).toHaveCount(0);
  expect(realErrors(bob)).toEqual([]);
  await bob.context.close();
});

test("a refresh that fails once leaves the window's content up, with a retry", async () => {
  const { page } = alice;
  await g(
    `mutation($i: CreateSessionInput!) { createSession(input: $i) { id } }`,
    {
      i: {
        campaignId,
        date: "2026-06-01T00:00:00.000Z",
        summary: "The bridge fell.",
      },
    },
  );
  await openWindow(page, "Sessions");
  const sessions = windowNamed(page, "Sessions");
  await expect(sessions.getByText("The bridge fell.")).toBeVisible();

  const isSessionsRead = (url: string, body: string | null) =>
    /query Sessions\b/.test(decodeURIComponent(url.replaceAll("+", " "))) ||
    /query Sessions\b/.test(body ?? "");
  let failed = 0;
  await page.route("**/graphql**", (route) => {
    const request = route.request();
    if (!isSessionsRead(request.url(), request.postData())) {
      return route.fallback();
    }
    failed += 1;
    return route.fulfill({ status: 502, body: "Bad gateway" });
  });
  await sessions.getByRole("button", { name: /refresh/i }).click();

  await expect(
    sessions.getByText(/couldn't refresh the sessions/i),
  ).toBeVisible();
  await expect(sessions.getByText("The bridge fell.")).toBeVisible();
  expect(failed).toBeGreaterThan(0);

  await page.unroute("**/graphql**");
  await sessions.getByRole("button", { name: "Try again" }).click();
  await expect(sessions.getByText(/couldn't refresh/i)).toHaveCount(0);
  await expect(sessions.getByText("The bridge fell.")).toBeVisible();
});
