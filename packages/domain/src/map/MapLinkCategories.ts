import { EntityCategory } from "../entity";

// Which entity categories a map feature may be linked to. Shared by the
// link-time checks in MarkerService/TerritoryService and by EntityService,
// which refuses a category change that would leave an existing link
// pointing at an entity the feature could never have been linked to.
export const MARKER_LINKABLE_CATEGORIES: readonly EntityCategory[] = [
  EntityCategory.LOCATION,
];

// A Territory can represent either a faction/org's holdings or a plain
// geographic subdivision, so both categories are allowed.
export const TERRITORY_LINKABLE_CATEGORIES: readonly EntityCategory[] = [
  EntityCategory.ORGANIZATION,
  EntityCategory.LOCATION,
];
