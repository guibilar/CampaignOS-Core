import {
  UserId,
  ValidationError,
  type CampaignMemberRepository,
} from "@campaignos/domain";

/**
 * Turns a caller-supplied recipient list into campaign members, or refuses it.
 *
 * Shared by notes, relationships and chat whispers, which each used to resolve
 * the RAW list one membership read per id — before the domain had deduped it,
 * capped it, or decided that recipients were even allowed at this visibility.
 * A list of a few million ids (or one valid id repeated) was a few million
 * queries, on a path a Player can reach. So the order here is the point:
 * dedupe, cap, then one read for the whole set.
 */
export async function resolveCampaignRecipients(
  memberRepository: Pick<CampaignMemberRepository, "findByCampaignAndUsers">,
  campaignId: string,
  rawIds: readonly string[],
  options: { max: number; tooManyMessage: string; notMemberMessage: string },
): Promise<UserId[]> {
  const unique = [...new Set(rawIds)];

  if (unique.length > options.max) {
    throw new ValidationError(options.tooManyMessage);
  }

  const userIds = unique.map((id) => UserId.fromString(id));
  if (userIds.length === 0) return [];

  const members = await memberRepository.findByCampaignAndUsers(
    campaignId,
    userIds,
  );

  if (members.length !== userIds.length) {
    throw new ValidationError(options.notMemberMessage);
  }

  return userIds;
}

/**
 * The most people one targeted note or relationship may name. Generous for a
 * table — it exists to bound the lookup, not to shape play.
 */
export const MAX_TARGETED_RECIPIENTS = 100;
