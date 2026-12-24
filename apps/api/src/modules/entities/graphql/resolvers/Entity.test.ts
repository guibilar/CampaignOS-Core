import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  CampaignRole,
  Entity as DomainEntity,
  EntityCategory,
  EntityVisibility,
  User,
} from "@campaignos/domain";
import { Entity } from "./Entity";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import { verifySharedImageToken } from "../../../sharedImages/application/sharedImageToken";
import type { EntityService } from "../../application/EntityService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";

// GraphQL's default field resolver reads `source[fieldName]` — since
// DomainEntity only exposes capitalized getters (entity.Category, not
// entity.category), any field without an explicit resolver here silently
// resolves to undefined and GraphQL errors on the non-null field ("Cannot
// return null for non-nullable field"), masked as "Unexpected error." by
// graphql-yoga. category/isPlayerCharacter were missing resolvers entirely
// until this fix — this file exists to make that class of bug loud in CI
// instead of only in production traffic.
function makeEntity() {
  return DomainEntity.create({
    campaignId: "campaign-1",
    type: "Ranger",
    category: EntityCategory.CHARACTER,
    name: "Tobin",
    visibility: EntityVisibility.PUBLIC,
    isPlayerCharacter: true,
  });
}

describe("Entity resolver", () => {
  it("resolves every scalar field via the domain entity's getters", () => {
    const entity = makeEntity();

    expect(Entity.id(entity)).toBe(entity.Id.toString());
    expect(Entity.campaignId(entity)).toBe(entity.CampaignId);
    expect(Entity.type(entity)).toBe(entity.Type);
    expect(Entity.category(entity)).toBe(EntityCategory.CHARACTER);
    expect(Entity.name(entity)).toBe(entity.Name);
    expect(Entity.visibility(entity)).toBe(EntityVisibility.PUBLIC);
    expect(Entity.isPlayerCharacter(entity)).toBe(true);
    expect(Entity.hiddenFromGraph(entity)).toBe(false);
    expect(Entity.color(entity)).toBeNull();
    expect(Entity.createdAt(entity)).toBe(entity.CreatedAt.toISOString());
    expect(Entity.updatedAt(entity)).toBe(entity.UpdatedAt.toISOString());
    expect(Entity.deletedAt(entity)).toBeNull();
  });

  it("resolves tags via the tag service, routed through the request cache", async () => {
    const entity = makeEntity();
    const listEntityTags = vi.fn().mockResolvedValue([]);
    const context = {
      tagService: { listEntityTags },
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      ),
    } as unknown as GraphQLContext;

    await Entity.tags(entity, {}, context);

    expect(listEntityTags).toHaveBeenCalledWith(entity.Id.toString());
  });

  it("memoizes tags per request so N reads of the same entity issue one query", async () => {
    const entity = makeEntity();
    const listEntityTags = vi.fn().mockResolvedValue([]);
    const context = {
      tagService: { listEntityTags },
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      ),
    } as unknown as GraphQLContext;

    await Promise.all([
      Entity.tags(entity, {}, context),
      Entity.tags(entity, {}, context),
      Entity.tags(entity, {}, context),
    ]);

    expect(listEntityTags).toHaveBeenCalledTimes(1);
  });

  it("resolves ownerMember through the request cache when an owner is linked", async () => {
    const entity = makeEntity();
    entity.linkOwner("user-1");
    const getMembership = vi.fn().mockResolvedValue({ userId: "user-1" });
    const context = {
      requestCache: { getMembership },
    } as unknown as GraphQLContext;

    await Entity.ownerMember(entity, {}, context);

    expect(getMembership).toHaveBeenCalledWith(entity.CampaignId, "user-1");
    expect(Entity.ownerUserId(entity)).toBe("user-1");
  });

  // The reason it goes through the cache at all: a list of entities sharing an
  // owner used to issue one membership read per entity.
  it("reads an owner's membership once across many entities in a request", async () => {
    const getMembership = vi.fn().mockResolvedValue({ userId: "user-1" });
    const context = {
      requestCache: { getMembership },
    } as unknown as GraphQLContext;
    const entities = [makeEntity(), makeEntity(), makeEntity()];
    entities.forEach((entity) => entity.linkOwner("user-1"));

    await Promise.all(
      entities.map((entity) => Entity.ownerMember(entity, {}, context)),
    );

    // The cache memoizes per (campaignId, userId); these three share both.
    expect(new Set(getMembership.mock.calls.map(String)).size).toBe(1);
  });

  it("resolves ownerMember to null when no owner is linked", async () => {
    const entity = makeEntity();
    const getMembership = vi.fn();
    const context = {
      requestCache: { getMembership },
    } as unknown as GraphQLContext;

    const result = await Entity.ownerMember(entity, {}, context);

    expect(result).toBeNull();
    expect(getMembership).not.toHaveBeenCalled();
    expect(Entity.ownerUserId(entity)).toBeNull();
  });
});

