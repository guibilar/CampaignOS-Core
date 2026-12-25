import { describe, expect, it, vi } from "vitest";

import type { GraphQLContext } from "./context";
import type { CampaignDataChangedPayload } from "./pubsub";
import {
  audienceOf,
  publishChangedRows,
  withChangeBroadcast,
} from "./changeBroadcast";

interface Published {
  channel: string;
  scopeId: string;
  payload: CampaignDataChangedPayload;
}

function contextWith(currentUserId: string | null = "user-1") {
  const published: Published[] = [];
  const context = {
    currentUserId,
    pubSub: {
      publish: (channel: string, scopeId: string, payload: unknown) => {
        published.push({
          channel,
          scopeId,
          payload: payload as CampaignDataChangedPayload,
        });
      },
      subscribe: () => {
        throw new Error("not used");
      },
    },
  } as unknown as GraphQLContext;

  return { context, published };
}

/** An aggregate as the wrapper reads one: getters, not fields. */
function fakeEntity(overrides: Record<string, unknown> = {}) {
  return {
    Id: { toString: () => "entity-1" },
    CampaignId: "campaign-1",
    Visibility: "PUBLIC",
    ...overrides,
  };
}

function wrap(field: string, resolver: (...args: never[]) => unknown) {
  const [wrapped] = withChangeBroadcast([{ Mutation: { [field]: resolver } }]);

  return (wrapped as { Mutation: Record<string, CallableFunction> }).Mutation[
    field
  ];
}

