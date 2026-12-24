import type { CampaignRole } from "../campaignMember";
import { EventVisibility } from "../event";
import { isStorytellerTier } from "./StorytellerTier";

export function canViewEventVisibility(
  visibility: EventVisibility,
  role: CampaignRole,
): boolean {
  if (isStorytellerTier(role)) {
    return true;
  }

  return visibility === EventVisibility.PUBLIC;
}

export function filterEventsByVisibility<
  T extends { Visibility: EventVisibility },
>(events: T[], role: CampaignRole): T[] {
  if (isStorytellerTier(role)) {
    return events;
  }

  return events.filter((event) =>
    canViewEventVisibility(event.Visibility, role),
  );
}

/**
 * The visibility levels `role` may read, or null when it reads every level.
 *
 * Exists so a list read can push the cut into its query rather than filtering
 * after one: the full-event reads are capped (MAX_LIST_RESULTS), and a cap
 * taken before filtering lets Storyteller-only rows crowd a Player's visible
 * events off the end of the list without any sign that anything was cut.
 * Derived from canViewEventVisibility so the two cannot disagree.
 */
export function readableEventVisibilities(
  role: CampaignRole,
): EventVisibility[] | null {
  if (isStorytellerTier(role)) {
    return null;
  }

  return Object.values(EventVisibility).filter((visibility) =>
    canViewEventVisibility(visibility, role),
  );
}
