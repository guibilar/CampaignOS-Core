/**
 * Scenario 3 — viewport sync. The Storyteller pans/zooms the Maps window and
 * syncs it to all players or one; a Player's Maps window opens or raises and
 * jumps there, then stays theirs to pan.
 *
 * Positions are compared through a marker: after a sync both screens should
 * draw the same pin at the same offset from the map's centre.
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
  makePng,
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
let hiddenMapId: string;

test.beforeAll(async ({ browser }) => {
  st = await admin();
  p1 = await registerUser(`vp-a-${Date.now()}@e2e.test`, "Alice");
  p2 = await registerUser(`vp-b-${Date.now()}@e2e.test`, "Bob");
  campaignId = await createCampaign(st, { name: unique("Viewport") });
  await addMember(st, campaignId, p1, "PLAYER");
  await addMember(st, campaignId, p2, "PLAYER");
  g = gqlAs(st.token);

  const { createMap } = await g<{ createMap: { id: string } }>(
    `mutation($c: ID!) { createMap(campaignId: $c, name: "Dunwich", visibility: PUBLIC) { id } }`,
    { c: campaignId },
  );
  await uploadImage(
    st.token,
    "uploadMapImage",
    "mapId",
    createMap.id,
    makePng(1024, 1024, [90, 140, 90]),
  );
  await g(
    `mutation($i: CreateMarkerInput!) { createMarker(input: $i) { id } }`,
    {
      i: {
        campaignId,
        mapId: createMap.id,
        name: "Whateley Farm",
        lat: -600,
        lng: 700,
      },
    },
  );
  const hidden = await g<{ createMap: { id: string } }>(
    `mutation($c: ID!) { createMap(campaignId: $c, name: "Secret Vault", visibility: STORYTELLER) { id } }`,
    { c: campaignId },
  );
  hiddenMapId = hidden.createMap.id;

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

/** The pin's offset from the map container's centre, in CSS pixels. */
async function pinOffset(
  maps: Locator,
): Promise<{ dx: number; dy: number } | null> {
  const container = maps.locator(".leaflet-container").first();
  const pin = maps.locator(".leaflet-marker-icon").first();
  const c = await container.boundingBox();
  const p = await pin.boundingBox().catch(() => null);
  if (!c || !p) return null;
  return {
    dx: Math.round(p.x + p.width / 2 - (c.x + c.width / 2)),
    dy: Math.round(p.y + p.height / 2 - (c.y + c.height / 2)),
  };
}

async function zoomLevel(maps: Locator): Promise<string> {
  // Leaflet stamps the current zoom on every tile/image pane transform; the
  // zoom-in button's disabled state is too coarse, so read the map pane.
  return maps
    .locator(".leaflet-container")
    .first()
    .evaluate((el) => {
      const img = el.querySelector(
        ".leaflet-image-layer",
      ) as HTMLElement | null;
      return img ? img.style.width : "";
    });
}

