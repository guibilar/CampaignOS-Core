/**
 * Scenario 9 — the socket's bad days, and the reader's access ending under an
 * open desktop.
 *
 *  - A close graphql-ws would treat as fatal (4500, 1011) still reconnects and
 *    catches up, instead of leaving the tray on "Reconnecting…" until a reload.
 *  - A failure no retry can fix ends in "Live updates stopped" with a Reload
 *    that works, rather than an endless spinner.
 *  - A session revoked elsewhere closes the socket at once (4403) and sends
 *    the idle desktop to sign in; nothing else has to happen at the table.
 *  - A member removed, or a campaign archived, while the desktop is open lands
 *    the reader on the dashboard with a sentence saying why.
 */
import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";

import {
  addMember,
  admin,
  createCampaign,
  gqlAs,
  login,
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

test.describe.configure({ mode: "serial" });

let st: Account;
let g: Gql;

test.beforeAll(async () => {
  st = await admin();
  g = gqlAs(st.token);
});

const anyPill = (page: Page) =>
  page.locator("[data-state]").filter({
    hasText: /Reconnecting|Offline|Live updates stopped/,
  });

async function say(campaignId: string, body: string) {
  await g(
    `mutation($i: SendChatMessageInput!) { sendChatMessage(input: $i) { id } }`,
    { i: { campaignId, body } },
  );
}

/** A player seated on a fresh campaign, with the Chat window open. */
async function seatPlayer(
  browser: Parameters<typeof sit>[0],
  tag: string,
): Promise<{ seat: Seat; campaignId: string; account: Account }> {
  const account = await registerUser(
    `acc-${tag}-${Date.now()}@e2e.test`,
    `Player ${tag}`,
  );
  const campaignId = await createCampaign(st, {
    name: unique(`Access ${tag}`),
  });
  await addMember(st, campaignId, account, "PLAYER");
  const seat = await sit(browser, account, campaignId);
  return { seat, campaignId, account };
}

/** Routes the seat's sockets through a switch the test controls, then reloads. */
async function routeSockets(seat: Seat) {
  const state = {
    mode: "pass" as "pass" | "refuse",
    refuseWith: 4406,
    opened: 0,
    live: [] as WebSocketRoute[],
  };
  await seat.context.routeWebSocket(/\/graphql/, (ws) => {
    state.opened += 1;
    if (state.mode === "refuse") {
      void ws.close({ code: state.refuseWith, reason: "e2e: refused" });
      return;
    }
    ws.connectToServer();
    state.live.push(ws);
  });
  await seat.page.reload();
  await expect(
    seat.page.getByRole("button", { name: "CampaignOS" }),
  ).toBeVisible();
  await seat.page.waitForTimeout(800);
  return state;
}

for (const code of [4500, 1011]) {
  test(`a ${code} close — fatal to graphql-ws on its own — reconnects and catches up`, async ({
    browser,
  }) => {
    const { seat, campaignId } = await seatPlayer(browser, `fatal-${code}`);
    const sockets = await routeSockets(seat);
    await openWindow(seat.page, "Chat");
    const before = sockets.opened;

    const closedAt = Date.now();
    await Promise.all(
      sockets.live.map((ws) => ws.close({ code, reason: "e2e: server error" })),
    );
    // Said while the socket was down: only the reconnect's catch-up brings it.
    await say(campaignId, `Missed during ${code}`);

    await expect(
      windowNamed(seat.page, "Chat").getByText(`Missed during ${code}`),
    ).toBeVisible({ timeout: 20_000 });
    record(`${code} close -> reconnected and caught up`, Date.now() - closedAt);
    expect(sockets.opened).toBeGreaterThan(before);
    await expect(anyPill(seat.page)).toHaveCount(0, { timeout: 15_000 });

    // And live again, not merely re-read once.
    await say(campaignId, `Live after ${code}`);
    await expect(
      windowNamed(seat.page, "Chat").getByText(`Live after ${code}`),
    ).toBeVisible();
    expect(realErrors(seat)).toEqual([]);
    await seat.context.close();
  });
}

test("a failure no retry can fix ends in 'Live updates stopped' with a Reload that works", async ({
  browser,
}) => {
  const { seat, campaignId } = await seatPlayer(browser, "stopped");
  const sockets = await routeSockets(seat);

  // Every new socket is refused with 4406 (subprotocol not acceptable — two
  // ends that disagree about the protocol, as after a botched deploy).
  sockets.mode = "refuse";
  const cutAt = Date.now();
  await Promise.all(
    sockets.live.map((ws) => ws.close({ code: 4406, reason: "e2e: refused" })),
  );

  const stopped = seat.page.locator('[data-state="stopped"]');
  await expect(stopped).toContainText("Live updates stopped", {
    timeout: 20_000,
  });
  record("permanent failure -> 'Live updates stopped'", Date.now() - cutAt);
  await shot(seat.page, "09-live-updates-stopped");
  // It gave up: no further attempts pile up while the pill is shown.
  const attempts = sockets.opened;
  await seat.page.waitForTimeout(4_000);
  expect(sockets.opened).toBe(attempts);
  await expect(seat.page.getByText("Reconnecting…")).toHaveCount(0);

  sockets.mode = "pass";
  await stopped.getByRole("button", { name: "Reload" }).click();
  await expect(
    seat.page.getByRole("button", { name: "CampaignOS" }),
  ).toBeVisible();
  await seat.page.waitForTimeout(800);
  await openWindow(seat.page, "Chat");
  await say(campaignId, "Back after reload");
  await expect(
    windowNamed(seat.page, "Chat").getByText("Back after reload"),
  ).toBeVisible();
  await expect(anyPill(seat.page)).toHaveCount(0);
  await seat.context.close();
});

test("a logout on another device sends the idle desktop to sign in at once", async ({
  browser,
}) => {
  const { seat, campaignId, account } = await seatPlayer(browser, "logout");
  // Another device: its own session, signed out of everywhere.
  const other = await login(account.email);
  // JWT iat has one-second resolution and revocation is "issued strictly
  // before"; let the clock tick past the desktop's own token first.
  await seat.page.waitForTimeout(1_100);

  const t = Date.now();
  await gqlAs(other.token)(`mutation { logout }`);
  // Nothing else happens at the table — no event to deliver, no query.
  await seat.page.waitForURL(/\/login\?next=/, { timeout: 15_000 });
  record("logout elsewhere -> idle desktop at sign-in", Date.now() - t);
  expect(new URL(seat.page.url()).searchParams.get("next")).toBe(
    `/campaigns/${campaignId}`,
  );
  await expect(seat.page.getByLabel("Email")).toBeVisible();
  await seat.context.close();
});

test("a member removed while their desktop is open is told so, on the dashboard", async ({
  browser,
}) => {
  const { seat, campaignId, account } = await seatPlayer(browser, "removed");
  await openWindow(seat.page, "Chat");

  const t = Date.now();
  await g(
    `mutation($c: ID!, $u: ID!) { removeCampaignMember(campaignId: $c, userId: $u) }`,
    { c: campaignId, u: account.userId },
  );
  await seat.page.waitForURL(/\/dashboard$/, { timeout: 15_000 });
  await expect(
    seat.page
      .getByRole("status")
      .filter({ hasText: "You were removed from this campaign." }),
  ).toBeVisible();
  record("removed -> dashboard with notice", Date.now() - t);
  await shot(seat.page, "09-removed-notice");
  await seat.page.getByRole("button", { name: "Dismiss" }).click();
  await expect(
    seat.page.getByText("You were removed from this campaign."),
  ).toHaveCount(0);
  expect(realErrors(seat)).toEqual([]);
  await seat.context.close();
});

test("a campaign archived while a player's desktop is open sends them home, saying so", async ({
  browser,
}) => {
  const { seat, campaignId } = await seatPlayer(browser, "archived");

  const t = Date.now();
  await g(`mutation($id: ID!) { archiveCampaign(id: $id) }`, {
    id: campaignId,
  });
  await seat.page.waitForURL(/\/dashboard$/, { timeout: 15_000 });
  await expect(
    seat.page
      .getByRole("status")
      .filter({ hasText: "This campaign was archived." }),
  ).toBeVisible();
  record("archived -> dashboard with notice", Date.now() - t);
  expect(realErrors(seat)).toEqual([]);
  await seat.context.close();
});
