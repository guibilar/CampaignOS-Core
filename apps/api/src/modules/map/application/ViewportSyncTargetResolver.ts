import { CampaignMember } from "@campaignos/domain";

import {
  resolveBroadcastTargets,
  type BroadcastTarget,
} from "../../campaignMembers/application/BroadcastTargetResolver";

/**
 * Raw target selection off the `forceSyncViewport` mutation's `input.target`
 * argument (KAN-129) — either "every player/observer in the campaign" or an
 * explicit list of userIds (e.g. a single targeted player).
 */
export type ViewportSyncTarget = BroadcastTarget;

/**
 * Resolves a `forceSyncViewport` mutation's target selection down to a
 * concrete, deduplicated list of userIds to deliver the event to.
 *
 * The rule itself lives in campaignMembers now — see
 * `resolveBroadcastTargets` for why "all players" is a static membership
 * decision rather than a presence one, and why an explicit list is
 * intersected with the roster. This was the first of three copies of it; the
 * fourth push feature (shared images) is what paid for the extraction.
 */
export function resolveViewportSyncTargets(
  members: CampaignMember[],
  target: ViewportSyncTarget,
): string[] {
  return resolveBroadcastTargets(members, target);
}
