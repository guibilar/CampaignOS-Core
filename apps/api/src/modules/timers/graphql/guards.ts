import { CampaignMember, CampaignTimer } from "@campaignos/domain";
// Re-exported so this module stays the one import site for timer
// authorization, while the visibility rule itself lives in the domain
// alongside every other aggregate's (see permission/TimerAccess.ts).
export { canViewTimer, filterTimersForRole } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import { requireCampaignTimerManager } from "../../campaignMembers/graphql/guards";

/**
 * Unlike counters, the write tier and the read tier differ here: running a
 * timer needs MANAGE_TIMERS (Owner/Storyteller/Co-Storyteller), but *seeing*
 * one needs only campaign membership — a clock nobody at the table can read
 * is not a clock. The player-facing half is a visibility filter, not a guard;
 * see `filterTimersForRole`, re-exported above from the domain.
 *
 * Always guard on the timer's OWN campaignId, never one supplied by the
 * caller: every mutation in this module is id-addressed, so without that a
 * Storyteller in campaign A could start a timer in campaign B by naming
 * their own campaign.
 */
export async function requireTimerManager(
  context: GraphQLContext,
  timer: CampaignTimer,
): Promise<CampaignMember> {
  return requireCampaignTimerManager(context, timer.CampaignId);
}
