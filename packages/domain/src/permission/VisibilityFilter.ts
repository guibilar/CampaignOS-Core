import type { CampaignRole } from "../campaignMember";
import { EntityVisibility } from "../entity";
import { isStorytellerTier } from "./StorytellerTier";

/**
 * Expressed as "is this role Storyteller-tier?" rather than the deny-list of
 * restricted roles it used to be.
 *
 * The old form asked whether the role was in `{PLAYER, OBSERVER}` and granted
 * full visibility to everything else, which meant a `CampaignRole` nobody had
 * updated this file for was silently granted access to STORYTELLER-visibility
 * entities — and through `filterEntitiesByAccess`, to `Event.participants` and
 * `Note.linkedEntities` — while the five allow-list-based `*Access.ts` checks
 * correctly denied it. Same rule, opposite polarity, opposite failure mode.
 */
export function canViewVisibility(
  visibility: EntityVisibility,
  role: CampaignRole,
): boolean {
  if (isStorytellerTier(role)) {
    return true;
  }

  return visibility === EntityVisibility.PUBLIC;
}

export function filterByVisibility<T extends { Visibility: EntityVisibility }>(
  items: T[],
  role: CampaignRole,
): T[] {
  if (isStorytellerTier(role)) {
    return items;
  }

  return items.filter((item) => canViewVisibility(item.Visibility, role));
}