describe("withChangeBroadcast", () => {
  it("publishes a ping scoped to the changed row's campaign", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("createEntity", async () => fakeEntity());

    await resolver(
      null,
      { input: { campaignId: "campaign-1" } },
      context,
      null,
    );

    expect(published).toHaveLength(1);
    expect(published[0].channel).toBe("campaignDataChanged");
    expect(published[0].scopeId).toBe("campaign-1");
    expect(published[0].payload).toMatchObject({
      campaignId: "campaign-1",
      resource: "ENTITY",
      action: "CREATED",
      id: "entity-1",
      actorUserId: "user-1",
    });
  });

  // A relationship is only as visible as its endpoints, so revealing or hiding
  // an entity changes which edges players can see.
  it.each([
    ["visibility", { visibility: "STORYTELLER" }],
    ["ownerUserId", { ownerUserId: null }],
    ["isPlayerCharacter", { isPlayerCharacter: false }],
    ["category", { category: "LOCATION" }],
  ])(
    "tells relationship surfaces to re-read when an update changes %s",
    async (_field, change) => {
      const { context, published } = contextWith();
      const resolver = wrap("updateEntity", async () =>
        fakeEntity({ Visibility: "STORYTELLER" }),
      );

      await resolver(
        null,
        { input: { id: "entity-1", ...change } },
        context,
        null,
      );

      expect(
        published.map(({ payload }) => [
          payload.resource,
          payload.action,
          payload.id,
        ]),
      ).toEqual([
        ["ENTITY", "UPDATED", "entity-1"],
        // Names no relationship (and no entity), so it discloses nothing
        // about the hidden NPC whose edges just left players' graphs.
        ["RELATIONSHIP", "UPDATED", null],
        ["SHEET_CHANGE_REQUEST", "UPDATED", null],
      ]);
    },
  );

  // Sheet saves fire constantly mid-fight (combat HP) and cannot move a
  // relationship's visibility; they must not make every graph re-read.
  it("sends no relationship ping for an extensionValues-only update", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("updateEntity", async () => fakeEntity());

    await resolver(
      null,
      { input: { id: "entity-1", extensionValues: { hp: 7 } } },
      context,
      null,
    );

    expect(published.map(({ payload }) => payload.resource)).toEqual([
      "ENTITY",
    ]);
  });

  it("leaves a mutation with no spec untouched", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("login", async () => ({ token: "t" }));

    await expect(resolver(null, {}, context, null)).resolves.toEqual({
      token: "t",
    });
    expect(published).toEqual([]);
  });

  it("publishes nothing when the mutation throws", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("updateEntity", async () => {
      throw new Error("forbidden");
    });

    await expect(resolver(null, {}, context, null)).rejects.toThrow(
      "forbidden",
    );
    expect(published).toEqual([]);
  });

  it("publishes nothing when a delete reports it removed nothing", async () => {
    const { context, published } = contextWith();
    // deleteEntity's spec has a `locate`, so the row is read up front; a
    // `false` result still has to mean "no news".
    const resolver = wrap("deleteEntity", async () => false);
    const withLocate = {
      ...context,
      entityService: { getEntity: async () => fakeEntity() },
    } as unknown as GraphQLContext;

    await resolver(null, { id: "entity-1" }, withLocate, null);

    expect(published).toEqual([]);
  });

  it("reads a deleted row's campaign before the mutation runs", async () => {
    const { context, published } = contextWith();
    const getEntity = vi.fn(async () => fakeEntity());
    const order: string[] = [];
    const resolver = wrap("deleteEntity", async () => {
      order.push("mutation");

      return true;
    });

    await resolver(
      null,
      { id: "entity-1" },
      {
        ...context,
        entityService: {
          getEntity: async (id: string) => {
            order.push("locate");

            return getEntity(id);
          },
        },
      } as unknown as GraphQLContext,
      null,
    );

    expect(order).toEqual(["locate", "mutation"]);
    expect(published[0].payload).toMatchObject({
      resource: "ENTITY",
      action: "DELETED",
      id: "entity-1",
      campaignId: "campaign-1",
    });
  });

  // Pushing a Storyteller-only event reveals it to the whole campaign for
  // good; everyone's timeline has to hear about that, not just the targets.
  it("pings the timeline when a force-open makes a hidden event public", async () => {
    const { context, published } = contextWith();
    const withEvents = {
      ...context,
      eventService: {
        getEvent: async () =>
          fakeEntity({
            Id: { toString: () => "event-1" },
            Visibility: "STORYTELLER",
          }),
      },
    } as unknown as GraphQLContext;
    const resolver = wrap("forceOpenEventWindow", async () =>
      fakeEntity({ Id: { toString: () => "event-1" }, Visibility: "PUBLIC" }),
    );

    await resolver(
      null,
      { input: { campaignId: "campaign-1", eventId: "event-1" } },
      withEvents,
      null,
    );

    expect(published).toHaveLength(1);
    expect(published[0].payload).toMatchObject({
      resource: "EVENT",
      action: "UPDATED",
      id: "event-1",
      audience: { kind: "EVERYONE" },
    });
  });

  it("stays quiet when a force-open changes nothing", async () => {
    const { context, published } = contextWith();
    const publicEvent = fakeEntity({
      Id: { toString: () => "event-1" },
      Visibility: "PUBLIC",
    });
    const withEvents = {
      ...context,
      eventService: { getEvent: async () => publicEvent },
    } as unknown as GraphQLContext;
    const resolver = wrap("forceOpenEventWindow", async () => publicEvent);

    await resolver(
      null,
      { input: { campaignId: "campaign-1", eventId: "event-1" } },
      withEvents,
      null,
    );

    expect(published).toEqual([]);
  });

  it("still returns the mutation's result when publishing fails", async () => {
    const context = {
      currentUserId: "user-1",
      pubSub: {
        publish: () => {
          throw new Error("pubsub down");
        },
      },
    } as unknown as GraphQLContext;
    const resolver = wrap("updateEntity", async () => fakeEntity());

    await expect(
      resolver(null, { input: {} }, context, null),
    ).resolves.toMatchObject({ CampaignId: "campaign-1" });
  });

  it("sends a companion ping for the resource a mutation also restates", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("approveSheetChangeRequest", async () => ({
      Id: { toString: () => "req-1" },
      CampaignId: "campaign-1",
    }));

    await resolver(null, { id: "req-1" }, context, null);

    expect(published.map((event) => event.payload.resource)).toEqual([
      "SHEET_CHANGE_REQUEST",
      "ENTITY",
    ]);
    // The companion names no row: the entity that changed is not the object
    // this mutation returned.
    expect(published[1].payload.id).toBeNull();
  });

  it("tells every open note window to re-read when a note is deleted", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("deleteNote", async () => true);

    await resolver(
      null,
      { id: "note-1" },
      {
        ...context,
        noteService: {
          getNote: async () => ({
            Id: { toString: () => "note-1" },
            CampaignId: "campaign-1",
            Visibility: "SHARED",
          }),
        },
      } as unknown as GraphQLContext,
      null,
    );

    // The delete took sub-notes and links with it, so windows on other notes
    // are stale too; the companion ping names no note.
    expect(
      published.map(({ payload }) => [
        payload.resource,
        payload.action,
        payload.id,
      ]),
    ).toEqual([
      ["NOTE", "DELETED", "note-1"],
      ["NOTE", "UPDATED", null],
    ]);
  });

  it.each(["createNote", "updateNote", "moveNote"])(
    "tells other note windows to re-read after %s",
    async (field) => {
      const { context, published } = contextWith();
      const resolver = wrap(field, async () => ({
        Id: { toString: () => "note-1" },
        CampaignId: "campaign-1",
        Visibility: "SHARED",
      }));

      await resolver(null, { input: { id: "note-1" } }, context, null);

      // A parent's Sub-notes list and other notes' backlinks are stale too;
      // the companion ping names no note.
      expect(published.map(({ payload }) => payload.id)).toEqual([
        "note-1",
        null,
      ]);
      expect(published[1].payload.resource).toBe("NOTE");
    },
  );

  it.each(["removeCampaignMember", "leaveCampaign"])(
    "refreshes notes and relationships after %s",
    async (field) => {
      const { context, published } = contextWith();
      const resolver = wrap(field, async () => true);

      await resolver(
        null,
        { campaignId: "campaign-9", userId: "user-7" },
        context,
        null,
      );

      expect(
        published.map(({ payload }) => [payload.resource, payload.id]),
      ).toEqual([
        ["MEMBER", field === "leaveCampaign" ? "user-1" : "user-7"],
        ["NOTE", null],
        ["RELATIONSHIP", null],
        // The characters they owned are unlinked, and their pending sheet
        // change requests are closed.
        ["ENTITY", null],
        ["SHEET_CHANGE_REQUEST", null],
      ]);
    },
  );

  it.each([
    ["deleteMyAccount", {}, "user-1"],
    ["deleteUser", { userId: "user-7" }, "user-7"],
  ])(
    "tells every campaign of the account that %s closed its requests",
    async (field, args, deletedId) => {
      const { context, published } = contextWith();
      const listCampaigns = vi
        .fn()
        .mockResolvedValue([
          { Id: { toString: () => "campaign-1" } },
          { Id: { toString: () => "campaign-2" } },
        ]);
      (
        context as unknown as {
          campaignService: { listCampaigns: typeof listCampaigns };
        }
      ).campaignService = { listCampaigns };

      await wrap(field, async () => true)(null, args, context, null);

      expect(listCampaigns).toHaveBeenCalledWith(deletedId);
      expect(
        published.map(({ scopeId, payload }) => [
          scopeId,
          payload.resource,
          payload.id,
        ]),
      ).toEqual([
        ["campaign-1", "MEMBER", deletedId],
        ["campaign-1", "SHEET_CHANGE_REQUEST", null],
        ["campaign-2", "MEMBER", deletedId],
        ["campaign-2", "SHEET_CHANGE_REQUEST", null],
      ]);
    },
  );

  it.each([
    "updateCampaignMemberRole",
    "deleteEntity",
    "removeCampaignMember",
    "transferCampaignOwnership",
  ])("refreshes sheet change requests after %s", async (field) => {
    const { context, published } = contextWith();
    Object.assign(context, {
      entityService: { getEntity: async () => fakeEntity() },
    });

    await wrap(field, async () => true)(
      null,
      { campaignId: "campaign-9", userId: "user-7" },
      context,
      null,
    );

    expect(published.map(({ payload }) => payload.resource)).toContain(
      "SHEET_CHANGE_REQUEST",
    );
  });

  it("falls back to the arguments when the result names no campaign", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("removeCampaignMember", async () => true);

    await resolver(
      null,
      { campaignId: "campaign-9", userId: "user-7" },
      context,
      null,
    );

    expect(published[0].payload).toMatchObject({
      campaignId: "campaign-9",
      resource: "MEMBER",
      action: "DELETED",
      id: "user-7",
    });
  });

  it("publishes nothing when no campaign can be established", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("updateEntity", async () => ({ name: "orphan" }));

    await resolver(null, {}, context, null);

    expect(published).toEqual([]);
  });
});

