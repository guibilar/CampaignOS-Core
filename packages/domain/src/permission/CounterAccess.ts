import type { CampaignRole } from "../campaignMember";
import { hasPermission } from "./CampaignPermissions";

interface CounterVisibility {
  VisibleToPlayers: boolean;
}

/**
 * Whether a role may see a given counter at all.
 *
 * Keyed on `EDIT_ENTITY`, which is the action `requireCampaignWriter` — and so
 * every counter mutation — already resolves against. Written as a permission
 * check rather than a role list for the reason `canViewTimer` documents at
 * length: a hard-coded tier in the API layer and a permission matrix in the
 * domain are two definitions of one rule, and they only have to disagree once.
 *
 * The counter half of the split this makes possible: a writer sees every
 * counter, a Player or Observer sees the ones deliberately revealed. Note that
 * seeing a counter is not seeing all of it — the per-step consequences are
 * redacted per viewer at the read boundary, because "you can watch the clock
 * fill" and "you can read what happens at six" are different permissions.
 */
export function canViewCounter(
  counter: CounterVisibility,
  role: CampaignRole,
): boolean {
  if (counter.VisibleToPlayers) {
    return true;
  }

  return hasPermission(role, "EDIT_ENTITY");
}

/**
 * Whether this role reads a counter in full, consequences included.
 *
 * Deliberately *not* derived from `canViewCounter` above. Every revealed
 * counter passes that check for everyone, so reusing it would hand the whole
 * table the prep the reveal was supposed to withhold — which is the single
 * mistake this feature can make.
 */
export function canViewCounterConsequences(role: CampaignRole): boolean {
  return hasPermission(role, "EDIT_ENTITY");
}

/**
 * Whether this role reads counters the table has not been shown. The
 * list-level form of `canViewCounter`, for narrowing a query before it runs.
 */
export function canViewHiddenCounters(role: CampaignRole): boolean {
  return hasPermission(role, "EDIT_ENTITY");
}

export function filterCountersForRole<T extends CounterVisibility>(
  counters: T[],
  role: CampaignRole,
): T[] {
  return counters.filter((counter) => canViewCounter(counter, role));
}
