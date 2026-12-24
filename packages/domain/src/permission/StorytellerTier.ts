import type { CampaignRole } from "../campaignMember";

/**
 * The roles that see everything in a campaign.
 *
 * The single definition of the concept every visibility rule turns on. It
 * previously existed as five byte-identical `STORYTELLER_ROLES` sets (one per
 * `*Access.ts`), an inverted `VISIBILITY_RESTRICTED_ROLES` deny-list in
 * `VisibilityFilter`, and a hard-coded role list in the API layer's timer
 * guard — eleven sites for one rule.
 *
 * The inversion was not merely duplication, it was a fail-open: an
 * allow-list correctly denies a role it has never heard of, while a deny-list
 * silently admits one. Adding a sixth `CampaignRole` would have let it read
 * STORYTELLER-visibility entities through `canViewVisibility` — and so through
 * `Event.participants` and `Note.linkedEntities` — while every allow-list copy
 * correctly hid the events and notes themselves.
 *
 * Expressed as an allow-list for that reason. A new role is restricted until
 * someone deliberately adds it here.
 */
const STORYTELLER_TIER_ROLES = new Set<CampaignRole>([
  "OWNER",
  "STORYTELLER",
  "CO_STORYTELLER",
]);

/**
 * Whether this role sees a campaign's hidden material.
 *
 * Distinct from any single `PermissionAction`: this is about *reading* what
 * the party has not been shown, not about what the role may do. Keep it that
 * way — deriving it from, say, `hasPermission(role, "EDIT_ENTITY")` welds
 * "can see secrets" to "can edit", and the two are separable by design (see
 * `MANAGE_TIMERS`, which exists precisely so a table can hand a Player a
 * clock without handing them the plot).
 */
export function isStorytellerTier(role: CampaignRole): boolean {
  return STORYTELLER_TIER_ROLES.has(role);
}
