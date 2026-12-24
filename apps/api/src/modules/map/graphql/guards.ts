import type {
  CampaignMember,
  GameMap,
  Marker,
  Territory,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import { requireCurrentUser } from "../../auth/graphql/guards";
import { requireCampaignWriter } from "../../campaignMembers/graphql/guards";

/**
 * Gates on *changing* a map, marker or territory addressed by id:
 * Owner/Storyteller/Co-Storyteller (EDIT_ENTITY) of the campaign the record
 * itself belongs to — never one supplied by the caller, or a writer in
 * campaign A could edit campaign B's map by naming their own campaign.
 *
 * The order is fixed and the same in all three: authentication first, so an
 * anonymous caller is told UNAUTHENTICATED before any id is looked up; then
 * the load, which answers NOT_FOUND for a missing id; then the writer check,
 * which answers FORBIDDEN.
 */
export async function requireMapWriter(
  context: GraphQLContext,
  mapId: string,
): Promise<{ map: GameMap; membership: CampaignMember }> {
  requireCurrentUser(context);
  const map = await context.mapService.getMap(mapId);
  const membership = await requireCampaignWriter(context, map.CampaignId);
  return { map, membership };
}

export async function requireMarkerWriter(
  context: GraphQLContext,
  markerId: string,
): Promise<{ marker: Marker; membership: CampaignMember }> {
  requireCurrentUser(context);
  const marker = await context.markerService.getMarker(markerId);
  const membership = await requireCampaignWriter(context, marker.CampaignId);
  return { marker, membership };
}

export async function requireTerritoryWriter(
  context: GraphQLContext,
  territoryId: string,
): Promise<{ territory: Territory; membership: CampaignMember }> {
  requireCurrentUser(context);
  const territory = await context.territoryService.getTerritory(territoryId);
  const membership = await requireCampaignWriter(context, territory.CampaignId);
  return { territory, membership };
}
