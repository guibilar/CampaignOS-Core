import type { CampaignRole } from "../campaignMember";
import { MapVisibility } from "../map/MapVisibility";
import { isStorytellerTier } from "./StorytellerTier";

/** Whether `role` may see a map of this visibility. */
export function canViewMapVisibility(
  visibility: MapVisibility,
  role: CampaignRole,
): boolean {
  return isStorytellerTier(role) || visibility === MapVisibility.PUBLIC;
}

/**
 * Whether `role` may see a pin or territory: its own visibility AND the map it
 * sits on. A PUBLIC pin on a hidden map stays hidden — revealing the map is
 * what reveals what is drawn on it, so hiding a dungeon level never needs every
 * feature on it hidden one by one.
 */
export function canViewMapFeature(
  featureVisibility: MapVisibility,
  mapVisibility: MapVisibility,
  role: CampaignRole,
): boolean {
  return (
    canViewMapVisibility(mapVisibility, role) &&
    canViewMapVisibility(featureVisibility, role)
  );
}

/**
 * The visibility levels `role` may read, or null when it reads every level.
 * Lets a list read push the cut into its query, so a page limit taken before
 * filtering cannot let hidden rows crowd visible ones off the page. Derived
 * from canViewMapVisibility so the two cannot disagree.
 */
export function readableMapVisibilities(
  role: CampaignRole,
): MapVisibility[] | null {
  if (isStorytellerTier(role)) {
    return null;
  }
  return Object.values(MapVisibility).filter((visibility) =>
    canViewMapVisibility(visibility, role),
  );
}
