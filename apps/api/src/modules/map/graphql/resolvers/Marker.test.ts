import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity as DomainEntity,
  EntityCategory,
  EntityVisibility,
  Marker as DomainMarker,
  User,
} from "@campaignos/domain";
import { Marker } from "./Marker";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EntityService } from "../../../entities/application/EntityService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});

const storytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "STORYTELLER",
});

function makeEntity(visibility: EntityVisibility): DomainEntity {
  return DomainEntity.create({
    campaignId: "campaign-1",
    type: "District",
    category: EntityCategory.LOCATION,
    name: "The Rack",
    visibility,
  });
}

function makeMarker(entityId: string | null): DomainMarker {
  return DomainMarker.create({
    campaignId: "campaign-1",
    mapId: "map-1",
    name: "The Rack",
    lat: 1,
    lng: 2,
    entityId,
  });
}

function makeContext({
  findEntity = vi.fn().mockResolvedValue(null),
  getMembership = vi.fn().mockResolvedValue(playerMembership),
  currentUser = authenticatedUser as User | null,
} = {}) {
  const entityService = { findEntity } as unknown as EntityService;
  const campaignMemberService = {
    getMembership,
  } as unknown as CampaignMemberService;

  return {
    context: {
      requestCache: new RequestCache(entityService, campaignMemberService),
      currentUser,
    } as GraphQLContext,
    findEntity,
    getMembership,
  };
}

describe("map Marker.entity", () => {
  it("returns null when the marker has no linked entity", async () => {
    const marker = makeMarker(null);
    const { context, findEntity } = makeContext();

    await expect(Marker.entity(marker, {}, context)).resolves.toBeNull();
    expect(findEntity).not.toHaveBeenCalled();
  });

  it("returns null when the linked entity no longer exists", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const marker = makeMarker(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(null),
    });

    await expect(Marker.entity(marker, {}, context)).resolves.toBeNull();
  });

  it("hides a STORYTELLER-only entity from a PLAYER", async () => {
    const entity = makeEntity(EntityVisibility.STORYTELLER);
    const marker = makeMarker(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(Marker.entity(marker, {}, context)).resolves.toBeNull();
  });

  it("hides a PRIVATE entity from a PLAYER", async () => {
    const entity = makeEntity(EntityVisibility.PRIVATE);
    const marker = makeMarker(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(Marker.entity(marker, {}, context)).resolves.toBeNull();
  });

  it("returns null when the viewer has no membership in the entity's campaign", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const marker = makeMarker(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(null),
    });

    await expect(Marker.entity(marker, {}, context)).resolves.toBeNull();
  });

  it("returns a PUBLIC entity to a PLAYER", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const marker = makeMarker(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(Marker.entity(marker, {}, context)).resolves.toBe(entity);
  });

  it("returns a STORYTELLER-only entity to a STORYTELLER", async () => {
    const entity = makeEntity(EntityVisibility.STORYTELLER);
    const marker = makeMarker(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(storytellerMembership),
    });

    await expect(Marker.entity(marker, {}, context)).resolves.toBe(entity);
  });
});

describe("map Marker.entityId", () => {
  it("returns null when the marker has no linked entity", async () => {
    const marker = makeMarker(null);
    const { context } = makeContext();

    await expect(Marker.entityId(marker, {}, context)).resolves.toBeNull();
  });

  it("hides the id of a STORYTELLER-only entity from a PLAYER, so a non-viewer gets null for both the object and its id", async () => {
    const entity = makeEntity(EntityVisibility.STORYTELLER);
    const marker = makeMarker(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(Marker.entity(marker, {}, context)).resolves.toBeNull();
    await expect(Marker.entityId(marker, {}, context)).resolves.toBeNull();
  });

  it("returns the id of a PUBLIC entity to a PLAYER", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const marker = makeMarker(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(Marker.entityId(marker, {}, context)).resolves.toBe(
      entity.Id.toString(),
    );
  });
});
