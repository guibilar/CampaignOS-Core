/**
 * Scenario 2 — "show to players". A Storyteller pushes an entity window, an
 * event window and an image to targeted players through the real titlebar
 * controls; targets get it, non-targets do not.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  addMember,
  admin,
  createCampaign,
  gqlAs,
  registerUser,
  unique,
  uploadImage,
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
  p1 = await registerUser(`push-a-${Date.now()}@e2e.test`, "Alice");
  p2 = await registerUser(`push-b-${Date.now()}@e2e.test`, "Bob");
  campaignId = await createCampaign(st, { name: unique("Push") });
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

async function createEntity(input: Record<string, unknown>): Promise<string> {
  const data = await g<{ createEntity: { id: string } }>(
    `mutation($i: CreateEntityInput!) { createEntity(input: $i) { id } }`,
    { i: { campaignId, type: "NPC", category: "CHARACTER", ...input } },
  );
  return data.createEntity.id;
}

/** Opens an entity window on the Storyteller's desktop via Explorer. */
async function stOpenEntity(name: string): Promise<Locator> {
  const explorer = await openWindow(storyteller.page, "Explorer");
  await explorer.getByRole("treeitem", { name: /^Characters/ }).click();
  await explorer.getByRole("button", { name, exact: true }).dblclick();
  const win = windowNamed(storyteller.page, name);
  await expect(win).toBeVisible();
  return win;
}

/** Drives the shared BroadcastAction panel in a window's titlebar. */
async function broadcast(
  page: Page,
  win: Locator,
  label: string,
  target: "All players" | string,
  before?: (panel: Locator) => Promise<void>,
): Promise<Locator> {
  await win.getByRole("button", { name: label, exact: true }).click();
  const picker = page.getByRole("combobox", { name: `${label} target` });
  await expect(picker).toBeVisible();
  // The panel focuses the picker; that must not cover Send with its list.
  await expect(picker).not.toHaveValue("");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  // The overflow panel is portaled to <body>, and only one is open at a time.
  const panel = page.locator("body");
  if (before) await before(panel);
  if (target !== "All players") {
    await picker.click();
    await page.getByRole("option", { name: target, exact: true }).click();
  }
  return panel;
}

async function sendFrom(panel: Locator) {
  await panel.getByRole("button", { name: "Send", exact: true }).click();
}

test("force-open a public entity on every player's desktop", async () => {
  await createEntity({ name: "Town Crier", description: "Hear ye" });
  const win = await stOpenEntity("Town Crier");
  const panel = await broadcast(
    storyteller.page,
    win,
    "Open for player(s)",
    "All players",
  );

  record(
    "force-open entity -> all players",
    await latency(
      () => sendFrom(panel),
      () =>
        Promise.all([
          expect(windowNamed(alice.page, "Town Crier")).toContainText(
            "Hear ye",
          ),
          expect(windowNamed(bob.page, "Town Crier")).toContainText("Hear ye"),
        ]),
    ),
  );
  await expect(win.getByText("Opened.")).toBeVisible();
  await shot(alice.page, "02-alice-force-opened-entity");
});

test("force-open a Storyteller-only NPC to one player only", async () => {
  const strangerId = await createEntity({
    name: "Masked Stranger",
    description: "Secretly the cult leader",
    visibility: "STORYTELLER",
  });
  await uploadImage(st.token, "uploadEntityImage", "entityId", strangerId);
  const win = await stOpenEntity("Masked Stranger");
  const panel = await broadcast(
    storyteller.page,
    win,
    "Open for player(s)",
    "Alice",
  );

  record(
    "force-open hidden NPC -> one player",
    await latency(
      () => sendFrom(panel),
      () =>
        expect(windowNamed(alice.page, "Masked Stranger")).toContainText(
          "Secretly the cult leader",
        ),
    ),
  );
  // It stays: the window's own re-read is refused for a Player (the entity is
  // Storyteller-only), and that must not read as "deleted".
  await alice.page.waitForTimeout(2000);
  await expect(windowNamed(alice.page, "Masked Stranger")).toContainText(
    "Secretly the cult leader",
  );
  await expect(
    alice.page.getByText("This entity is no longer available."),
  ).toHaveCount(0);
  // The portrait loads for her too: /uploads gates it on canViewEntity, so
  // the revealed window is handed a sealed /shared-images/ grant instead —
  // which also keeps the hidden NPC's id out of the URL.
  const portraitSrc = await expectImageLoaded(
    windowNamed(alice.page, "Masked Stranger"),
  );
  expect(portraitSrc).toContain("/shared-images/");
  expect(portraitSrc).not.toContain(strangerId);

  await bob.page.waitForTimeout(500);
  await expect(windowNamed(bob.page, "Masked Stranger")).toHaveCount(0);

  // After a reload Alice's restored window can no longer read the NPC; a
  // second push must replace that, not just raise it.
  await alice.page.reload();
  await waitForLive(alice.page);
  const again = await broadcast(
    storyteller.page,
    win,
    "Open for player(s)",
    "Alice",
  );
  await sendFrom(again);
  await expect(windowNamed(alice.page, "Masked Stranger")).toContainText(
    "Secretly the cult leader",
  );
  await expectImageLoaded(windowNamed(alice.page, "Masked Stranger"));
  await expect(bob.page.getByText("Masked Stranger")).toHaveCount(0);
  await shot(alice.page, "02-alice-force-opened-hidden-npc");
});