describe("ownership transfers", () => {
  const memberIds = (published: Published[]) =>
    published
      .filter((entry) => entry.payload.resource === "MEMBER")
      .map((entry) => entry.payload.id)
      .sort();
  const member = (userId: string) => ({
    UserId: { toString: () => userId },
    CampaignId: "campaign-1",
  });

  it("pings both the new owner and the outgoing owner (the caller)", async () => {
    const { context, published } = contextWith("old-owner");
    const resolver = wrap("transferCampaignOwnership", async () =>
      member("new-owner"),
    );

    await resolver(
      null,
      { campaignId: "campaign-1", userId: "new-owner" },
      context,
      null,
    );

    expect(memberIds(published)).toEqual(["new-owner", "old-owner"]);
  });

  it("pings the outgoing owner on a SysAdmin recovery, read before the transfer", async () => {
    const { context, published } = contextWith("sysadmin");
    const listMembers = vi.fn().mockResolvedValue([
      { Role: "OWNER", UserId: { toString: () => "banned-owner" } },
      { Role: "PLAYER", UserId: { toString: () => "new-owner" } },
    ]);
    (
      context as unknown as {
        campaignMemberService: { listMembers: typeof listMembers };
      }
    ).campaignMemberService = { listMembers };
    const resolver = wrap("adminTransferCampaignOwnership", async () => {
      // By now the roster has changed; the old owner was read beforehand.
      listMembers.mockResolvedValue([]);
      return true;
    });

    await resolver(
      null,
      { campaignId: "campaign-1", userId: "new-owner" },
      context,
      null,
    );

    expect(memberIds(published)).toEqual(["banned-owner", "new-owner"]);
  });
});

