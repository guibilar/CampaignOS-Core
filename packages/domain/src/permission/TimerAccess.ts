import type { CampaignRole } from "../campaignMember";
import { hasPermission } from "./CampaignPermissions";

interface TimerVisibility {
  VisibleToPlayers: boolean;
}

/**
 * Whether a role may see a given timer at all.
 *
 * Keyed on MANAGE_TIMERS rather than on the Storyteller tier, and that is the
 * point. `PermissionAction` documents MANAGE_TIMERS as deliberately separable
 * "for a table that wants to hand players a turn clock" — but this check used
 * to hard-code `OWNER | STORYTELLER | CO_STORYTELLER` in the API layer, so
 * granting a Player that action gave them a timer they could run and could not
 * see, and `campaignTimerChanged` reported every hidden timer to them as
 * DELETED. The one thing the action existed to enable was the one thing
 * changing it could not do.
 *
 * Resolves to exactly the same three roles today, so this is behaviour-
 * preserving — it only stops the two definitions from contradicting each other
 * the moment the permission matrix changes.
 *
 * Lives in the domain rather than `apps/api` because it is a visibility rule
 * over a domain aggregate, like every other `*Access` module here.
 */
export function canViewTimer(
  timer: TimerVisibility,
  role: CampaignRole,
): boolean {
  if (timer.VisibleToPlayers) {
    return true;
  }

  return hasPermission(role, "MANAGE_TIMERS");
}

export function filterTimersForRole<T extends TimerVisibility>(
  timers: T[],
  role: CampaignRole,
): T[] {
  return timers.filter((timer) => canViewTimer(timer, role));
}
