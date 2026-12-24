import type { CampaignMember } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import { requireCampaignRole } from "../../campaignMembers/graphql/guards";

/**
 * Gate on posting to a campaign's chat. Reads are gated on plain membership
 * (see the Query resolvers) — this is the write half only, so an OBSERVER
 * follows the table's conversation without being able to join it, the same
 * split CREATE_DICE_ROLL already draws.
 */
export async function requireCampaignChatSender(
  context: GraphQLContext,
  campaignId: string,
): Promise<CampaignMember> {
  return requireCampaignRole(context, campaignId, "SEND_CHAT_MESSAGE");
}