describe("map feature changes", () => {
  const fakeMap = {
    Id: { toString: () => "map-7" },
    CampaignId: "campaign-1",
    Visibility: "PUBLIC",
  };
  const hiddenMap = { ...fakeMap, Visibility: "STORYTELLER" };
  const fakeMarker = {
    Id: { toString: () => "marker-1" },
    CampaignId: "campaign-1",
    MapId: "map-7",
    Visibility: "PUBLIC",
  };
  const hiddenMarker = { ...fakeMarker, Visibility: "STORYTELLER" };

  function withMaps(
    context: GraphQLContext,
    map: unknown,
    marker: unknown = fakeMarker,
  ): GraphQLContext {
    return {
      ...context,
      markerService: { getMarker: async () => marker },
      territoryService: { getTerritory: async () => marker },
      mapService: { getMap: async () => map },
    } as unknown as GraphQLContext;
  }

  it("names a created marker's map, not the marker", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("createMarker", async () => fakeMarker);

    await resolver(
      null,
      { input: { campaignId: "campaign-1", mapId: "map-7" } },
      withMaps(context, fakeMap),
      null,
    );

    expect(published[0].payload).toMatchObject({
      resource: "MAP",
      id: "map-7",
      audience: { kind: "EVERYONE" },
    });
  });

  it("withholds a hidden map's id when a public pin is created on it", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("createMarker", async () => fakeMarker);

    await resolver(
      null,
      { input: { campaignId: "campaign-1", mapId: "map-7" } },
      withMaps(context, hiddenMap),
      null,
    );

    expect(published[0].payload).toMatchObject({
      id: "map-7",
      audience: { kind: "STORYTELLERS" },
    });
  });

  it("withholds the map's id when a hidden territory is created on a public map", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("createTerritory", async () => hiddenMarker);

    await resolver(
      null,
      { input: { campaignId: "campaign-1", mapId: "map-7" } },
      withMaps(context, fakeMap),
      null,
    );

    expect(published[0].payload.audience).toEqual({ kind: "STORYTELLERS" });
  });

  it("treats a map it could not load as hidden", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("createMarker", async () => fakeMarker);

    await resolver(
      null,
      { input: { campaignId: "campaign-1", mapId: "map-7" } },
      context,
      null,
    );

    expect(published[0].payload).toMatchObject({
      campaignId: "campaign-1",
      id: "map-7",
      audience: { kind: "STORYTELLERS" },
    });
  });

  it("reads an updated marker's visibility as it is after the update", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("updateMarker", async () => hiddenMarker);

    await resolver(
      null,
      { input: { id: "marker-1" } },
      withMaps(context, fakeMap, fakeMarker),
      null,
    );

    expect(published[0].payload.audience).toEqual({ kind: "STORYTELLERS" });
  });

  it("withholds the map's id when a hidden pin on a public map is deleted", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("deleteMarker", async () => true);

    await resolver(
      null,
      { id: "marker-1" },
      withMaps(context, fakeMap, hiddenMarker),
      null,
    );

    expect(published[0].payload).toMatchObject({
      id: "map-7",
      audience: { kind: "STORYTELLERS" },
    });
  });

  it("announces a public pin on a public map to everyone", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("deleteTerritory", async () => true);

    await resolver(
      null,
      { id: "territory-1" },
      withMaps(context, fakeMap),
      null,
    );

    expect(published[0].payload.audience).toEqual({ kind: "EVERYONE" });
  });

  it("names an updated marker's map", async () => {
    const { context, published } = contextWith();
    const withServices = {
      ...context,
      markerService: { getMarker: async () => fakeMarker },
      mapService: { getMap: async () => fakeMap },
    } as unknown as GraphQLContext;
    const resolver = wrap("updateMarker", async () => fakeMarker);

    await resolver(null, { input: { id: "marker-1" } }, withServices, null);

    expect(published[0].payload).toMatchObject({
      campaignId: "campaign-1",
      resource: "MAP",
      id: "map-7",
    });
  });
});

