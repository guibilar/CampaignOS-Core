import { describe, expect, it } from "vitest";
import {
  buildCampaignClonePlan,
  type CloneSourceContent,
} from "./campaignClonePlan";

const OWNER_ID = "owner-user";
const OTHER_USER_ID = "other-user";

function makeIdFactory() {
  let next = 0;
  return () => `new-${next++}`;
}

function emptySource(): CloneSourceContent {
  return {
    campaign: {
      id: "source-campaign",
      description: "Prep notes for the coast",
      disabledWindows: ["diceRolls"],
      combatMode: "MANUAL",
      combatTurnSeconds: 45,
      requireSheetApproval: true,
      systemId: "lanternfall",
    },
    entities: [],
    tags: [],
    entityTags: [],
    relationships: [],
    notes: [],
    noteLinks: [],
    attachments: [],
    events: [],
    eventParticipants: [],
    maps: [],
    markers: [],
    territories: [],
    counters: [],
    counterSteps: [],
    timers: [],
    audioTracks: [],
    theme: null,
  };
}

function entity(
  id: string,
  overrides: Partial<CloneSourceContent["entities"][number]> = {},
): CloneSourceContent["entities"][number] {
  return {
    id,
    type: "NPC",
    category: "CHARACTER",
    isPlayerCharacter: false,
    hiddenFromGraph: false,
    name: `Entity ${id}`,
    description: null,
    icon: null,
    image: null,
    color: null,
    extensionValues: { hp: 10 },
    visibility: "PUBLIC",
    deletedAt: null,
    ...overrides,
  };
}

function note(
  id: string,
  overrides: Partial<CloneSourceContent["notes"][number]> = {},
): CloneSourceContent["notes"][number] {
  return {
    id,
    authorId: OWNER_ID,
    parentNoteId: null,
    title: `Note ${id}`,
    content: "text",
    visibility: "SHARED",
    deletedAt: null,
    ...overrides,
  };
}

function plan(
  source: CloneSourceContent,
  targetKind?: "CAMPAIGN" | "SCENARIO",
) {
  return buildCampaignClonePlan(source, {
    cloningUserId: OWNER_ID,
    targetName: "The Clone",
    targetKind: targetKind ?? "CAMPAIGN",
    idFactory: makeIdFactory(),
  });
}

