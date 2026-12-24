/**
 * Scenario 1 — live updates. A Storyteller changes world data while a
 * Player's windows are open; the Player's screen follows without a reload,
 * and hidden things never reach it.
 *
 * Writes go through the API as the Storyteller (what the Storyteller's own UI
 * would send) so each assertion is about the *receiving* side; one rename is
 * driven through the Storyteller's real UI to cover the sending side too.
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
let campaignId: string;
let g: Gql;
let storyteller: Seat;
let player: Seat;

test.beforeAll(async ({ browser }) => {
  st = await admin();
  p1 = await registerUser(`live-p1-${Date.now()}@e2e.test`, "Live Player");
  campaignId = await createCampaign(st, { name: unique("Live") });
  await addMember(st, campaignId, p1, "PLAYER");
  g = gqlAs(st.token);
  storyteller = await sit(browser, st, campaignId);
  player = await sit(browser, p1, campaignId);
});

test.afterAll(async () => {
  expect(realErrors(player), "player console errors").toEqual([]);
  expect(realErrors(storyteller), "storyteller console errors").toEqual([]);
  await storyteller?.context.close();
  await player?.context.close();
});

async function createEntity(input: Record<string, unknown>): Promise<string> {
  const data = await g<{ createEntity: { id: string } }>(
    `mutation($i: CreateEntityInput!) { createEntity(input: $i) { id } }`,
    { i: { campaignId, type: "NPC", category: "CHARACTER", ...input } },
  );
  return data.createEntity.id;
}
async function updateEntity(input: Record<string, unknown>) {
  await g(
    `mutation($i: UpdateEntityInput!) { updateEntity(input: $i) { id } }`,
    {
      i: input,
    },
  );
}

test("entities: create, rename, hide, reveal reach an open Explorer", async () => {
  const explorer = await openWindow(player.page, "Explorer");
  const pane = explorer.getByRole("toolbar", { name: "Characters" });

  let id = "";
  record(
    "entity create -> player explorer",
    await latency(
      async () => (id = await createEntity({ name: "Ada Live" })),
      () =>
        expect(
          pane.getByRole("button", { exact: true, name: "Ada Live" }),
        ).toBeVisible(),
    ),
  );

  record(
    "entity rename -> player explorer",
    await latency(
      () => updateEntity({ id, name: "Ada Renamed" }),
      () =>
        expect(
          pane.getByRole("button", { exact: true, name: "Ada Renamed" }),
        ).toBeVisible(),
    ),
  );
  await expect(
    pane.getByRole("button", { exact: true, name: "Ada Live" }),
  ).toHaveCount(0);

  record(
    "entity hide -> gone for player",
    await latency(
      () => updateEntity({ id, visibility: "STORYTELLER" }),
      () =>
        expect(
          pane.getByRole("button", { exact: true, name: "Ada Renamed" }),
        ).toHaveCount(0),
    ),
  );

  record(
    "entity reveal -> back for player",
    await latency(
      () => updateEntity({ id, visibility: "PUBLIC" }),
      () =>
        expect(
          pane.getByRole("button", { exact: true, name: "Ada Renamed" }),
        ).toBeVisible(),
    ),
  );

  // A Storyteller-only entity never shows, not even briefly.
  await createEntity({ name: "Secret Raider", visibility: "STORYTELLER" });
  await player.page.waitForTimeout(1500);
  await expect(explorer.getByText("Secret Raider")).toHaveCount(0);
  await shot(player.page, "01-player-explorer-live");
});

test("entity window: a Storyteller UI rename lands in the Player's open window", async () => {
  const id = await createEntity({
    name: "Window Target",
    description: "first",
  });
  const explorer = windowNamed(player.page, "Explorer");
  await explorer
    .getByRole("toolbar", { name: "Characters" })
    .getByRole("button", { exact: true, name: "Window Target" })
    .dblclick();
  const playerWin = windowNamed(player.page, "Window Target");
  await expect(playerWin).toBeVisible();

  // Storyteller: open the same entity from their own Explorer and rename it
  // through the inline editor.
  const stExplorer = await openWindow(storyteller.page, "Explorer");
  await stExplorer
    .getByRole("toolbar", { name: "Characters" })
    .getByRole("button", { exact: true, name: "Window Target" })
    .dblclick();
  const stWin = windowNamed(storyteller.page, "Window Target");
  await expect(stWin).toBeVisible();
  await stWin.getByRole("button", { name: "Edit name", exact: true }).click();
  const nameInput = stWin.getByRole("textbox", { name: "Name", exact: true });
  await nameInput.fill("Window Renamed");

  record(
    "UI rename -> player's open entity window",
    await latency(
      () => nameInput.press("Enter"),
      () => expect(windowNamed(player.page, "Window Renamed")).toBeVisible(),
    ),
  );

  record(
    "description edit -> player's open entity window",
    await latency(
      () => updateEntity({ id, description: "second, live" }),
      () =>
        expect(windowNamed(player.page, "Window Renamed")).toContainText(
          "second, live",
        ),
    ),
  );

  // Hiding it while the Player has it open must take the content away.
  await updateEntity({ id, visibility: "STORYTELLER" });
  await expect(
    windowNamed(player.page, "Window Renamed").getByText("second, live"),
  ).toHaveCount(0);
  await expect(
    windowNamed(player.page, "Window Renamed").getByText(
      "This entity is no longer available.",
    ),
  ).toBeVisible();
  // ...under its last known name, not the one it was opened with.
  await expect(
    player.page.getByRole("dialog", { name: "Window Target" }),
  ).toHaveCount(0);
  await shot(player.page, "01-player-entity-hidden-while-open");

  // ...and revealing it again brings the content back without a reload.
  record(
    "entity re-revealed -> player's open window recovers",
    await latency(
      () => updateEntity({ id, visibility: "PUBLIC" }),
      () =>
        expect(windowNamed(player.page, "Window Renamed")).toContainText(
          "second, live",
        ),
    ),
  );
  await windowNamed(player.page, "Window Renamed")
    .getByRole("button", { name: "Close Window Renamed" })
    .click();
  await stWin.page().keyboard.press("Escape");
});

test("notes: shared notes appear, private notes never do", async () => {
  const explorer = windowNamed(player.page, "Explorer");
  await explorer.getByRole("treeitem", { name: /^Notes/ }).click();
  const pane = explorer.getByRole("toolbar", { name: "Notes" });

  let noteId = "";
  record(
    "note create -> player explorer",
    await latency(
      async () => {
        const d = await g<{ createNote: { id: string } }>(
          `mutation($i: CreateNoteInput!) { createNote(input: $i) { id } }`,
          { i: { campaignId, title: "Handout One", content: "the clue" } },
        );
        noteId = d.createNote.id;
      },
      () =>
        expect(
          pane.getByRole("button", { exact: true, name: "Handout One" }),
        ).toBeVisible(),
    ),
  );
  record(
    "note rename -> player explorer",
    await latency(
      () =>
        g(`mutation($i: UpdateNoteInput!) { updateNote(input: $i) { id } }`, {
          i: { id: noteId, title: "Handout Renamed" },
        }),
      () =>
        expect(
          pane.getByRole("button", { exact: true, name: "Handout Renamed" }),
        ).toBeVisible(),
    ),
  );
  record(
    "note made private -> gone for player",
    await latency(
      () =>
        g(`mutation($i: UpdateNoteInput!) { updateNote(input: $i) { id } }`, {
          i: { id: noteId, visibility: "PRIVATE" },
        }),
      () =>
        expect(
          pane.getByRole("button", { exact: true, name: "Handout Renamed" }),
        ).toHaveCount(0),
    ),
  );
  await g(`mutation($i: CreateNoteInput!) { createNote(input: $i) { id } }`, {
    i: {
      campaignId,
      title: "GM Prep",
      content: "spoilers",
      visibility: "PRIVATE",
    },
  });
  await player.page.waitForTimeout(1500);
  await expect(explorer.getByText("GM Prep")).toHaveCount(0);
});

test("timeline events: create, rename, hide, reveal", async () => {
  const timeline = await openWindow(player.page, "Timeline");
  let id = "";
  record(
    "event create -> player timeline",
    await latency(
      async () => {
        const d = await g<{ createEvent: { id: string } }>(
          `mutation($i: CreateEventInput!) { createEvent(input: $i) { id } }`,
          { i: { campaignId, title: "The Fire", occurredAt: "Day 1" } },
        );
        id = d.createEvent.id;
      },
      () => expect(timeline.getByText("The Fire")).toBeVisible(),
    ),
  );
  const update = (i: Record<string, unknown>) =>
    g(`mutation($i: UpdateEventInput!) { updateEvent(input: $i) { id } }`, {
      i: { id, ...i },
    });
  record(
    "event rename -> player timeline",
    await latency(
      () => update({ title: "The Great Fire" }),
      () => expect(timeline.getByText("The Great Fire")).toBeVisible(),
    ),
  );
  record(
    "event hide -> gone for player",
    await latency(
      () => update({ visibility: "STORYTELLER" }),
      () => expect(timeline.getByText("The Great Fire")).toHaveCount(0),
    ),
  );
  record(
    "event reveal -> back for player",
    await latency(
      () => update({ visibility: "PUBLIC" }),
      () => expect(timeline.getByText("The Great Fire")).toBeVisible(),
    ),
  );
  await g(`mutation($i: CreateEventInput!) { createEvent(input: $i) { id } }`, {
    i: {
      campaignId,
      title: "Secret Ritual",
      occurredAt: "Day 2",
      visibility: "STORYTELLER",
    },
  });
  await player.page.waitForTimeout(1500);
  await expect(timeline.getByText("Secret Ritual")).toHaveCount(0);
});

test("sessions: create and summary edit", async () => {
  const sessions = await openWindow(player.page, "Sessions");
  let id = "";
  record(
    "session create -> player sessions",
    await latency(
      async () => {
        const d = await g<{ createSession: { id: string } }>(
          `mutation($i: CreateSessionInput!) { createSession(input: $i) { id } }`,
          {
            i: { campaignId, date: "2026-11-01", summary: "Arrived in Harrow" },
          },
        );
        id = d.createSession.id;
      },
      () => expect(sessions.getByText("Arrived in Harrow")).toBeVisible(),
    ),
  );
  record(
    "session summary edit -> player sessions",
    await latency(
      () =>
        g(
          `mutation($i: UpdateSessionInput!) { updateSession(input: $i) { id } }`,
          {
            i: { id, summary: "Arrived in Saltmouth" },
          },
        ),
      () => expect(sessions.getByText("Arrived in Saltmouth")).toBeVisible(),
    ),
  );
});

test("maps: map, pins and territories follow visibility", async () => {
  const map = await g<{ createMap: { id: string } }>(
    `mutation($c: ID!, $n: String!) { createMap(campaignId: $c, name: $n, visibility: PUBLIC) { id } }`,
    { c: campaignId, n: "Harrow" },
  );
  const mapId = map.createMap.id;
  const maps = await openWindow(player.page, "Maps");
  await expect(
    maps.getByRole("button", { exact: true, name: "Harrow" }).first(),
  ).toBeVisible();

  let markerId = "";
  record(
    "marker create -> player map",
    await latency(
      async () => {
        const d = await g<{ createMarker: { id: string } }>(
          `mutation($i: CreateMarkerInput!) { createMarker(input: $i) { id } }`,
          { i: { campaignId, mapId, name: "Old Mill", lat: 0, lng: 0 } },
        );
        markerId = d.createMarker.id;
      },
      () => expect(maps.locator(".leaflet-marker-icon")).toHaveCount(1),
    ),
  );
  record(
    "marker hidden -> gone for player",
    await latency(
      () =>
        g(
          `mutation($i: UpdateMarkerInput!) { updateMarker(input: $i) { id } }`,
          {
            i: { id: markerId, visibility: "STORYTELLER" },
          },
        ),
      () => expect(maps.locator(".leaflet-marker-icon")).toHaveCount(0),
    ),
  );
  const square = JSON.stringify({
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [0, 10],
        [10, 10],
        [10, 0],
        [0, 0],
      ],
    ],
  });
  record(
    "territory create -> player map",
    await latency(
      () =>
        g(
          `mutation($i: CreateTerritoryInput!) { createTerritory(input: $i) { id } }`,
          {
            i: {
              campaignId,
              mapId,
              name: "Miskatonic",
              type: "District",
              geometry: square,
            },
          },
        ),
      () => expect(maps.locator("path.leaflet-interactive")).toHaveCount(1),
    ),
  );
  await shot(player.page, "01-player-map-live");
});

test("relationships: an edge appears on the open graph", async () => {
  const a = await createEntity({ name: "Rel Source" });
  const b = await createEntity({ name: "Rel Target" });
  const graph = await openWindow(player.page, "Relationships");
  await expect(graph.getByText("Rel Source")).toBeVisible();
  let relId = "";
  record(
    "relationship create -> player graph",
    await latency(
      async () => {
        const d = await g<{ createRelationship: { id: string } }>(
          `mutation($i: CreateRelationshipInput!) { createRelationship(input: $i) { id } }`,
          {
            i: {
              campaignId,
              sourceEntityId: a,
              targetEntityId: b,
              type: "rival of",
            },
          },
        );
        relId = d.createRelationship.id;
      },
      () => expect(graph.getByText("rival of")).toBeVisible(),
    ),
  );
  record(
    "relationship hidden -> gone for player",
    await latency(
      () =>
        g(
          `mutation($i: UpdateRelationshipInput!) { updateRelationship(input: $i) { id } }`,
          {
            i: { id: relId, visibility: "STORYTELLER" },
          },
        ),
      () => expect(graph.getByText("rival of")).toHaveCount(0),
    ),
  );
  await shot(player.page, "01-player-graph-live");
});
