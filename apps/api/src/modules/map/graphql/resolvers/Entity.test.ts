import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity as DomainEntity,
  EntityCategory,
  EntityVisibility,
  Marker,
  Territory,
  User,
} from "@campaignos/domain";

import { Entity } from "./Entity";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { MarkerService } from "../../application/MarkerService";
import type { TerritoryService } from "../../application/TerritoryService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeEntity(): DomainEntity {
  return DomainEntity.create({
    campaignId: "campaign-1",
    type: "District",
    category: EntityCategory.LOCATION,
    name: "The Rack",
    visibility: EntityVisibility.PUBLIC,
  });
}

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const membership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});

function makeContext({
  listMarkersForEntity = vi.fn().mockResolvedValue([]),
  listTerritoriesForEntity = vi.fn().mockResolvedValue([]),
  getMembership = vi.fn().mockResolvedValue(membership),
  currentUser = authenticatedUser as User | null,
} = {}) {
  const campaignMemberService = {
    getMembership,
  } as unknown as CampaignMemberService;

  return {
    context: {
      markerService: { listMarkersForEntity } as unknown as MarkerService,
      territoryService: {
        listTerritoriesForEntity,
      } as unknown as TerritoryService,
      campaignMemberService,
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        campaignMemberService,
      ),
      currentUser,
    } as GraphQLContext,
    listMarkersForEntity,
    listTerritoriesForEntity,
    getMembership,
  };
}

describe("map Entity.markers", () => {
  it("lists every marker linked to the entity", async () => {
    const entity = makeEntity();
    const marker = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "The Rack",
      lat: 1,
      lng: 2,
      entityId: entity.Id.toString(),
    });
    const { context, listMarkersForEntity } = makeContext({
      listMarkersForEntity: vi.fn().mockResolvedValue([marker]),
    });

    await expect(Entity.markers(entity, {}, context)).resolves.toEqual([
      marker,
    ]);
    // The viewer's role travels with the read, so Map Appearances only
    // lists pins on maps and at levels this viewer may see.
    expect(listMarkersForEntity).toHaveBeenCalledWith(
      entity.Id.toString(),
      "PLAYER",
    );
  });

  it("rejects with FORBIDDEN when the viewer is not in the entity's campaign", async () => {
    const entity = makeEntity();
    const { context, listMarkersForEntity } = makeContext({
      getMembership: vi.fn().mockResolvedValue(null),
    });

    await expect(Entity.markers(entity, {}, context)).rejects.toMatchObject({
      extensions: { code: "FORBIDDEN" },
    });
    expect(listMarkersForEntity).not.toHaveBeenCalled();
  });

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const entity = makeEntity();
    const { context, listMarkersForEntity } = makeContext({
      currentUser: null,
    });

    await expect(Entity.markers(entity, {}, context)).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(listMarkersForEntity).not.toHaveBeenCalled();
  });
});

describe("map Entity.territories", () => {
  it("lists every territory linked to the entity", async () => {
    const entity = makeEntity();
    const territory = Territory.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "The Rack",
      type: "district",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
      },
      entityId: entity.Id.toString(),
    });
    const { context, listTerritoriesForEntity } = makeContext({
      listTerritoriesForEntity: vi.fn().mockResolvedValue([territory]),
    });

    await expect(Entity.territories(entity, {}, context)).resolves.toEqual([
      territory,
    ]);
    expect(listTerritoriesForEntity).toHaveBeenCalledWith(
      entity.Id.toString(),
      "PLAYER",
    );
  });

  it("rejects with FORBIDDEN when the viewer is not in the entity's campaign", async () => {
    const entity = makeEntity();
    const { context, listTerritoriesForEntity } = makeContext({
      getMembership: vi.fn().mockResolvedValue(null),
    });

    await expect(Entity.territories(entity, {}, context)).rejects.toMatchObject(
      { extensions: { code: "FORBIDDEN" } },
    );
    expect(listTerritoriesForEntity).not.toHaveBeenCalled();
  });
});
