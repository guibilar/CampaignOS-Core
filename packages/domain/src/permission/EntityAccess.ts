import type { CampaignRole } from "../campaignMember";
import { EntityCategory, EntityVisibility } from "../entity";
import { hasPermission } from "./CampaignPermissions";
import { canViewVisibility } from "./VisibilityFilter";

// Ownership-aware counterparts to VisibilityFilter's role-only helpers. An
// owned Player Character is always visible to its owning player — a PC is
// the one entity a player must never lose access to, whatever visibility
// the Storyteller set on it. Deliberately additive: canViewVisibility keeps
// its role-only signature because the "sees every entity" tier check has no
// single entity (and so no owner) to consult — filterEntitiesByAccess below
// still asks it that way, and isStorytellerTier answers it everywhere else.

interface ViewableEntity {
  Visibility: EntityVisibility;
  OwnerUserId: string | null;
}

export function canViewEntity(
  entity: ViewableEntity,
  role: CampaignRole,
  viewerUserId: string | null,
): boolean {
  if (canViewVisibility(entity.Visibility, role)) {
    return true;
  }

  return viewerUserId !== null && entity.OwnerUserId === viewerUserId;
}

export function filterEntitiesByAccess<T extends ViewableEntity>(
  entities: T[],
  role: CampaignRole,
  viewerUserId: string | null,
): T[] {
  // Storyteller-tier roles see every entity — return the input untouched
  // (same fast path filterByVisibility had, which callers' request caches
  // rely on for reference identity).
  if (canViewVisibility(EntityVisibility.PRIVATE, role)) {
    return entities;
  }

  return entities.filter((entity) => canViewEntity(entity, role, viewerUserId));
}

interface SheetBearingEntity {
  Category: EntityCategory;
  OwnerUserId: string | null;
  SheetPublic: boolean;
}

/**
 * Whether a viewer may read an entity's extensionValues (its sheet/stats),
 * assuming they can already see the entity itself. Two regimes:
 *
 * - CHARACTER (PCs, NPCs, monsters): writer roles and the owning player
 *   only — a hard rule, not a per-entity choice. Stats are the
 *   Storyteller's screen; a player sees exactly one character's numbers,
 *   their own.
 * - Everything else (items, tomes, artifacts, ...): the writer's per-entity
 *   call via Entity.SheetPublic, hidden by default.
 */
export function canViewEntitySheet(
  entity: SheetBearingEntity,
  role: CampaignRole,
  viewerUserId: string | null,
): boolean {
  if (hasPermission(role, "EDIT_ENTITY")) {
    return true;
  }

  if (entity.Category === EntityCategory.CHARACTER) {
    return viewerUserId !== null && entity.OwnerUserId === viewerUserId;
  }

  return entity.SheetPublic;
}

interface OwnableEntity {
  IsPlayerCharacter: boolean;
  OwnerUserId: string | null;
}

/**
 * Whether `userId` may act on `entity` as its owning player (the narrow
 * description/sheet/portrait path). Ownership alone is not enough: the role
 * must still be PLAYER, so a player demoted to OBSERVER (read-only by
 * definition) stops editing the PC they used to play.
 */
export function canActAsCharacterOwner(
  entity: OwnableEntity,
  userId: string,
  role: CampaignRole,
): boolean {
  return (
    role === "PLAYER" &&
    entity.IsPlayerCharacter &&
    entity.OwnerUserId === userId
  );
}

// The only Entity fields a player-owner may change on their own PC —
// resolvers use this to reject an owner-path update carrying anything else
// (name, visibility, category, ownership, ... stay writer-only).
// `extensionValues` routes through the approval flow when the campaign's
// requireSheetApproval is on. `extensionValuesPatch` is the same sheet write
// limited to the keys the player changed, so a Storyteller's write landing while
// the player edits (combat damage) isn't reverted by the player's Save.
export const OWNER_EDITABLE_ENTITY_FIELDS = [
  "description",
  "extensionValues",
  "extensionValuesPatch",
] as const;

export type OwnerEditableEntityField =
  (typeof OWNER_EDITABLE_ENTITY_FIELDS)[number];
