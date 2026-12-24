/**
 * Scenario 5 — Lanternfall combat. The Storyteller starts a fight with a masked
 * monster, advances turns and deals harm; the Player's Combat window
 * follows the turn order and vigor bands, never sees a masked monster's
 * numbers, and gets the fight back after a reload.
 *
 * MANUAL combat mode so damage is deterministic (no dice), which is what lets
 * this assert exact vigor.
 */
import { expect, test, type Locator } from "@playwright/test";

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
  latency,
  openWindow,
  realErrors,
  record,
  shot,
  sit,
  waitForLive,
  windowNamed,
  type Seat,
} from "./harness/fixtures";
import { CONTROL_URL } from "./harness/stack";

test.describe.configure({ mode: "serial" });

let st: Account;
let p1: Account;
let campaignId: string;
let g: Gql;
let storyteller: Seat;
let alice: Seat;

const WAYFARER = "Ines Calloway";
const MONSTER = "Mire Hound";
const RAIDER = "Raider";

test.beforeAll(async ({ browser }) => {
  st = await admin();
  p1 = await registerUser(`lantern-a-${Date.now()}@e2e.test`, "Alice");
  campaignId = await createCampaign(st, {
    name: unique("Combat"),
    systemId: "lanternfall",
    combatMode: "MANUAL",
  });
  await addMember(st, campaignId, p1, "PLAYER");
  g = gqlAs(st.token);
  const create = (i: Record<string, unknown>) =>
    g(`mutation($i: CreateEntityInput!) { createEntity(input: $i) { id } }`, {
      i: { campaignId, category: "CHARACTER", ...i },
    });
  await create({
    name: WAYFARER,
    type: "Lantern Wayfarer",
    isPlayerCharacter: true,
    ownerUserId: p1.userId,
    extensionValues: { wits: 5, vigorMax: 12, vigorCurrent: 12 },
  });
  await create({
    name: MONSTER,
    type: "Lantern NPC",
    extensionValues: { wits: 4, vigorMax: 20, vigorCurrent: 20, harm: 5 },
  });
  await create({
    name: RAIDER,
    type: "Lantern NPC",
    extensionValues: { wits: 1, vigorMax: 10, vigorCurrent: 10 },
  });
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

function rosterRow(win: Locator, name: string): Locator {
  // By the row's own name cell: a row's target pickers name the others too.
  return win
    .locator("li")
    .filter({
      has: win
        .page()
        .locator('[class*="rosterName"]', { hasText: new RegExp(`^${name}$`) }),
    })
    .first();
}

test("starting combat shows the turn order on the player's screen", async () => {
  const aliceCombat = await openWindow(alice.page, "Combat");
  await expect(
    aliceCombat.getByText("Waiting for the Storyteller to start combat."),
  ).toBeVisible();

  const combat = await openWindow(storyteller.page, "Combat");
  for (const name of [WAYFARER, MONSTER, RAIDER]) {
    await combat
      .getByRole("checkbox", { name: new RegExp(`^${name}`) })
      .check();
  }
  await combat
    .locator("li")
    .filter({
      has: storyteller.page.getByRole("checkbox", {
        name: new RegExp(`^${MONSTER}`),
      }),
    })
    .getByRole("combobox", { name: "Vitals" })
    .selectOption({ label: "Masked (vitals hidden)" });

  record(
    "start combat -> player's roster",
    await latency(
      () => combat.getByRole("button", { name: "Start Combat" }).click(),
      () => expect(aliceCombat.getByText("Round 1")).toBeVisible(),
    ),
  );
  // Wits order: 5, 4, 1.
  const names = aliceCombat.locator('[class*="rosterName"]');
  await expect(names).toHaveText([WAYFARER, MONSTER, RAIDER]);
  await expect(
    rosterRow(aliceCombat, WAYFARER).getByText("Current Turn"),
  ).toBeVisible();
  await shot(alice.page, "05-alice-combat-started");
});

test("next turn and damage propagate; the masked monster stays masked", async () => {
  const combat = windowNamed(storyteller.page, "Combat");
  const aliceCombat = windowNamed(alice.page, "Combat");

  record(
    "next turn -> player's current-turn marker",
    await latency(
      () => combat.getByRole("button", { name: "Next Turn" }).click(),
      () =>
        expect(
          rosterRow(aliceCombat, MONSTER).getByText("Current Turn"),
        ).toBeVisible(),
    ),
  );

  const monsterCard = rosterRow(combat, MONSTER);
  await monsterCard
    .getByRole("combobox", { name: "Target" })
    .selectOption({ label: WAYFARER });
  record(
    "deal harm -> player's vigor",
    await latency(
      () => monsterCard.getByRole("button", { name: "Deal 5 harm" }).click(),
      () =>
        expect(
          rosterRow(aliceCombat, WAYFARER).getByText("Vigor 7 / 12"),
        ).toBeVisible(),
    ),
  );

  // The masked monster reads as a word, not a number.
  await expect(
    rosterRow(aliceCombat, MONSTER).getByText(/^(Vitals|Vigor): unhurt$/),
  ).toBeVisible();
  record(
    "monster hurt -> player's masked band",
    await latency(
      () => monsterCard.getByRole("button", { name: "Lose 1 vigor" }).click(),
      () =>
        expect(
          rosterRow(aliceCombat, MONSTER).getByText(/^(Vitals|Vigor): hurt$/),
        ).toBeVisible(),
    ),
  );
  await expect(monsterCard.getByText("Vigor 19 / 20")).toBeVisible();
  // Never the number on the player's side — not in the card, not anywhere.
  await expect(alice.page.getByText(/\/ 20\b/)).toHaveCount(0);
  await shot(alice.page, "05-alice-masked-monster");
});

test("reloading the player's page mid-combat restores the fight", async () => {
  await alice.page.reload();
  await waitForLive(alice.page);
  const aliceCombat = windowNamed(alice.page, "Combat");
  await expect(aliceCombat).toBeVisible();
  await expect(aliceCombat.getByText("Round 1")).toBeVisible();
  await expect(
    rosterRow(aliceCombat, MONSTER).getByText("Current Turn"),
  ).toBeVisible();
  await expect(
    rosterRow(aliceCombat, WAYFARER).getByText("Vigor 7 / 12"),
  ).toBeVisible();
  await expect(
    rosterRow(aliceCombat, MONSTER).getByText(/^(Vitals|Vigor): hurt$/),
  ).toBeVisible();

  // And it is still live after the reload.
  await windowNamed(storyteller.page, "Combat")
    .getByRole("button", { name: "Next Turn" })
    .click();
  await expect(
    rosterRow(aliceCombat, RAIDER).getByText("Current Turn"),
  ).toBeVisible();
});

test("a turn advanced while the player was disconnected shows after reconnect", async () => {
  const aliceCombat = windowNamed(alice.page, "Combat");
  await fetch(`${CONTROL_URL}/_api/stop`, { method: "POST" });
  await fetch(`${CONTROL_URL}/_api/start`, { method: "POST" });
  // Published straight away — before Alice's socket has necessarily come back,
  // so the event can reach nobody and only her catch-up read can carry it.
  const nextTurn = windowNamed(storyteller.page, "Combat").getByRole("button", {
    name: "Next Turn",
  });
  await expect(nextTurn).toBeEnabled({ timeout: 30_000 });
  const startedAt = Date.now();
  await nextTurn.click();
  await expect(aliceCombat.getByText("Round 2")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    rosterRow(aliceCombat, WAYFARER).getByText("Current Turn"),
  ).toBeVisible();
  record(
    "combat turn missed during API restart -> player caught up",
    Date.now() - startedAt,
  );
});

test("ending combat clears it for the player", async () => {
  const combat = windowNamed(storyteller.page, "Combat");
  await combat.getByRole("button", { name: "End Combat" }).click();
  await expect(
    windowNamed(alice.page, "Combat").getByText(
      "Waiting for the Storyteller to start combat.",
    ),
  ).toBeVisible();
});
