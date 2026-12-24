/**
 * Scenario 7 — a role change lands on the member's open desktop without a
 * reload: the tray chip, the Storyteller-tier windows, and what their open
 * windows are allowed to show.
 */
import { expect, test } from "@playwright/test";

import {
  addMember,
  admin,
  createCampaign,
  gqlAs,
  registerUser,
  unique,
  type Account,
} from "./harness/api";
import {
  latency,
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
let p1: Account;
let campaignId: string;
let storyteller: Seat;
let alice: Seat;

test.beforeAll(async ({ browser }) => {
  st = await admin();
  p1 = await registerUser(`role-a-${Date.now()}@e2e.test`, "Alice");
  campaignId = await createCampaign(st, { name: unique("Roles") });
  await addMember(st, campaignId, p1, "PLAYER");
  await gqlAs(st.token)(
    `mutation($i: SendChatMessageInput!) { sendChatMessage(input: $i) { id } }`,
    {
      i: {
        campaignId,
        body: "GM only: the butler did it",
        visibility: "STORYTELLER",
      },
    },
  );
  await gqlAs(st.token)(
    `mutation($i: CreateEntityInput!) { createEntity(input: $i) { id } }`,
    {
      i: {
        campaignId,
        type: "NPC",
        category: "CHARACTER",
        name: "Hidden Mastermind",
        visibility: "STORYTELLER",
      },
    },
  );
  storyteller = await sit(browser, st, campaignId);
  alice = await sit(browser, p1, campaignId);
});

test.afterAll(async () => {
  for (const seat of [storyteller, alice]) {
    expect(
      realErrors(seat),
      `${seat.account.displayName} console errors`,
    ).toEqual([]);
    await seat.context.close();
  }
});

const chip = (seat: Seat, label: string) =>
  seat.page
    .getByRole("contentinfo")
    .or(seat.page.locator("body"))
    .getByText(label, { exact: true })
    .last();

test("promotion to Co-Storyteller and demotion back apply live", async () => {
  const chat = await openWindow(alice.page, "Chat");
  await expect(chat.getByText("the butler did it")).toHaveCount(0);
  const explorer = await openWindow(alice.page, "Explorer");
  await explorer.getByRole("treeitem", { name: /^Characters/ }).click();
  await expect(
    explorer.getByRole("button", { name: "Hidden Mastermind", exact: true }),
  ).toHaveCount(0);
  await expect(chip(alice, "Player")).toBeVisible();
  const shortcuts = alice.page.getByRole("toolbar", {
    name: "Desktop shortcuts",
  });
  await expect(
    shortcuts.getByRole("button", { name: "Sheet Approvals" }),
  ).toHaveCount(0);

  const members = await openWindow(storyteller.page, "Members");
  const roleSelect = members.getByRole("combobox", { name: "Role for Alice" });

  record(
    "promote -> player's desktop updates",
    await latency(
      () => roleSelect.selectOption({ label: "Co-Storyteller" }),
      () =>
        Promise.all([
          expect(chip(alice, "Co-Storyteller")).toBeVisible(),
          expect(
            shortcuts.getByRole("button", { name: "Sheet Approvals" }),
          ).toBeVisible(),
          expect(
            explorer.getByRole("button", {
              name: "Hidden Mastermind",
              exact: true,
            }),
          ).toBeVisible(),
          expect(chat.getByText("GM only: the butler did it")).toBeAttached(),
        ]),
    ),
  );
  await shot(alice.page, "07-alice-promoted");

  record(
    "demote -> player's desktop updates",
    await latency(
      () => roleSelect.selectOption({ label: "Player" }),
      () =>
        Promise.all([
          expect(chip(alice, "Player")).toBeVisible(),
          expect(
            shortcuts.getByRole("button", { name: "Sheet Approvals" }),
          ).toHaveCount(0),
          expect(
            explorer.getByRole("button", {
              name: "Hidden Mastermind",
              exact: true,
            }),
          ).toHaveCount(0),
          expect(chat.getByText("GM only: the butler did it")).toHaveCount(0),
        ]),
    ),
  );
  await expect(windowNamed(alice.page, "Explorer")).toBeVisible();
});
