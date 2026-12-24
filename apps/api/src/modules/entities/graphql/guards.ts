import type { CampaignMember, Entity } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import { requireCurrentUser } from "../../auth/graphql/guards";
import { requireCampaignWriter } from "../../campaignMembers/graphql/guards";

/**
 * Gate on a writer-only action against an entity addressed by id:
 * Owner/Storyteller/Co-Storyteller (EDIT_ENTITY) of the entity's OWN
 * campaign, never one supplied by the caller. Also what the tags module
 * guards on, since a tag mutation names an entity and no campaign.
 *
 * The order is fixed: authentication first, so an anonymous caller is told
 * UNAUTHENTICATED before any id is looked up; then the load, which answers
 * NOT_FOUND for a missing id; then the writer check, which answers FORBIDDEN.
 *
 * Not for the paths a Player Character's owner may also take (updateEntity,
 * uploadEntityImage) — those go through resolveEntityActor.
 */
export async function requireEntityWriter(
  context: GraphQLContext,
  entityId: string,
): Promise<{ entity: Entity; membership: CampaignMember }> {
  requireCurrentUser(context);
  const entity = await context.entityService.getEntity(entityId);
  const membership = await requireCampaignWriter(context, entity.CampaignId);
  return { entity, membership };
}
