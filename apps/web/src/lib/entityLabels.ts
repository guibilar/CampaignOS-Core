import { Building2, File, MapPin, Package, User } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { EntityCategory, EntityVisibility } from "../gql/graphql";
import { CATEGORY_ORDER } from "./entityGroups";

// How the two entity enums are spoken to a user. The create form and the
// entity window's Settings tab ask the same two questions, and until now only
// Settings had answers written out — the create form fell through to the raw
// enum, so the same thing was a "CHARACTER" while being made and a "Character"
// a minute later. One map each, so they can't drift again.
//
// Singular, unlike CATEGORY_LABEL in entityExplorerSource.ts: that one names a
// folder holding many ("Characters"), this one names the one being made.
export const CATEGORY_SINGULAR_LABEL: Record<EntityCategory, string> = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
  OTHER: "Other",
};

// Moved here from entityExplorerSource.ts once a second caller wanted it:
// every form offering a category picker wants the icon alongside the label,
// and Explorer's folder tree is no longer the only place that draws one.
export const CATEGORY_ICON: Record<EntityCategory, LucideIcon> = {
  CHARACTER: User,
  LOCATION: MapPin,
  ORGANIZATION: Building2,
  ITEM: Package,
  OTHER: File,
};

// Derived from CATEGORY_ORDER rather than re-listed, which is the whole point
// of putting this here — a fourth hand-written copy of the five categories
// would be the problem, not the fix.
export const CATEGORY_OPTIONS: { value: EntityCategory; label: string }[] =
  CATEGORY_ORDER.map((value) => ({
    value,
    label: CATEGORY_SINGULAR_LABEL[value],
  }));

// Most-open first: the three levels read as a ladder, and PUBLIC is the API's
// default.
export const VISIBILITY_ORDER: EntityVisibility[] = [
  "PUBLIC",
  "STORYTELLER",
  "PRIVATE",
];

export const VISIBILITY_LABEL: Record<EntityVisibility, string> = {
  PUBLIC: "Public",
  STORYTELLER: "Storyteller only",
  PRIVATE: "Private",
};

export const VISIBILITY_OPTIONS: { value: EntityVisibility; label: string }[] =
  VISIBILITY_ORDER.map((value) => ({ value, label: VISIBILITY_LABEL[value] }));

// Who can actually see it, in one line — visibility is the field most often
// answered wrong, and the labels alone don't say where the line falls.
//
// STORYTELLER and PRIVATE describe the same audience on purpose. The API
// enforces exactly one cut for entities (VisibilityFilter.canViewVisibility:
// PLAYER and OBSERVER see PUBLIC, every Storyteller-tier role sees
// everything), so PRIVATE is an intent marker, not a stricter grant. Do not
// "improve" its hint into "only you" — that would promise a privacy the
// server does not keep. The one carve-out lives elsewhere: a player always
// sees their own PC whatever this is set to (EntityAccess.canViewEntity).
export const VISIBILITY_HINT: Record<EntityVisibility, string> = {
  PUBLIC: "Everyone in the campaign can see this.",
  STORYTELLER: "Hidden from players and observers.",
  PRIVATE: "Also hidden from players and observers — marks it as your own.",
};

// Entities that can be placed on a map (KAN-121/122's Marker/Territory
// entityId constraints) — the only ones a map colour is meaningful for. Was
// spelled out identically in EntityFormWindow and SettingsTab.
export const MAP_LINKABLE_CATEGORIES: EntityCategory[] = [
  "LOCATION",
  "ORGANIZATION",
];
