import { FolderTree } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { EntityCategory } from "../gql/graphql";
import type { EntitySummary } from "../components/EntityWindow";
import type {
  ExplorerCrumb,
  ExplorerNode,
} from "../components/explorer/explorerTypes";
import { groupByCategoryAndType } from "./entityGroups";
import { CATEGORY_ICON } from "./entityLabels";

export const ENTITIES_NODE_ID = "entities";

// Plural, because these name the folders that hold entities. The singular
// forms a picker needs live in entityLabels.ts alongside CATEGORY_ICON, which
// moved there once the create form wanted the same icons.
export const CATEGORY_LABEL: Record<EntityCategory, string> = {
  CHARACTER: "Characters",
  LOCATION: "Locations",
  ORGANIZATION: "Organizations",
  ITEM: "Items",
  OTHER: "Other",
};

// Explorer's entity branch: an "Entities" root over the category folders
// groupByCategoryAndType already produces, each holding its type subfolders.
// The grouping itself is not re-implemented here — this only reshapes it into
// the tree the shell renders, so the fixed category order (and the empty
// categories it deliberately keeps) still come from one place.
export function buildEntityRoot(entities: EntitySummary[]): ExplorerNode {
  const groups = groupByCategoryAndType(entities);
  return {
    id: ENTITIES_NODE_ID,
    label: "Entities",
    icon: FolderTree,
    count: entities.length,
    children: groups.map((group) => ({
      id: `${ENTITIES_NODE_ID}:${group.category}`,
      label: CATEGORY_LABEL[group.category],
      icon: CATEGORY_ICON[group.category],
      count: group.entities.length,
      children: group.typeGroups.map(([type, rows]) => ({
        id: `${ENTITIES_NODE_ID}:${group.category}:${type}`,
        label: type,
        count: rows.length,
        children: [],
      })),
    })),
  };
}

export function isEntityNodeId(nodeId: string): boolean {
  return (
    nodeId === ENTITIES_NODE_ID || nodeId.startsWith(`${ENTITIES_NODE_ID}:`)
  );
}

// Entity.type is an open free string, so it may contain a colon of its own —
// only the first two separators are structural, the rest belong to the type.
// Exported because ExplorerWindow's "New entity here" needs the same split,
// and a second copy of this rule is a second place for it to go wrong.
export function parseEntityNodeId(nodeId: string): {
  category?: EntityCategory;
  type?: string;
} {
  const [, category, ...typeParts] = nodeId.split(":");
  return {
    category: (category as EntityCategory) || undefined,
    type: typeParts.length > 0 ? typeParts.join(":") : undefined,
  };
}

export function entityItemsFor(
  nodeId: string,
  entities: EntitySummary[],
): EntitySummary[] {
  if (!isEntityNodeId(nodeId)) {
    return [];
  }
  const { category, type } = parseEntityNodeId(nodeId);
  return entities.filter(
    (entity) =>
      (!category || entity.category === category) &&
      (!type || entity.type === type),
  );
}

/** The path down to `nodeId`, one segment per folder. See noteBreadcrumb. */
export function entityBreadcrumb(nodeId: string): ExplorerCrumb[] {
  const { category, type } = parseEntityNodeId(nodeId);
  const root: ExplorerCrumb = { id: ENTITIES_NODE_ID, label: "Entities" };
  if (!category) {
    return [root];
  }
  const categoryCrumb: ExplorerCrumb = {
    id: `${ENTITIES_NODE_ID}:${category}`,
    label: CATEGORY_LABEL[category],
  };
  if (!type) {
    return [root, categoryCrumb];
  }
  return [
    root,
    categoryCrumb,
    { id: `${ENTITIES_NODE_ID}:${category}:${type}`, label: type },
  ];
}

export function entityBreadcrumbIcon(nodeId: string): LucideIcon {
  const { category } = parseEntityNodeId(nodeId);
  return category ? CATEGORY_ICON[category] : FolderTree;
}
