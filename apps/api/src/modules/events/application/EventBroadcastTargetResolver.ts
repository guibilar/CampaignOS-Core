import { CampaignMember } from "@campaignos/domain";

import {
  resolveBroadcastTargets,
  type BroadcastTarget,
} from "../../campaignMembers/application/BroadcastTargetResolver";

/**
 * Raw target selection off the `forceOpenEventWindow` mutation's
 * `input.target` argument — either "every player/observer in the campaign" or
 * an explicit list of userIds. Kept symmetric across every "Storyteller
 * pushes to players" feature so the SDL, the picker and the tests all read
 * alike.
 */
export type EventBroadcastTarget = BroadcastTarget;

/**
 * Resolves a `forceOpenEventWindow` target selection down to a concrete,
 * deduplicated list of userIds to deliver the event to.
 *
 * The rule itself lives in campaignMembers now — see
 * `resolveBroadcastTargets` for what "all players" means and why an explicit
 * list is intersected with the roster. This was one of three copies of it,
 * each of which noted it was a copy; the fourth push feature (shared images)
 * is what finally paid for the extraction their comments asked for. The name
 * stays so the events GraphQL layer keeps reading in its own vocabulary.
 */
export function resolveEventBroadcastTargets(
  members: CampaignMember[],
  target: EventBroadcastTarget,
): string[] {
  return resolveBroadcastTargets(members, target);
}
