import { CampaignMember } from "@campaignos/domain";

/**
 * Raw target selection off a "Storyteller pushes something to players"
 * mutation's `target` argument — either "every player/observer in the
 * campaign" or an explicit list of userIds (typically one).
 */
export interface BroadcastTarget {
  allPlayers: boolean;
  userIds: string[];
}

/**
 * Resolves a target selection down to a concrete, deduplicated list of
 * userIds to deliver to.
 *
 * The one copy. There were three near-identical ones —
 * `resolveViewportSyncTargets` (map), `resolveEventBroadcastTargets` (events)
 * and `resolveForceOpenTargetUserIds` (entities, inline in its resolver) —
 * each carrying its own docblock explaining that it was a copy. Their own
 * comments said to collapse them when the next one arrived; a fourth push
 * feature (shared images) is that. Those three now delegate here and keep
 * their names, so no call site changed and each module still reads in its own
 * vocabulary.
 *
 * It lives in campaignMembers because that is what it actually reasons about:
 * a roster and its roles. Anywhere else, one push module would be importing
 * another's application layer for a rule that belongs to neither.
 *
 * There is no presence/online tracking in this app, so "all players" is a
 * static membership decision: every `CampaignMember` with role `PLAYER` or
 * `OBSERVER`, whether or not they currently hold a subscription. A
 * Storyteller/Co-Storyteller/Owner is never an implicit target — they are the
 * one broadcasting.
 *
 * An explicit `userIds` list is intersected with the real roster (any role),
 * so a stale or invented id silently drops rather than a resolver trusting
 * arbitrary caller input as a delivery target.
 */
export function resolveBroadcastTargets(
  members: CampaignMember[],
  target: BroadcastTarget,
): string[] {
  if (target.allPlayers) {
    return members
      .filter(
        (member) => member.Role === "PLAYER" || member.Role === "OBSERVER",
      )
      .map((member) => member.UserId.toString());
  }

  const rosterIds = new Set(members.map((member) => member.UserId.toString()));

  return Array.from(new Set(target.userIds)).filter((userId) =>
    rosterIds.has(userId),
  );
}
