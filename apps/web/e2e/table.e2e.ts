/**
 * Scenario 4 — the table's live channels: chat (party, Storyteller channel,
 * whisper) with unread badges, dice rolls, timers in sync, soundscape state.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  addMember,
  admin,
  createCampaign,
  gqlAs,
  registerUser,
  unique,
  uploadAudioTrack,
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
  windowNamed,
  type Seat,
} from "./harness/fixtures";

test.describe.configure({ mode: "serial" });

let st: Account;
let p1: Account;
let p2: Account;
let campaignId: string;
let g: Gql;
let storyteller: Seat;
let alice: Seat;
let bob: Seat;

test.beforeAll(async ({ browser }) => {
  st = await admin();
  p1 = await registerUser(`tbl-a-${Date.now()}@e2e.test`, "Alice");
  p2 = await registerUser(`tbl-b-${Date.now()}@e2e.test`, "Bob");
  campaignId = await createCampaign(st, { name: unique("Table") });
  await addMember(st, campaignId, p1, "PLAYER");
  await addMember(st, campaignId, p2, "PLAYER");
  g = gqlAs(st.token);
  storyteller = await sit(browser, st, campaignId);
  alice = await sit(browser, p1, campaignId);
  bob = await sit(browser, p2, campaignId);
});

test.afterAll(async () => {
  for (const seat of [storyteller, alice, bob]) {
    expect(
      realErrors(seat),
      `${seat.account.displayName} console errors`,
    ).toEqual([]);
    await seat.context.close();
  }
});

function chatShortcut(page: Page): Locator {
  return page
    .getByRole("toolbar", { name: "Desktop shortcuts" })
    .getByRole("button", { name: /^Chat/ });
}

async function say(
  page: Page,
  chat: Locator,
  body: string,
  channel?: string,
  whisperTo?: string,
) {
  if (channel) {
    await chat.getByRole("combobox", { name: "Channel" }).click();
    await page.getByRole("option", { name: channel }).click();
  }
  if (whisperTo) {
    await chat
      .getByRole("group", { name: "Whisper recipients" })
      .getByRole("button", { name: whisperTo })
      .click();
  }
  await chat.getByRole("textbox", { name: "Message" }).fill(body);
  await chat.getByRole("button", { name: "Send", exact: true }).click();
}

test("party chat lands live with an unread badge on a closed window", async () => {
  const chat = await openWindow(storyteller.page, "Chat");
  await expect(chatShortcut(alice.page)).toHaveAccessibleName("Chat");

  record(
    "party chat -> unread badge on player's closed Chat",
    await latency(
      () => say(storyteller.page, chat, "Roll for initiative"),
      () =>
        expect(chatShortcut(alice.page)).toHaveAccessibleName(
          /1 unread message/,
        ),
    ),
  );
  await shot(alice.page, "04-alice-chat-unread-badge");

  // Opening the window shows it and clears the badge.
  const aliceChat = await openWindow(alice.page, "Chat");
  await expect(aliceChat.getByText("Roll for initiative")).toBeVisible();
  // Opening the window must not pop the channel list over the composer.
  await expect(alice.page.getByRole("listbox")).toHaveCount(0);
  await expect(
    aliceChat.getByRole("combobox", { name: "Channel" }),
  ).toHaveValue("Party");
  await expect(chatShortcut(alice.page)).toHaveAccessibleName("Chat");

  // And with the window open, a reply lands live on the other side.
  record(
    "player reply -> storyteller's open Chat",
    await latency(
      () => say(alice.page, aliceChat, "I rolled a 17"),
      () => expect(chat.getByText("I rolled a 17")).toBeVisible(),
    ),
  );
});

test("Storyteller channel and whispers reach only their audience", async () => {
  const chat = windowNamed(storyteller.page, "Chat");
  const aliceChat = windowNamed(alice.page, "Chat");
  const bobChat = await openWindow(bob.page, "Chat");

  await say(storyteller.page, chat, "GM note: the cultist lies", "Storyteller");
  await say(
    storyteller.page,
    chat,
    "Psst, Bob: the door is trapped",
    "Whisper",
    "Bob",
  );

  await expect(
    bobChat.getByText("Psst, Bob: the door is trapped"),
  ).toBeVisible();
  await alice.page.waitForTimeout(1500);
  await expect(aliceChat.getByText("Psst, Bob")).toHaveCount(0);
  await expect(aliceChat.getByText("GM note")).toHaveCount(0);
  await expect(bobChat.getByText("GM note")).toHaveCount(0);
  await shot(bob.page, "04-bob-whisper");
});

test("a player's dice roll appears in the Storyteller's dice log", async () => {
  const stDice = await openWindow(storyteller.page, "Dice Rolls");
  const aliceDice = await openWindow(alice.page, "Dice Rolls");
  const command = aliceDice.getByRole("textbox", { name: "Roll command" });
  await command.fill("2d6+1 Keen Eyes");
  record(
    "player dice roll -> storyteller dice log",
    await latency(
      () => command.press("Enter"),
      () => expect(stDice.getByText("Keen Eyes")).toBeVisible(),
    ),
  );
  await expect(windowNamed(bob.page, "Dice Rolls")).toHaveCount(0);
});

async function readout(win: Locator, label: string): Promise<number> {
  const name = await win
    .locator(`[aria-label^="${label}: "]`)
    .first()
    .getAttribute("aria-label");
  const text = await win
    .locator(`[aria-label^="${label}: "]`)
    .first()
    .innerText();
  void name;
  const parts = text.trim().split(":").map(Number);
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

test("timers start, tick in sync and pause on every screen", async () => {
  await g(
    `mutation($i: CreateCampaignTimerInput!) { createCampaignTimer(input: $i) { id } }`,
    {
      i: {
        campaignId,
        label: "Ritual",
        mode: "COUNTDOWN",
        durationSeconds: 300,
        visibleToPlayers: true,
      },
    },
  );
  await g(
    `mutation($i: CreateCampaignTimerInput!) { createCampaignTimer(input: $i) { id } }`,
    {
      i: {
        campaignId,
        label: "Secret Clock",
        mode: "STOPWATCH",
        visibleToPlayers: false,
      },
    },
  );
  const stTimers = await openWindow(storyteller.page, "Timers");
  const aliceTimers = await openWindow(alice.page, "Timers");
  await expect(aliceTimers.getByText("Ritual")).toBeVisible();
  await expect(aliceTimers.getByText("Secret Clock")).toHaveCount(0);

  record(
    "timer start -> player's readout running",
    await latency(
      async () => {
        // Row actions reveal on hover, as they do for a mouse user.
        await stTimers.getByText("Ritual", { exact: true }).hover();
        await stTimers.getByRole("button", { name: "Start Ritual" }).click();
      },
      () =>
        expect(
          aliceTimers.locator('[aria-label^="Ritual: "]'),
        ).not.toHaveAttribute("aria-label", /stopped/),
    ),
  );
  await alice.page.waitForTimeout(2500);
  const [a, s] = await Promise.all([
    readout(aliceTimers, "Ritual"),
    readout(stTimers, "Ritual"),
  ]);
  expect(a).toBeLessThan(300);
  expect(Math.abs(a - s), `readouts ${a} vs ${s}`).toBeLessThanOrEqual(1);

  record(
    "timer pause -> player's readout stopped",
    await latency(
      async () => {
        await stTimers.getByText("Ritual", { exact: true }).hover();
        await stTimers.getByRole("button", { name: "Pause Ritual" }).click();
      },
      () =>
        expect(aliceTimers.locator('[aria-label^="Ritual: "]')).toHaveAttribute(
          "aria-label",
          /stopped/,
        ),
    ),
  );
  const frozen = await readout(aliceTimers, "Ritual");
  await alice.page.waitForTimeout(1500);
  expect(await readout(aliceTimers, "Ritual")).toBe(frozen);
  expect(await readout(stTimers, "Ritual")).toBe(frozen);
  await shot(alice.page, "04-alice-timer-paused");
});

test("soundscape play/pause state reaches the player's tray", async () => {
  const trackId = await uploadAudioTrack(st.token, campaignId, "Rain", 60);
  const expand = alice.page.getByRole("button", { name: "Expand soundboard" });
  await expect(expand).toHaveCount(0);

  record(
    "soundscape channel added -> player's tray appears",
    await latency(
      () =>
        g(
          `mutation($i: AddSoundscapeChannelInput!) { addSoundscapeChannel(input: $i) { campaignId } }`,
          { i: { campaignId, source: "UPLOAD", trackId } },
        ),
      () => expect(expand).toBeVisible(),
    ),
  );
  await expand.click();
  const position = alice.page
    .locator('[class*="position"]')
    .filter({ hasText: /\d+:\d\d/ })
    .first();
  await expect(position).toBeVisible();

  // The Storyteller plays it from their own tray.
  await storyteller.page
    .getByRole("button", { name: "Expand soundboard" })
    .click();
  const play = storyteller.page.getByRole("button", { name: "Play Rain" });
  const startText = await position.innerText();
  record(
    "soundscape play -> player's position ticking",
    await latency(
      () => play.click(),
      () => expect(position).not.toHaveText(startText, { timeout: 4000 }),
    ),
  );
  await storyteller.page.getByRole("button", { name: "Pause Rain" }).click();
  await alice.page.waitForTimeout(800);
  const pausedAt = await position.innerText();
  await alice.page.waitForTimeout(2000);
  await expect(position).toHaveText(pausedAt);
  await shot(alice.page, "04-alice-soundscape");
});
