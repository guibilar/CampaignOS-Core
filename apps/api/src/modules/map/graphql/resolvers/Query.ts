import type { PageQuery } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

/** Default and hard per-request page size for the map lists. */
export const MAP_PAGE_SIZE = 500;

export interface MapPageArgs {
  campaignId: string;
  mapId: string;
  first?: number | null;
  after?: string | null;
}

function toPage(args: {
  first?: number | null;
  after?: string | null;
}): PageQuery {
  return {
    limit: Math.min(Math.max(args.first ?? MAP_PAGE_SIZE, 1), MAP_PAGE_SIZE),
    afterId: args.after ?? undefined,
  };
}

export const Query = {
  marker: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const marker = await context.markerService.getMarker(args.id);
      const membership = await requireCampaignMember(
        context,
        marker.CampaignId,
      );
      await context.markerService.assertMarkerViewable(marker, membership.Role);
      return marker;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  markers: async (
    _parent: unknown,
    args: MapPageArgs,
    context: GraphQLContext,
  ) => {
    try {
      // requireCampaignMember establishes that the caller belongs to
      // args.campaignId; listMarkers establishes that args.mapId belongs to
      // that same campaign. Without the second check the two arguments are
      // unrelated, and any member of any campaign could read another
      // campaign's markers by supplying its map id.
      const membership = await requireCampaignMember(context, args.campaignId);
      return await context.markerService.listMarkers(
        args.campaignId,
        args.mapId,
        toPage(args),
        membership.Role,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  territory: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const territory = await context.territoryService.getTerritory(args.id);
      const membership = await requireCampaignMember(
        context,
        territory.CampaignId,
      );
      await context.territoryService.assertTerritoryViewable(
        territory,
        membership.Role,
      );
      return territory;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  territories: async (
    _parent: unknown,
    args: MapPageArgs,
    context: GraphQLContext,
  ) => {
    try {
      // Same two-part check as `markers` above — see the comment there.
      const membership = await requireCampaignMember(context, args.campaignId);
      return await context.territoryService.listTerritories(
        args.campaignId,
        args.mapId,
        toPage(args),
        membership.Role,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  maps: async (
    _parent: unknown,
    args: { campaignId: string; first?: number | null; after?: string | null },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);
      return await context.mapService.listMaps(
        args.campaignId,
        toPage(args),
        membership.Role,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  map: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const map = await context.mapService.getMap(args.id);
      const membership = await requireCampaignMember(context, map.CampaignId);
      context.mapService.assertMapViewable(map, membership.Role);
      return map;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
