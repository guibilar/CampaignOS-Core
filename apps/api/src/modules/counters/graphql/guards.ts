import { CampaignMember, canViewCounter, Counter } from "@campaignos/domain";
import { NotFoundError } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import {
  requireCampaignMember,
  requireCampaignWriter,
} from "../../campaignMembers/graphql/guards";

/**
 * Gate on *changing* a counter: Owner/Storyteller/Co-Storyteller
 * (EDIT_ENTITY). Unchanged by the reveal feature — showing a clock to the
 * table lets them watch it, never wind it.
 *
 * Always guard on the counter's OWN campaignId, never one supplied by the
 * caller: an id-addressed mutation would otherwise let a writer in campaign A
 * tick a counter in campaign B by naming their own campaign.
 *
 * Visibility is checked first, so a member who cannot see the counter gets the
 * same NOT_FOUND a deleted or never-existing id gets (see
 * `requireVisibleCounter`). Only a member who may see it — a writer, or anyone
 * once it is revealed — can be told FORBIDDEN, which then admits nothing they
 * could not already read.
 */
export async function requireCounterManager(
  context: GraphQLContext,
  counter: Counter,
): Promise<CampaignMember> {
  await requireVisibleCounter(context, counter);
  return requireCampaignWriter(context, counter.CampaignId);
}

/**
 * Gate on *reading* one counter by id: any member of its campaign, provided
 * the counter is one they may see.
 *
 * A counter the viewer may not see is reported as missing rather than
 * forbidden. The two answers differ in what they admit: FORBIDDEN on a hidden
 * counter confirms that a counter with that id exists in a campaign the caller
 * belongs to, which is the one thing a Storyteller-side clock is meant not to
 * announce. Guessing ids gets the same answer as asking for one that was never
 * there.
 */
export async function requireVisibleCounter(
  context: GraphQLContext,
  counter: Counter,
): Promise<CampaignMember> {
  const membership = await requireCampaignMember(context, counter.CampaignId);

  if (!canViewCounter(counter, membership.Role)) {
    throw new NotFoundError("Counter not found.");
  }

  return membership;
}