describe("relationship changes", () => {
  const edge = {
    Id: { toString: () => "rel-1" },
    CampaignId: "campaign-1",
    Visibility: "PUBLIC",
    SourceEntityId: "entity-public",
    TargetEntityId: "entity-hidden",
    ConcealedEndpoint: null as string | null,
  };

  function withEntities(context: GraphQLContext): GraphQLContext {
    const visibility: Record<string, string> = {
      "entity-public": "PUBLIC",
      "entity-hidden": "STORYTELLER",
    };
    return {
      ...context,
      entityService: {
        findEntity: async (id: string) =>
          id in visibility ? { Visibility: visibility[id] } : null,
      },
    } as unknown as GraphQLContext;
  }

  it("withholds the id of a public edge with a hidden end", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("createRelationship", async () => edge);

    await resolver(null, { input: {} }, withEntities(context), null);

    expect(published[0].payload).toMatchObject({
      id: "rel-1",
      audience: { kind: "STORYTELLERS" },
    });
  });

  it("ignores a concealed end, which players see redacted rather than not at all", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("updateRelationship", async () => ({
      ...edge,
      ConcealedEndpoint: "TARGET",
    }));

    await resolver(null, { input: {} }, withEntities(context), null);

    expect(published[0].payload.audience).toEqual({ kind: "EVERYONE" });
  });

  it("treats an end it could not load as hidden", async () => {
    const { context, published } = contextWith();
    const resolver = wrap("createRelationship", async () => ({
      ...edge,
      TargetEntityId: "entity-gone",
    }));

    await resolver(null, { input: {} }, withEntities(context), null);

    expect(published[0].payload.audience).toEqual({ kind: "STORYTELLERS" });
  });
});