describe("buildCampaignClonePlan", () => {
  it("builds the campaign row from source settings plus the requested identity", () => {
    const result = plan(emptySource(), "SCENARIO");

    expect(result.inserts.campaign).toMatchObject({
      id: result.campaignId,
      name: "The Clone",
      description: "Prep notes for the coast",
      disabledWindows: ["diceRolls"],
      combatMode: "MANUAL",
      combatTurnSeconds: 45,
      // Approval mode is a standing rule of the table, like combat mode.
      requireSheetApproval: true,
      systemId: "lanternfall",
      kind: "SCENARIO",
    });
    expect(result.inserts.member).toMatchObject({
      campaignId: result.campaignId,
      userId: OWNER_ID,
      role: "OWNER",
    });
  });

  it("prefers an explicit target description over the source's", () => {
    const result = buildCampaignClonePlan(emptySource(), {
      cloningUserId: OWNER_ID,
      targetName: "The Clone",
      targetDescription: "Fresh table, same prep",
      targetKind: "CAMPAIGN",
      idFactory: makeIdFactory(),
    });

    expect(result.inserts.campaign.description).toBe("Fresh table, same prep");
  });

  it("gives the clone no description when the target's is explicitly null", () => {
    const result = buildCampaignClonePlan(emptySource(), {
      cloningUserId: OWNER_ID,
      targetName: "The Clone",
      targetDescription: null,
      targetKind: "CAMPAIGN",
      idFactory: makeIdFactory(),
    });

    expect(result.inserts.campaign.description).toBeNull();
  });

  it("clones entities with fresh ids, no owner, and never as PCs", () => {
    const source = emptySource();
    source.entities = [entity("e1", { extensionValues: { san: 45 } })];

    const result = plan(source);

    expect(result.inserts.entities).toHaveLength(1);
    const cloned = result.inserts.entities[0];
    expect(cloned.id).not.toBe("e1");
    expect(cloned.campaignId).toBe(result.campaignId);
    expect(cloned.ownerUserId).toBeNull();
    expect(cloned.isPlayerCharacter).toBe(false);
    expect(cloned.extensionValues).toEqual({ san: 45 });
  });

  it("drops player characters and cascades like their hard delete would", () => {
    const source = emptySource();
    source.entities = [
      entity("pc", { isPlayerCharacter: true }),
      entity("npc"),
    ];
    source.relationships = [
      {
        sourceEntityId: "pc",
        targetEntityId: "npc",
        type: "ally",
        description: null,
        visibility: "PUBLIC",
        concealedEndpoint: null,
        deletedAt: null,
      },
    ];
    source.events = [
      {
        id: "ev1",
        title: "Ambush",
        description: null,
        occurredAt: "Day 1",
        visibility: "PUBLIC",
        sortOrder: 1,
        image: null,
      },
    ];
    source.eventParticipants = [
      { eventId: "ev1", entityId: "pc", role: "victim" },
      { eventId: "ev1", entityId: "npc", role: "witness" },
    ];
    source.maps = [
      {
        id: "m1",
        name: "Coast",
        imageUrl: null,
        imageFileName: null,
        imageMimeType: null,
        imageSizeBytes: null,
        imageWidth: null,
        imageHeight: null,
      },
    ];
    source.markers = [
      {
        mapId: "m1",
        entityId: "pc",
        name: "Last seen",
        lat: 1,
        lng: 2,
        description: null,
      },
    ];
    source.notes = [note("n1")];
    source.noteLinks = [
      { noteId: "n1", targetEntityId: "pc", targetNoteId: null },
    ];

    const result = plan(source);

    expect(result.inserts.entities.map((e) => e.name)).toEqual(["Entity npc"]);
    expect(result.inserts.relationships).toHaveLength(0);
    expect(result.inserts.events).toHaveLength(1);
    expect(result.inserts.eventParticipants).toHaveLength(1);
    expect(result.inserts.eventParticipants[0].role).toBe("witness");
    // Marker survives with the link nulled — mirrors onDelete: SetNull.
    expect(result.inserts.markers).toHaveLength(1);
    expect(result.inserts.markers[0].entityId).toBeNull();
    expect(result.inserts.noteLinks).toHaveLength(0);
  });

  it("keeps map, marker and territory visibility, defaulting older snapshots to PUBLIC", () => {
    const source = emptySource();
    const baseMap = {
      name: "Coast",
      imageUrl: null,
      imageFileName: null,
      imageMimeType: null,
      imageSizeBytes: null,
      imageWidth: null,
      imageHeight: null,
    };
    source.maps = [
      { ...baseMap, id: "hidden", visibility: "STORYTELLER" },
      { ...baseMap, id: "legacy" },
    ];
    source.markers = [
      {
        mapId: "legacy",
        entityId: null,
        name: "Cache",
        lat: 1,
        lng: 2,
        description: null,
        visibility: "STORYTELLER",
      },
    ];
    source.territories = [
      {
        mapId: "hidden",
        entityId: null,
        name: "Vale",
        type: "region",
        geometry: {},
        description: null,
      },
    ];

    const result = plan(source);

    expect(result.inserts.maps.map((m) => m.visibility)).toEqual([
      "STORYTELLER",
      "PUBLIC",
    ]);
    expect(result.inserts.markers[0].visibility).toBe("STORYTELLER");
    expect(result.inserts.territories[0].visibility).toBe("PUBLIC");
  });

  it("drops soft-deleted entities, relationships, and notes", () => {
    const source = emptySource();
    source.entities = [
      entity("gone", { deletedAt: new Date() }),
      entity("kept"),
    ];
    source.notes = [note("dead", { deletedAt: new Date() }), note("alive")];
    source.relationships = [
      {
        sourceEntityId: "kept",
        targetEntityId: "kept",
        type: "self",
        description: null,
        visibility: "PUBLIC",
        concealedEndpoint: null,
        deletedAt: new Date(),
      },
    ];

    const result = plan(source);

    expect(result.inserts.entities.map((e) => e.name)).toEqual(["Entity kept"]);
    expect(result.inserts.notes.map((n) => n.title)).toEqual(["Note alive"]);
    expect(result.inserts.relationships).toHaveLength(0);
  });

  it("drops TARGETED relationships and TARGETED notes with their subtrees", () => {
    const source = emptySource();
    source.entities = [entity("a"), entity("b")];
    source.relationships = [
      {
        sourceEntityId: "a",
        targetEntityId: "b",
        type: "secret",
        description: null,
        visibility: "TARGETED",
        concealedEndpoint: "TARGET",
        deletedAt: null,
      },
      {
        sourceEntityId: "a",
        targetEntityId: "b",
        type: "public",
        description: null,
        visibility: "STORYTELLER",
        concealedEndpoint: null,
        deletedAt: null,
      },
    ];
    source.notes = [
      note("reveal", { visibility: "TARGETED" }),
      note("child-of-reveal", { parentNoteId: "reveal" }),
      note("grandchild", { parentNoteId: "child-of-reveal" }),
      note("kept"),
    ];
    source.attachments = [
      {
        noteId: "child-of-reveal",
        url: "/uploads/child-of-reveal/f.png",
        fileName: "f.png",
        mimeType: "image/png",
        sizeBytes: 10,
      },
    ];

    const result = plan(source);

    expect(result.inserts.relationships.map((r) => r.type)).toEqual(["public"]);
    expect(result.inserts.notes.map((n) => n.title)).toEqual(["Note kept"]);
    expect(result.inserts.attachments).toHaveLength(0);
    expect(result.fileCopies).toHaveLength(0);
  });

  it("keeps SHARED notes from anyone and PRIVATE notes only from the Storyteller tier", () => {
    const source = emptySource();
    source.members = [
      { userId: OWNER_ID, role: "OWNER" },
      { userId: "co-storyteller", role: "CO_STORYTELLER" },
      { userId: "storyteller", role: "STORYTELLER" },
      { userId: OTHER_USER_ID, role: "PLAYER" },
      { userId: "observer", role: "OBSERVER" },
    ];
    source.notes = [
      note("mine-private", { visibility: "PRIVATE", authorId: OWNER_ID }),
      note("co-prep", { visibility: "PRIVATE", authorId: "co-storyteller" }),
      note("st-prep", { visibility: "PRIVATE", authorId: "storyteller" }),
      note("player-journal", {
        visibility: "PRIVATE",
        authorId: OTHER_USER_ID,
      }),
      note("observer-journal", {
        visibility: "PRIVATE",
        authorId: "observer",
      }),
      note("former-member", { visibility: "PRIVATE", authorId: "gone" }),
      note("theirs-shared", { authorId: OTHER_USER_ID }),
    ];

    const result = plan(source);

    expect(result.inserts.notes.map((n) => n.title).sort()).toEqual([
      "Note co-prep",
      "Note mine-private",
      "Note st-prep",
      "Note theirs-shared",
    ]);
    // Every kept note is re-authored to the cloning user (authorId is a
    // required FK and the source author may not exist in the new campaign).
    expect(result.inserts.notes.every((n) => n.authorId === OWNER_ID)).toBe(
      true,
    );
  });

  it("keeps only the cloner's PRIVATE notes when no roster is supplied", () => {
    const source = emptySource();
    source.notes = [
      note("mine-private", { visibility: "PRIVATE", authorId: OWNER_ID }),
      note("theirs-private", {
        visibility: "PRIVATE",
        authorId: OTHER_USER_ID,
      }),
    ];

    expect(plan(source).inserts.notes.map((n) => n.title)).toEqual([
      "Note mine-private",
    ]);
  });

  it("orders notes parent-before-child and remaps the parent link", () => {
    const source = emptySource();
    source.notes = [
      note("grandchild", { parentNoteId: "child" }),
      note("child", { parentNoteId: "root" }),
      note("root"),
    ];

    const result = plan(source);

    expect(result.inserts.notes.map((n) => n.title)).toEqual([
      "Note root",
      "Note child",
      "Note grandchild",
    ]);
    const [root, child, grandchild] = result.inserts.notes;
    expect(root.parentNoteId).toBeNull();
    expect(child.parentNoteId).toBe(root.id);
    expect(grandchild.parentNoteId).toBe(child.id);
  });

  it("remaps note links across both entity and note targets", () => {
    const source = emptySource();
    source.entities = [entity("e1")];
    source.notes = [note("n1"), note("n2")];
    source.noteLinks = [
      { noteId: "n1", targetEntityId: "e1", targetNoteId: null },
      { noteId: "n1", targetEntityId: null, targetNoteId: "n2" },
    ];

    const result = plan(source);

    const newEntityId = result.inserts.entities[0].id;
    const newNoteIds = result.inserts.notes.map((n) => n.id);
    expect(result.inserts.noteLinks).toHaveLength(2);
    expect(result.inserts.noteLinks[0].targetEntityId).toBe(newEntityId);
    expect(newNoteIds).toContain(result.inserts.noteLinks[1].targetNoteId);
  });

  it("rewrites the ids inside note wiki-links to the clone's own", () => {
    const source = emptySource();
    source.entities = [entity("e1")];
    source.notes = [
      note("n1", {
        content:
          "Meet [[Armitage|entity:e1]], see [[Notes| note : n2]], " +
          "ask [[Tobin|entity:gone]] and [[Harrow]].",
      }),
      note("n2"),
    ];

    const result = plan(source);

    const newEntityId = result.inserts.entities[0].id as string;
    const newN2 = result.inserts.notes.find((n) => n.title === "Note n2")
      ?.id as string;
    expect(result.inserts.notes[0].content).toBe(
      `Meet [[Armitage|entity:${newEntityId}]], see [[Notes| note : ${newN2}]], ` +
        "ask [[Tobin]] and [[Harrow]].",
    );
  });

  it("rewrites the target, not the label, when the label contains the id", () => {
    const source = emptySource();
    source.entities = [entity("e1")];
    source.notes = [note("n1", { content: "See [[e1|entity:e1]]." })];

    const result = plan(source);

    const newEntityId = result.inserts.entities[0].id as string;
    expect(result.inserts.notes[0].content).toBe(
      `See [[e1|entity:${newEntityId}]].`,
    );
  });

  it("drops a parentNoteId cycle instead of overflowing the stack", () => {
    const source = emptySource();
    source.notes = [
      note("a", { parentNoteId: "b" }),
      note("b", { parentNoteId: "a" }),
      note("c"),
    ];

    const result = plan(source);

    expect(result.inserts.notes.map((n) => n.title)).toEqual(["Note c"]);
  });

  it("clones the audio library under the new campaign, files included", () => {
    const source = emptySource();
    source.audioTracks = [
      {
        name: "Rain",
        url: "/uploads/source-campaign/rain.ogg",
        fileName: "rain.ogg",
        mimeType: "audio/ogg",
        sizeBytes: 1234,
        durationSeconds: 10.4,
      },
      {
        name: "Foreign",
        url: "/uploads/other-campaign/stolen.mp3",
        fileName: "stolen.mp3",
        mimeType: "audio/mpeg",
        sizeBytes: 99,
        durationSeconds: 3,
      },
    ];

    const result = plan(source);

    expect(result.inserts.audioTracks).toHaveLength(1);
    const track = result.inserts.audioTracks[0];
    expect(track).toMatchObject({
      campaignId: result.campaignId,
      name: "Rain",
      durationSeconds: 10.4,
    });
    expect(track.url).toMatch(
      new RegExp(`^/uploads/${result.campaignId}/[^/]+\\.ogg$`),
    );
    expect(result.fileCopies).toContainEqual({
      sourceUrl: "/uploads/source-campaign/rain.ogg",
      targetUrl: track.url,
    });
  });

  it("clones tags and only the entity-tag rows whose entity survived", () => {
    const source = emptySource();
    source.entities = [
      entity("kept"),
      entity("pc", { isPlayerCharacter: true }),
    ];
    source.tags = [{ id: "t1", name: "coastal" }];
    source.entityTags = [
      { entityId: "kept", tagId: "t1" },
      { entityId: "pc", tagId: "t1" },
    ];

    const result = plan(source);

    expect(result.inserts.tags).toHaveLength(1);
    expect(result.inserts.entityTags).toHaveLength(1);
    expect(result.inserts.entityTags[0].tagId).toBe(result.inserts.tags[0].id);
    expect(result.inserts.entityTags[0].entityId).toBe(
      result.inserts.entities[0].id,
    );
  });

  it("copies only the tags a kept entity still carries", () => {
    const source = emptySource();
    source.entities = [
      entity("kept"),
      entity("pc", { isPlayerCharacter: true }),
      entity("gone", { deletedAt: new Date("2026-01-01T00:00:00Z") }),
    ];
    source.tags = [
      { id: "t-shared", name: "coastal" },
      { id: "t-pc-only", name: "cursed-bloodline" },
      { id: "t-unused", name: "orphan" },
    ];
    source.entityTags = [
      { entityId: "kept", tagId: "t-shared" },
      { entityId: "pc", tagId: "t-shared" },
      { entityId: "pc", tagId: "t-pc-only" },
      { entityId: "gone", tagId: "t-unused" },
    ];

    const result = plan(source);

    expect(result.inserts.tags.map((tag) => tag.name)).toEqual(["coastal"]);
    expect(result.inserts.entityTags).toHaveLength(1);
    expect(result.inserts.entityTags[0].tagId).toBe(result.inserts.tags[0].id);
  });

  it("keeps events but detaches them from sessions, which are never cloned", () => {
    const source = emptySource();
    source.events = [
      {
        id: "ev1",
        title: "Storm",
        description: null,
        occurredAt: "Night 3",
        visibility: "STORYTELLER",
        sortOrder: 6,
        image: null,
      },
    ];

    const result = plan(source);

    expect(result.inserts.events).toHaveLength(1);
    expect(result.inserts.events[0].sessionId).toBeNull();
    expect(result.inserts.events[0].occurredAt).toBe("Night 3");
    // A hidden event must not resurface as PUBLIC in the clone.
    expect(result.inserts.events[0].visibility).toBe("STORYTELLER");
    // Nor may its position be re-derived: the timeline's hand-built order is
    // most of what a scenario is worth.
    expect(result.inserts.events[0].sortOrder).toBe(6);
  });

  it("plans file copies under the NEW owning row's id for every image kind", () => {
    const source = emptySource();
    source.entities = [entity("e1", { image: "/uploads/e1/portrait.png" })];
    source.notes = [note("n1")];
    source.attachments = [
      {
        noteId: "n1",
        url: "/uploads/n1/handout.jpg",
        fileName: "handout.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 5,
      },
    ];
    source.maps = [
      {
        id: "m1",
        name: "Manor",
        imageUrl: "/uploads/m1/floorplan.webp",
        imageFileName: "floorplan.webp",
        imageMimeType: "image/webp",
        imageSizeBytes: 9,
        imageWidth: 100,
        imageHeight: 80,
      },
    ];
    source.theme = {
      presetKey: "midnight",
      timerSoundKey: "lantern-bell",
      backgroundImageUrl: "/uploads/source-campaign/bg.gif",
      backgroundImageFileName: "bg.gif",
      backgroundImageMimeType: "image/gif",
      backgroundImageSizeBytes: 7,
      backgroundImageWidth: 10,
      backgroundImageHeight: 10,
    };

    const result = plan(source);

    const newEntityId = result.inserts.entities[0].id;
    const newNoteId = result.inserts.notes[0].id;
    const newMapId = result.inserts.maps[0].id;

    expect(result.fileCopies).toHaveLength(4);
    expect(result.inserts.entities[0].image).toMatch(
      new RegExp(`^/uploads/${newEntityId}/new-\\d+\\.png$`),
    );
    expect(result.inserts.attachments[0].url).toMatch(
      new RegExp(`^/uploads/${newNoteId}/new-\\d+\\.jpg$`),
    );
    expect(result.inserts.maps[0].imageUrl).toMatch(
      new RegExp(`^/uploads/${newMapId}/new-\\d+\\.webp$`),
    );
    expect(result.inserts.theme?.backgroundImageUrl).toMatch(
      new RegExp(`^/uploads/${result.campaignId}/new-\\d+\\.gif$`),
    );
    for (const copy of result.fileCopies) {
      expect(copy.targetUrl).not.toBe(copy.sourceUrl);
    }
  });

  it("passes non-clonable image urls through unchanged instead of failing", () => {
    const source = emptySource();
    source.entities = [
      entity("e1", { image: "https://example.com/external.png" }),
      entity("e2", { image: "/uploads/e2/../escape.png" }),
    ];

    const result = plan(source);

    expect(result.fileCopies).toHaveLength(0);
    expect(result.inserts.entities.map((e) => e.image)).toEqual([
      "https://example.com/external.png",
      "/uploads/e2/../escape.png",
    ]);
  });

  it("copies an event's own image but never one from a foreign upload dir", () => {
    // Same invariant the entity-image test pins, on the newest image column:
    // a legit upload lives under its OWN row's id, so a crafted path into
    // another row's directory must be carried through rather than byte-copied
    // into the cloner's space.
    const source = emptySource();
    source.events = [
      {
        id: "ev-mine",
        title: "Mine",
        description: null,
        occurredAt: "Day 1",
        visibility: "PUBLIC",
        sortOrder: 1,
        image: "/uploads/ev-mine/scene.png",
      },
      {
        id: "ev-evil",
        title: "Evil",
        description: null,
        occurredAt: "Day 2",
        visibility: "PUBLIC",
        sortOrder: 2,
        image: "/uploads/victim-event/secret.png",
      },
    ];

    const result = plan(source);
    const [mine, evil] = result.inserts.events;

    expect(mine.image).toMatch(/^\/uploads\/[^/]+\/new-\d+\.png$/);
    // Copied under the NEW event's id, so uploadsStaticHandler can resolve it.
    expect(mine.image).toContain(`/uploads/${mine.id}/`);
    expect(result.fileCopies).toContainEqual({
      sourceUrl: "/uploads/ev-mine/scene.png",
      targetUrl: mine.image,
    });

    expect(evil.image).toBe("/uploads/victim-event/secret.png");
    expect(
      result.fileCopies.some(
        (c) => c.sourceUrl === "/uploads/victim-event/secret.png",
      ),
    ).toBe(false);
  });

  it("refuses to copy an image that points at another row's upload dir", () => {
    // The security invariant: a legit upload lives under its OWN row's id.
    // A crafted entity.image pointing at a foreign /uploads/<other>/ dir must
    // NOT be byte-copied (that would launder a cross-tenant file into the
    // cloner's own space, past uploadsStaticHandler's owner check). It is
    // carried through unchanged instead — an unauthorized reference for the
    // new owner, never a copied file.
    const source = emptySource();
    source.entities = [
      entity("mine", { image: "/uploads/mine/self.png" }),
      entity("evil", { image: "/uploads/victim-entity/secret.png" }),
    ];

    const result = plan(source);

    // Only the self-owned image is copied.
    expect(result.fileCopies).toHaveLength(1);
    expect(result.fileCopies[0].sourceUrl).toBe("/uploads/mine/self.png");

    const [mineRow, evilRow] = result.inserts.entities;
    expect(mineRow.image).toMatch(/^\/uploads\/[^/]+\/new-\d+\.png$/);
    // The foreign URL is passed through verbatim — no copy planned for it.
    expect(evilRow.image).toBe("/uploads/victim-entity/secret.png");
    expect(
      result.fileCopies.some(
        (c) => c.sourceUrl === "/uploads/victim-entity/secret.png",
      ),
    ).toBe(false);
  });

  it("refuses to copy a map/attachment/theme image from a foreign owner dir", () => {
    const source = emptySource();
    source.notes = [note("n1")];
    source.attachments = [
      {
        noteId: "n1",
        url: "/uploads/other-note/leak.jpg",
        fileName: "leak.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 5,
      },
    ];
    source.maps = [
      {
        id: "m1",
        name: "Manor",
        imageUrl: "/uploads/other-map/leak.webp",
        imageFileName: "leak.webp",
        imageMimeType: "image/webp",
        imageSizeBytes: 9,
        imageWidth: 10,
        imageHeight: 10,
      },
    ];
    source.theme = {
      presetKey: "midnight",
      timerSoundKey: "default",
      backgroundImageUrl: "/uploads/other-campaign/leak.gif",
      backgroundImageFileName: "leak.gif",
      backgroundImageMimeType: "image/gif",
      backgroundImageSizeBytes: 7,
      backgroundImageWidth: 10,
      backgroundImageHeight: 10,
    };

    const result = plan(source);

    expect(result.fileCopies).toHaveLength(0);
    expect(result.inserts.attachments[0].url).toBe(
      "/uploads/other-note/leak.jpg",
    );
    expect(result.inserts.maps[0].imageUrl).toBe(
      "/uploads/other-map/leak.webp",
    );
    expect(result.inserts.theme?.backgroundImageUrl).toBe(
      "/uploads/other-campaign/leak.gif",
    );
  });

  it("copies a map image that predates multiple maps (stored under the campaign)", () => {
    // The migration that introduced maps carried the old campaign-scoped
    // MapImage url over as-is. Passing it through left the clone pointing at
    // the source campaign's file — unreadable to the clone's members, and
    // deleted from under the source when the clone replaced its image.
    const source = emptySource();
    source.maps = [
      {
        id: "m1",
        name: "Main Map",
        imageUrl: "/uploads/source-campaign/legacy.webp",
        imageFileName: "legacy.webp",
        imageMimeType: "image/webp",
        imageSizeBytes: 9,
        imageWidth: 10,
        imageHeight: 10,
      },
    ];

    const result = plan(source);
    const newMapId = result.inserts.maps[0].id;

    expect(result.fileCopies).toEqual([
      {
        sourceUrl: "/uploads/source-campaign/legacy.webp",
        targetUrl: expect.stringMatching(
          new RegExp(`^/uploads/${newMapId}/new-\\d+\\.webp$`),
        ),
      },
    ]);
    expect(result.inserts.maps[0].imageUrl).toBe(
      result.fileCopies[0].targetUrl,
    );
  });

  it("never leaks a source id into the plan", () => {
    const source = emptySource();
    source.entities = [entity("e1"), entity("e2")];
    source.tags = [{ id: "t1", name: "x" }];
    source.entityTags = [{ entityId: "e1", tagId: "t1" }];
    source.relationships = [
      {
        sourceEntityId: "e1",
        targetEntityId: "e2",
        type: "rival",
        description: null,
        visibility: "PUBLIC",
        concealedEndpoint: null,
        deletedAt: null,
      },
    ];
    source.notes = [note("n1"), note("n2", { parentNoteId: "n1" })];
    source.noteLinks = [
      { noteId: "n2", targetEntityId: "e1", targetNoteId: null },
    ];
    source.events = [
      {
        id: "ev1",
        title: "t",
        description: null,
        occurredAt: "1",
        visibility: "PUBLIC",
        sortOrder: 1,
        image: null,
      },
    ];
    source.eventParticipants = [{ eventId: "ev1", entityId: "e2", role: null }];
    source.maps = [
      {
        id: "m1",
        name: "map",
        imageUrl: null,
        imageFileName: null,
        imageMimeType: null,
        imageSizeBytes: null,
        imageWidth: null,
        imageHeight: null,
      },
    ];
    source.markers = [
      {
        mapId: "m1",
        entityId: "e1",
        name: "p",
        lat: 0,
        lng: 0,
        description: null,
      },
    ];
    source.territories = [
      {
        mapId: "m1",
        entityId: "e2",
        name: "z",
        type: "region",
        geometry: { type: "Polygon" },
        description: null,
      },
    ];

    const sourceIds = new Set(["e1", "e2", "t1", "n1", "n2", "ev1", "m1"]);
    const result = plan(source);

    const flat = JSON.stringify(result.inserts);
    for (const id of sourceIds) {
      expect(flat).not.toContain(`"${id}"`);
    }
  });

  it("clones counters with fresh ids and no progress", () => {
    const source = emptySource();
    source.counters = [
      {
        id: "c1",
        name: "Doom of Harrow",
        description: "The gate opens.",
        visibleToPlayers: true,
      },
    ];

    const result = plan(source);

    expect(result.inserts.counters).toHaveLength(1);
    const cloned = result.inserts.counters[0];
    expect(cloned.id).not.toBe("c1");
    expect(cloned.campaignId).toBe(result.campaignId);
    expect(cloned.name).toBe("Doom of Harrow");
    expect(cloned.description).toBe("The gate opens.");
    // A clock the table watched stays one the table watches.
    expect(cloned.visibleToPlayers).toBe(true);
    // Progress is deliberately absent so the column default (0) applies —
    // a fresh table starts its clocks empty.
    expect(cloned.filled).toBeUndefined();
  });

  it("clones counter steps onto their new counter, keeping consequences", () => {
    const source = emptySource();
    source.counters = [
      { id: "c1", name: "Doom", description: null, visibleToPlayers: false },
    ];
    source.counterSteps = [
      { counterId: "c1", index: 1, description: null },
      { counterId: "c1", index: 2, description: "Strange dreams begin" },
    ];

    const result = plan(source);

    const newCounterId = result.inserts.counters[0].id;
    expect(result.inserts.counterSteps).toHaveLength(2);
    expect(result.inserts.counterSteps[1]).toMatchObject({
      counterId: newCounterId,
      index: 2,
      description: "Strange dreams begin",
    });
  });

  it("drops steps whose counter didn't survive", () => {
    const source = emptySource();
    source.counterSteps = [{ counterId: "gone", index: 1, description: "x" }];

    expect(plan(source).inserts.counterSteps).toEqual([]);
  });

  it("clones timer definitions with fresh ids and no runtime state", () => {
    const source = emptySource();
    source.timers = [
      {
        label: "Ritual countdown",
        mode: "COUNTDOWN",
        durationSeconds: 600,
        visibleToPlayers: false,
        autoAdvanceTurn: false,
      },
      {
        label: "Turn clock",
        mode: "ROUND",
        durationSeconds: 30,
        visibleToPlayers: true,
        autoAdvanceTurn: true,
      },
    ];

    const result = plan(source);

    expect(result.inserts.timers).toHaveLength(2);
    expect(result.inserts.timers[0]).toMatchObject({
      campaignId: result.campaignId,
      label: "Ritual countdown",
      mode: "COUNTDOWN",
      durationSeconds: 600,
      visibleToPlayers: false,
    });
    // A round clock's auto-advance is a setting, like visibility — dropping
    // it left the cloned clock no longer advancing turns at zero.
    expect(result.inserts.timers[1]).toMatchObject({ autoAdvanceTurn: true });
    // Runtime state is deliberately absent so the column defaults apply — a
    // fresh table's clocks start stopped at zero on round 1, whatever the
    // source campaign's were doing when it was copied.
    for (const cloned of result.inserts.timers) {
      expect(cloned.state).toBeUndefined();
      expect(cloned.elapsedSeconds).toBeUndefined();
      expect(cloned.startedAt).toBeUndefined();
      expect(cloned.roundNumber).toBeUndefined();
    }
  });

  it("carries each row's createdAt over so list order survives the clone", () => {
    // Every list read in this app is ordered by createdAt. A clone written in
    // one transaction would otherwise stamp every row with the same instant,
    // leaving the order of entities, notes, pins and the rest to chance.
    const first = new Date("2026-01-01T10:00:00Z");
    const second = new Date("2026-01-02T10:00:00Z");
    const source = emptySource();
    source.entities = [
      entity("e1", { createdAt: first }),
      entity("e2", { createdAt: second }),
    ];
    source.notes = [
      note("n1", { createdAt: first }),
      note("n2", { createdAt: second }),
    ];

    const result = plan(source);

    expect(result.inserts.entities.map((row) => row.createdAt)).toEqual([
      first,
      second,
    ]);
    expect(result.inserts.notes.map((row) => row.createdAt)).toEqual([
      first,
      second,
    ]);
  });
});

describe("buildCampaignClonePlan — children read without their parent", () => {
  // The read used to run at READ COMMITTED, so a map/marker or
  // event/participant pair created mid-clone could arrive as the child alone.
  // Such a child is skipped instead of reaching createMany with an undefined
  // parent id (a masked internal error).
  it("skips markers, territories and participants whose parent isn't in the snapshot", () => {
    const source = emptySource();
    source.entities = [entity("npc")];
    source.markers = [
      {
        mapId: "missing-map",
        entityId: null,
        name: "Orphan pin",
        lat: 1,
        lng: 2,
        description: null,
      },
    ] as CloneSourceContent["markers"];
    source.territories = [
      {
        mapId: "missing-map",
        entityId: null,
        name: "Orphan zone",
        type: "district",
        geometry: { type: "Polygon", coordinates: [] },
        description: null,
      },
    ] as unknown as CloneSourceContent["territories"];
    source.eventParticipants = [
      { eventId: "missing-event", entityId: "npc", role: null },
    ];

    const result = plan(source);

    expect(result.inserts.markers).toHaveLength(0);
    expect(result.inserts.territories).toHaveLength(0);
    expect(result.inserts.eventParticipants).toHaveLength(0);
  });
});
