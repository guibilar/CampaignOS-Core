import type { CampaignMember, Event } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import { requireCurrentUser } from "../../auth/graphql/guards";
import { requireCampaignWriter } from "../../campaignMembers/graphql/guards";

/**
 * Gate on *changing* a timeline event addressed by id:
 * Owner/Storyteller/Co-Storyteller (EDIT_ENTITY) of the event's OWN campaign,
 * never one supplied by the caller.
 *
 * The order is fixed: authentication first, so an anonymous caller is told
 * UNAUTHENTICATED before any id is looked up; then the load, which answers
 * NOT_FOUND for a missing id; then the writer check, which answers FORBIDDEN.
 */
export async function requireEventWriter(
  context: GraphQLContext,
  eventId: string,
): Promise<{ event: Event; membership: CampaignMember }> {
  requireCurrentUser(context);
  const event = await context.eventService.getEvent(eventId);
  const membership = await requireCampaignWriter(context, event.CampaignId);
  return { event, membership };
}