async function stPanAndZoom(page: Page, maps: Locator) {
  const container = maps.locator(".leaflet-container").first();
  await maps.locator(".leaflet-control-zoom-in").click();
  await page.waitForTimeout(400);
  const box = (await container.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 90, cy + 60, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(700);
}

async function syncTo(
  page: Page,
  maps: Locator,
  target: "All players" | string,
) {
  await maps.getByRole("button", { name: "More map actions" }).click();
  if (target !== "All players") {
    await page.getByRole("combobox", { name: "Sync view target" }).click();
    await page.getByRole("option", { name: target, exact: true }).click();
  }
  return page.getByRole("menuitem", { name: "Sync view to players" });
}

test("sync to all players opens a closed Maps window and jumps", async () => {
  const maps = await openWindow(storyteller.page, "Maps");
  await expect(maps.locator(".leaflet-marker-icon")).toHaveCount(1);
  await stPanAndZoom(storyteller.page, maps);
  const want = await pinOffset(maps);
  const wantZoom = await zoomLevel(maps);
  expect(want).not.toBeNull();

  // Alice has never opened Maps; Bob has it open but minimized.
  const bobMaps = await openWindow(bob.page, "Maps");
  await bobMaps.getByRole("button", { name: "Minimize Maps" }).click();
  await expect(bobMaps).toBeHidden();

  const item = await syncTo(storyteller.page, maps, "All players");
  const aliceMaps = windowNamed(alice.page, "Maps");
  record(
    "viewport sync -> all players (Maps closed / minimized)",
    await latency(
      () => item.click(),
      () =>
        Promise.all([
          expect(aliceMaps.locator(".leaflet-marker-icon")).toBeVisible(),
          expect(bobMaps.locator(".leaflet-marker-icon")).toBeVisible(),
        ]),
    ),
  );
  await expect(maps.getByText("Viewport synced.")).toBeVisible();

  for (const [who, win] of [
    ["Alice", aliceMaps],
    ["Bob", bobMaps],
  ] as const) {
    await expect
      .poll(async () => zoomLevel(win), { message: `${who} zoom` })
      .toBe(wantZoom);
    await expect
      .poll(async () => pinOffset(win), { message: `${who} pin position` })
      .toEqual(want);
  }
  await shot(alice.page, "03-alice-viewport-synced");
});

test("the Player can pan freely after a sync", async () => {
  const aliceMaps = windowNamed(alice.page, "Maps");
  const before = await pinOffset(aliceMaps);
  const box = (await aliceMaps
    .locator(".leaflet-container")
    .first()
    .boundingBox())!;
  await alice.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await alice.page.mouse.down();
  await alice.page.mouse.move(
    box.x + box.width / 2 + 50,
    box.y + box.height / 2 + 40,
    {
      steps: 6,
    },
  );
  await alice.page.mouse.up();
  await alice.page.waitForTimeout(1500);
  const after = await pinOffset(aliceMaps);
  expect(after!.dx - before!.dx).toBeGreaterThan(30);
  expect(after!.dy - before!.dy).toBeGreaterThan(20);
});

test("sync to one player moves only that player", async () => {
  const maps = windowNamed(storyteller.page, "Maps");
  const bobMaps = windowNamed(bob.page, "Maps");
  const bobBefore = await pinOffset(bobMaps);
  await stPanAndZoom(storyteller.page, maps);
  const want = await pinOffset(maps);

  const item = await syncTo(storyteller.page, maps, "Alice");
  const aliceMaps = windowNamed(alice.page, "Maps");
  record(
    "viewport sync -> one player",
    await latency(
      () => item.click(),
      () => expect.poll(() => pinOffset(aliceMaps)).toEqual(want),
    ),
  );
  await bob.page.waitForTimeout(1200);
  expect(await pinOffset(bobMaps)).toEqual(bobBefore);
});

test("syncing is disabled for a Storyteller-only map", async () => {
  const maps = windowNamed(storyteller.page, "Maps");
  await maps.getByRole("button", { name: "Secret Vault" }).first().click();
  await maps.getByRole("button", { name: "More map actions" }).click();
  await expect(
    storyteller.page.getByText("This map is Storyteller only."),
  ).toBeVisible();
  await expect(
    storyteller.page.getByRole("menuitem", { name: "Sync view to players" }),
  ).toBeDisabled();
  await shot(storyteller.page, "03-st-hidden-map-sync-disabled");
  await storyteller.page.keyboard.press("Escape");

  // And the server refuses it even if a client tried.
  await expect(
    g(
      `mutation($i: ForceSyncViewportInput!) { forceSyncViewport(input: $i) }`,
      {
        i: {
          campaignId,
          mapId: hiddenMapId,
          center: { lat: 0, lng: 0 },
          zoom: 1,
          target: { allPlayers: true, userIds: [] },
        },
      },
    ),
  ).rejects.toThrow();
});

// Drawing a territory and finishing it with a double-click on the last point.
// The first click of the double-click places a vertex whose handle then sits
// right under the cursor, so the second click lands on that handle — it must
// not remove the point it just placed, or the ring is finished one corner
// short (or not at all, below three points).
test("a territory finished with a double-click keeps every point", async () => {
  const page = storyteller.page;
  const maps = windowNamed(page, "Maps");
  await maps.getByRole("button", { name: "Dunwich" }).first().click();
  await maps.getByRole("button", { name: "Edit map" }).click();
  await maps.getByRole("button", { name: "Draw territory" }).click();

  const container = maps.locator(".leaflet-container").first();
  const box = (await container.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const points = [
    [cx - 80, cy - 60],
    [cx + 80, cy - 60],
    [cx + 80, cy + 60],
  ];
  for (const [x, y] of points) {
    await page.mouse.click(x, y);
    await page.waitForTimeout(350);
  }
  await page.mouse.dblclick(cx - 80, cy + 60);

  const form = windowNamed(page, "New Territory");
  await expect(form).toBeVisible();
  await form.getByText("Geometry (GeoJSON)").click();
  const geometry = await form
    .getByRole("textbox", { name: "Geometry (GeoJSON)" })
    .inputValue();
  const ring = (JSON.parse(geometry) as { coordinates: number[][][] })
    .coordinates[0];
  // Four corners plus the repeated closing position.
  expect(ring).toHaveLength(5);
  await form.getByRole("button", { name: "Cancel" }).click();
  await maps.getByRole("button", { name: "Done editing" }).click();
});
