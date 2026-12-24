import type { EntityCategory } from "../gql/graphql";
import type { EntitySummary } from "../components/EntityWindow";

// Entity.type is an open free string (a plugin can introduce its own), so the
// grouping is derived from the data rather than a fixed list, and sorted
// alphabetically so the order doesn't shift as rows arrive.
export function groupByType(
  entities: EntitySummary[],
): [string, EntitySummary[]][] {
  const groups = new Map<string, EntitySummary[]>();
  for (const entity of entities) {
    const list = groups.get(entity.type) ?? [];
    list.push(entity);
    groups.set(entity.type, list);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

// Fixed enum order (mirrors CATEGORY_ORDER in RelationshipGraphWindow and
// CATEGORIES in EntityFormWindow) so Explorer's folder tree doesn't reshuffle
// as entities are added, renamed, or deleted.
export const CATEGORY_ORDER: EntityCategory[] = [
  "CHARACTER",
  "LOCATION",
  "ORGANIZATION",
  "ITEM",
  "OTHER",
];

export interface CategoryGroup {
  category: EntityCategory;
  entities: EntitySummary[];
  typeGroups: [string, EntitySummary[]][];
}

// Explorer's folder tree: category folders always present (even empty, same
// reasoning as CATEGORY_ORDER above), each holding its type subfolders
// derived the same way groupByType does, just pre-split by category first.
export function groupByCategoryAndType(
  entities: EntitySummary[],
): CategoryGroup[] {
  return CATEGORY_ORDER.map((category) => {
    const inCategory = entities.filter(
      (entity) => entity.category === category,
    );
    return {
      category,
      entities: inCategory,
      typeGroups: groupByType(inCategory),
    };
  });
}