test("push a Storyteller-only event: warned, then revealed to everyone", async () => {
  const { createEvent } = await g<{ createEvent: { id: string } }>(
    `mutation($i: CreateEventInput!) { createEvent(input: $i) { id } }`,
    {
      i: {
        campaignId,
        title: "The Betrayal",
        description: "Rook sold you out",
        occurredAt: "Night 3",
        visibility: "STORYTELLER",
      },
    },
  );
  await uploadImage(st.token, "uploadEventImage", "eventId", createEvent.id);

  // Bob is watching the timeline; the event is not on it.
  const bobTimeline = await openWindow(bob.page, "Timeline");
  await expect(bobTimeline.getByText("The Betrayal")).toHaveCount(0);

  const timeline = await openWindow(storyteller.page, "Timeline");
  await timeline
    .getByRole("button", { name: "The Betrayal", exact: true })
    .click();
  const eventWin = windowNamed(storyteller.page, "The Betrayal");
  await expect(eventWin).toBeVisible();

  const panel = await broadcast(
    storyteller.page,
    eventWin,
    "Open for player(s)",
    "Alice",
    async (p) => {
      await expect(
        p.getByText("This event is Storyteller only."),
      ).toBeVisible();
    },
  );
  await shot(storyteller.page, "02-st-event-push-warning");

  record(
    "push hidden event -> target's event window",
    await latency(
      () => sendFrom(panel),
      () =>
        expect(windowNamed(alice.page, "The Betrayal")).toContainText(
          "Rook sold you out",
        ),
    ),
  );
  // Revealed campaign-wide: Bob's open timeline picks it up without a push.
  await expect(bobTimeline.getByText("The Betrayal")).toBeVisible();
  await expect(windowNamed(bob.page, "The Betrayal")).toHaveCount(0);
  await expect(
    timeline.getByText("Storyteller only"),
    "the Storyteller's own timeline drops the badge",
  ).toHaveCount(0);
});

async function expectImageLoaded(win: Locator) {
  const img = win.locator("img").first();
  await expect(img).toBeVisible();
  await expect
    .poll(() =>
      img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth),
    )
    .toBeGreaterThan(0);
  return img.getAttribute("src");
}

test("show an entity portrait to one player whose desktop is minimized", async () => {
  const id = await createEntity({
    name: "Portrait NPC",
    visibility: "STORYTELLER",
  });
  await uploadImage(st.token, "uploadEntityImage", "entityId", id);

  // Alice has rolled everything down to the taskbar.
  await alice.page.getByRole("button", { name: "Show desktop" }).click();

  const win = await stOpenEntity("Portrait NPC");
  await win
    .getByRole("button", { name: "View full image for Portrait NPC" })
    .click();
  const imageWin = windowNamed(storyteller.page, /Portrait NPC/).last();
  await expect(imageWin.locator("img")).toBeVisible();

  const panel = await broadcast(
    storyteller.page,
    imageWin,
    "Show to players",
    "Alice",
    async (p) =>
      p
        .getByRole("textbox", { name: "Caption (optional)" })
        .fill("Who is this?"),
  );

  record(
    "show portrait -> target's image window",
    await latency(
      () => sendFrom(panel),
      () => expect(windowNamed(alice.page, "Who is this?")).toBeVisible(),
    ),
  );
  const src = await expectImageLoaded(windowNamed(alice.page, "Who is this?"));
  expect(src, "the shared URL must not carry the owner's id").toContain(
    "/shared-images/",
  );
  expect(src).not.toContain(id);
  await bob.page.waitForTimeout(1500);
  await expect(windowNamed(bob.page, "Who is this?")).toHaveCount(0);
  await shot(alice.page, "02-alice-shared-portrait");
});

test("show an event illustration to all players", async () => {
  const eventWin = windowNamed(storyteller.page, "The Betrayal");
  // Re-clicking the title raises the already-open event window.
  const timeline = await openWindow(storyteller.page, "Timeline");
  await timeline
    .getByRole("button", { name: "The Betrayal", exact: true })
    .click();
  await eventWin
    .getByRole("button", { name: "View full image for The Betrayal" })
    .click();
  const imageWin = windowNamed(storyteller.page, /The Betrayal/).last();
  await expect(imageWin.locator("img")).toBeVisible();
  const panel = await broadcast(
    storyteller.page,
    imageWin,
    "Show to players",
    "All players",
  );

  record(
    "show event illustration -> all players",
    await latency(
      () => sendFrom(panel),
      () =>
        Promise.all([
          expect(windowNamed(alice.page, "Shared image")).toBeVisible(),
          expect(windowNamed(bob.page, "Shared image")).toBeVisible(),
        ]),
    ),
  );
  await expectImageLoaded(windowNamed(bob.page, "Shared image"));
});