describe("writer-only rows", () => {
  it.each([
    ["createCampaignInvite", { Id: { toString: () => "invite-1" } }],
    ["submitSheetChangeRequest", { Id: { toString: () => "request-1" } }],
  ])("never discloses a %s id below Storyteller tier", async (field, row) => {
    const { context, published } = contextWith();
    const resolver = wrap(field, async () => ({
      ...row,
      CampaignId: "campaign-1",
    }));

    await resolver(
      null,
      { input: { campaignId: "campaign-1" } },
      context,
      null,
    );

    expect(published[0].payload.audience).toEqual({ kind: "STORYTELLERS" });
  });
});

describe("audienceOf", () => {
  it("treats a party-visible row as everyone's", () => {
    expect(audienceOf(fakeEntity())).toEqual({ kind: "EVERYONE" });
    expect(audienceOf({ Visibility: "SHARED" })).toEqual({ kind: "EVERYONE" });
  });

  it("withholds a hidden row", () => {
    expect(audienceOf({ Visibility: "STORYTELLER" })).toEqual({
      kind: "STORYTELLERS",
    });
    expect(audienceOf({ Visibility: "PRIVATE" })).toEqual({
      kind: "STORYTELLERS",
    });
  });

  it("withholds a visibility it has never heard of", () => {
    // Allow-list polarity, the same argument isStorytellerTier makes: a new
    // visibility is secret until someone decides otherwise.
    expect(audienceOf({ Visibility: "SOME_FUTURE_TIER" })).toEqual({
      kind: "STORYTELLERS",
    });
  });

  it("carries the recipients of a targeted row", () => {
    expect(
      audienceOf({
        Visibility: "TARGETED",
        RecipientIds: [{ toString: () => "user-3" }],
      }),
    ).toEqual({ kind: "TARGETED", recipientIds: ["user-3"] });
  });

  it("reads the boolean form counters use", () => {
    expect(audienceOf({ VisibleToPlayers: true })).toEqual({
      kind: "EVERYONE",
    });
    expect(audienceOf({ VisibleToPlayers: false })).toEqual({
      kind: "STORYTELLERS",
    });
  });

  it("treats a row with no visibility of its own as readable", () => {
    // A map, a membership: any member may read one, so there is no id to
    // withhold.
    expect(audienceOf({ Id: { toString: () => "map-1" } })).toEqual({
      kind: "EVERYONE",
    });
  });
});

describe("publishChangedRows", () => {
  it("pings once per row, each id disclosed to its own audience", () => {
    const { context, published } = contextWith();

    publishChangedRows(context.pubSub, "campaign-1", "NOTE", "UPDATED", [
      fakeEntity({ Id: { toString: () => "note-1" }, Visibility: "SHARED" }),
      fakeEntity({
        Id: { toString: () => "note-2" },
        Visibility: "TARGETED",
        RecipientIds: [{ toString: () => "user-9" }],
      }),
    ]);

    expect(published.map((entry) => entry.payload)).toEqual([
      {
        campaignId: "campaign-1",
        resource: "NOTE",
        action: "UPDATED",
        id: "note-1",
        audience: { kind: "EVERYONE" },
        actorUserId: null,
      },
      {
        campaignId: "campaign-1",
        resource: "NOTE",
        action: "UPDATED",
        id: "note-2",
        audience: { kind: "TARGETED", recipientIds: ["user-9"] },
        actorUserId: null,
      },
    ]);
  });
});
