/**
 * The key push scenarios again, with the Player on a phone: the mobile shell
 * (Android-style launcher, one foreground app) instead of the desktop. A push
 * must bring its app to the front, not take keyboard focus into it, and not
 * cost the Player the draft they were typing.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  addMember,
  admin,
  createCampaign,
  gqlAs,
  makePng,
  registerUser,
  unique,
  uploadImage,
  type Account,
  type Gql,
} from "./harness/api";
import {
  latency,
  mobileApp,
  openMobileApp,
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
let g: Gql;
let storyteller: Seat;
let phone: Seat;

test.beforeAll(async ({ browser }) => {
  st = await admin();
  p1 = await registerUser(`mob-a-${Date.now()}@e2e.test`, "Alice");
  campaignId = await createCampaign(st, { name: unique("Mobile") });
  await addMember(st, campaignId, p1, "PLAYER");
  g = gqlAs(st.token);
  storyteller = await sit(browser, st, campaignId);
  phone = await sit(browser, p1, campaignId, { mobile: true });
});

test.afterAll(async () => {
  for (const seat of [storyteller, phone]) {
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

async function stOpenEntity(name: string): Promise<Locator> {
  const explorer = await openWindow(storyteller.page, "Explorer");
  await explorer.getByRole("treeitem", { name: /^Characters/ }).click();
  await explorer.getByRole("button", { name, exact: true }).dblclick();
  const win = windowNamed(storyteller.page, name);
  await expect(win).toBeVisible();
  return win;
}

async function push(win: Locator, label: string) {
  await win.getByRole("button", { name: label, exact: true }).click();
  await storyteller.page
    .getByRole("button", { name: "Send", exact: true })
    .click();
}

async function focusedInside(page: Page, app: Locator): Promise<boolean> {
  const handle = await app.elementHandle();
  return page.evaluate(
    (el) =>
      !!el &&
      el.contains(document.activeElement) &&
      document.activeElement !== el,
    handle,
  );
}

test("a pushed entity comes to the front without taking focus or the draft", async () => {
  await createEntity({
    name: "Phone NPC",
    description: "Seen on a phone",
    visibility: "STORYTELLER",
  });

  const chat = await openMobileApp(phone.page, "Chat");
  const composer = chat.getByRole("textbox", { name: "Message" });
  await composer.tap();
  await composer.fill("half-typed thought");

  const win = await stOpenEntity("Phone NPC");
  record(
    "mobile: force-open entity -> app in front",
    await latency(
      () => push(win, "Open for player(s)"),
      () =>
        expect(mobileApp(phone.page, "Phone NPC")).toContainText(
          "Seen on a phone",
        ),
    ),
  );
  await phone.page.waitForTimeout(1500);
  await expect(mobileApp(phone.page, "Phone NPC")).toContainText(
    "Seen on a phone",
  );
  expect(
    await focusedInside(phone.page, mobileApp(phone.page, "Phone NPC")),
    "the pushed app must not take keyboard focus",
  ).toBe(false);
  await shot(phone.page, "08-phone-force-opened");

  // Back returns to the chat with the draft intact.
  await phone.page
    .getByRole("group", { name: "Navigation" })
    .getByRole("button", { name: "Back" })
    .tap();
  const chatAgain = await openMobileApp(phone.page, "Chat");
  await expect(chatAgain.getByRole("textbox", { name: "Message" })).toHaveValue(
    "half-typed thought",
  );
});

test("a shown image opens on the phone", async () => {
  const id = await createEntity({ name: "Phone Portrait" });
  await uploadImage(
    st.token,
    "uploadEntityImage",
    "entityId",
    id,
    makePng(96, 128, [30, 60, 200]),
  );
  const win = await stOpenEntity("Phone Portrait");
  await win
    .getByRole("button", { name: "View full image for Phone Portrait" })
    .click();
  const imageWin = windowNamed(storyteller.page, /Phone Portrait/).last();
  await expect(imageWin.locator("img")).toBeVisible();
  record(
    "mobile: show image -> app in front",
    await latency(
      () => push(imageWin, "Show to players"),
      () =>
        expect(
          mobileApp(phone.page, "Shared image").locator("img"),
        ).toBeVisible(),
    ),
  );
  const img = mobileApp(phone.page, "Shared image").locator("img").first();
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  await shot(phone.page, "08-phone-shared-image");
});

test("viewport sync opens Maps on the phone", async () => {
  const { createMap } = await g<{ createMap: { id: string } }>(
    `mutation($c: ID!) { createMap(campaignId: $c, name: "Kingsport", visibility: PUBLIC) { id } }`,
    { c: campaignId },
  );
  await uploadImage(
    st.token,
    "uploadMapImage",
    "mapId",
    createMap.id,
    makePng(800, 800, [120, 120, 160]),
  );
  await g(
    `mutation($i: CreateMarkerInput!) { createMarker(input: $i) { id } }`,
    {
      i: {
        campaignId,
        mapId: createMap.id,
        name: "Lighthouse",
        lat: -200,
        lng: 300,
      },
    },
  );
  // The phone is on the home screen.
  await phone.page
    .getByRole("group", { name: "Navigation" })
    .getByRole("button", { name: "Home" })
    .tap();

  const maps = await openWindow(storyteller.page, "Maps");
  await expect(maps.locator(".leaflet-marker-icon")).toHaveCount(1);
  await maps.locator(".leaflet-control-zoom-in").click();
  await storyteller.page.waitForTimeout(500);
  await maps.getByRole("button", { name: "More map actions" }).click();
  const item = storyteller.page.getByRole("menuitem", {
    name: "Sync view to players",
  });
  record(
    "mobile: viewport sync -> Maps app in front",
    await latency(
      () => item.click(),
      () =>
        expect(
          mobileApp(phone.page, "Maps").locator(".leaflet-marker-icon"),
        ).toBeVisible(),
    ),
  );
  await shot(phone.page, "08-phone-viewport-synced");
});

test("a dice roll shows in the phone's status-bar banner", async () => {
  record(
    "mobile: dice roll -> status bar banner",
    await latency(
      () =>
        g(`mutation($i: RollDiceInput!) { rollDice(input: $i) { id } }`, {
          i: { campaignId, label: "Luck", groups: [{ sides: 100, count: 1 }] },
        }),
      () =>
        expect(
          phone.page.getByRole("status").filter({ hasText: "rolled" }),
        ).toBeVisible(),
    ),
  );
  await shot(phone.page, "08-phone-dice-banner");
});