// The per-viewer sheet redaction: extensionValues resolves to {} (and
// canViewSheet to false) for anyone canViewEntitySheet denies — the field
// stays JSON! so nullability never ripples, and an empty sheet is told
// apart from a hidden one only via canViewSheet.
describe("Entity resolver sheet redaction", () => {
  const viewer = User.create({
    email: "viewer@example.com",
    password: "hashed-password-placeholder",
  });

  function makeSheetEntity(overrides?: {
    category?: EntityCategory;
    ownerUserId?: string | null;
    sheetPublic?: boolean;
  }) {
    const category = overrides?.category ?? EntityCategory.CHARACTER;
    return DomainEntity.create({
      campaignId: "campaign-1",
      type: category === EntityCategory.CHARACTER ? "Wayfarer" : "Tome",
      category,
      name: "Subject",
      visibility: EntityVisibility.PUBLIC,
      isPlayerCharacter: Boolean(overrides?.ownerUserId),
      ownerUserId: overrides?.ownerUserId ?? null,
      sheetPublic: overrides?.sheetPublic ?? false,
      extensionValues: { str: 65 },
    });
  }

  function makeViewerContext(role: CampaignRole | null): GraphQLContext {
    const membership =
      role === null
        ? null
        : CampaignMember.create({
            campaignId: "campaign-1",
            userId: viewer.Id,
            role,
          });
    const campaignMemberService = {
      getMembership: vi.fn().mockResolvedValue(membership),
    } as unknown as CampaignMemberService;

    return {
      currentUser: viewer,
      campaignMemberService,
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        campaignMemberService,
      ),
    } as unknown as GraphQLContext;
  }

  it("serves a CHARACTER sheet whole to a Storyteller", async () => {
    const context = makeViewerContext("STORYTELLER");
    const entity = makeSheetEntity();

    await expect(Entity.extensionValues(entity, {}, context)).resolves.toEqual({
      str: 65,
    });
    await expect(Entity.canViewSheet(entity, {}, context)).resolves.toBe(true);
  });

  it("redacts another character's sheet from a Player", async () => {
    const context = makeViewerContext("PLAYER");
    const entity = makeSheetEntity();

    await expect(Entity.extensionValues(entity, {}, context)).resolves.toEqual(
      {},
    );
    await expect(Entity.canViewSheet(entity, {}, context)).resolves.toBe(false);
  });

  it("serves the viewer's own PC sheet whole", async () => {
    const context = makeViewerContext("PLAYER");
    const entity = makeSheetEntity({ ownerUserId: viewer.Id.toString() });

    await expect(Entity.extensionValues(entity, {}, context)).resolves.toEqual({
      str: 65,
    });
    await expect(Entity.canViewSheet(entity, {}, context)).resolves.toBe(true);
  });

  it("follows sheetPublic for a non-CHARACTER entity", async () => {
    const context = makeViewerContext("PLAYER");

    await expect(
      Entity.extensionValues(
        makeSheetEntity({ category: EntityCategory.ITEM, sheetPublic: true }),
        {},
        context,
      ),
    ).resolves.toEqual({ str: 65 });
    await expect(
      Entity.extensionValues(
        makeSheetEntity({ category: EntityCategory.ITEM, sheetPublic: false }),
        {},
        context,
      ),
    ).resolves.toEqual({});
  });

  it("fails closed for a viewer with no membership", async () => {
    const context = makeViewerContext(null);
    const entity = makeSheetEntity({ sheetPublic: true });

    await expect(Entity.extensionValues(entity, {}, context)).resolves.toEqual(
      {},
    );
    await expect(Entity.canViewSheet(entity, {}, context)).resolves.toBe(false);
  });

  it("fails closed with no authenticated user", async () => {
    const context = {
      currentUser: null,
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        {} as unknown as CampaignMemberService,
      ),
    } as unknown as GraphQLContext;
    const entity = makeSheetEntity({ sheetPublic: true });

    await expect(Entity.extensionValues(entity, {}, context)).resolves.toEqual(
      {},
    );
  });

  describe("image", () => {
    function hiddenWithPortrait() {
      const entity = DomainEntity.create({
        campaignId: "campaign-1",
        type: "NPC",
        category: EntityCategory.CHARACTER,
        name: "Hidden",
        visibility: EntityVisibility.STORYTELLER,
      });
      entity.changeImage(`/uploads/${entity.Id.toString()}/portrait.png`);
      return entity;
    }

    it("serves the stored path to a viewer who can read the entity", async () => {
      const entity = hiddenWithPortrait();

      await expect(
        Entity.image(entity, {}, makeViewerContext("STORYTELLER")),
      ).resolves.toBe(entity.Image);
    });

    // A Player only ever holds a hidden entity through the force-open
    // reveal; the raw path would 403 on /uploads and name the entity's id.
    it("hands a revealed hidden entity's portrait to a Player as a sealed grant", async () => {
      const entity = hiddenWithPortrait();

      const url = await Entity.image(entity, {}, makeViewerContext("PLAYER"));

      expect(url).toMatch(/^\/shared-images\/[A-Za-z0-9_-]+$/);
      expect(url).not.toContain(entity.Id.toString());
      expect(
        verifySharedImageToken(String(url).slice("/shared-images/".length)),
      ).toEqual({ path: entity.Image, campaignId: "campaign-1" });
    });

    it("leaves a missing portrait null and a non-member's path untouched", async () => {
      const bare = makeSheetEntity();
      await expect(
        Entity.image(bare, {}, makeViewerContext("PLAYER")),
      ).resolves.toBeNull();

      const entity = hiddenWithPortrait();
      await expect(
        Entity.image(entity, {}, makeViewerContext(null)),
      ).resolves.toBe(entity.Image);
    });
  });

  it("resolves sheetPublic via the getter", () => {
    expect(
      Entity.sheetPublic(
        makeSheetEntity({ category: EntityCategory.ITEM, sheetPublic: true }),
      ),
    ).toBe(true);
  });
});
