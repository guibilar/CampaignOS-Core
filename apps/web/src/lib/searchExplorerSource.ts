import { Search } from "lucide-react";

import type { ExplorerNode } from "../components/explorer/explorerTypes";
import { searchTypeMeta, SEARCH_TYPE_ORDER } from "./searchResults";
import type { SearchGroupResult } from "./searchResults";
import type { SearchResultType } from "../gql/graphql";

/**
 * The node id the results root uses, and the prefix its per-type children
 * carry. Parseable back into a `SearchResultType` by `searchNodeType` below —
 * the same "the source owns the id format, the shell just passes the string
 * around" contract `entityExplorerSource` and `noteExplorerSource` follow.
 */
export const SEARCH_NODE_ID = "search";

export function isSearchNodeId(nodeId: string): boolean {
  return nodeId === SEARCH_NODE_ID || nodeId.startsWith(`${SEARCH_NODE_ID}:`);
}

/** The type a search node narrows to, or null for the "all results" root. */
export function searchNodeType(nodeId: string): SearchResultType | null {
  return nodeId === SEARCH_NODE_ID || !isSearchNodeId(nodeId)
    ? null
    : (nodeId.slice(SEARCH_NODE_ID.length + 1) as SearchResultType);
}

/**
 * The folder tree a search produces: one root holding a child per content
 * type that matched, each carrying its own count.
 *
 * This is where the "filter chips + grouped sections with counts" idea lands
 * in Explorer's vocabulary rather than beside it. The tree already exists to
 * say *what kinds of thing there are and how many*, and selecting a node
 * already narrows the pane — so per-type search filters are a tree, not a new
 * control. It also keeps the result list a single ranked run: relevance is
 * comparable within a type and only roughly comparable across them, and a
 * flat list the reader can narrow beats five sections they have to scroll.
 *
 * Types that matched nothing are left out entirely. A folder with a zero
 * beside it is noise in a tree, however useful it is as a section header.
 */
export function buildSearchRoot(groups: SearchGroupResult[]): ExplorerNode {
  const children = SEARCH_TYPE_ORDER.flatMap((type) => {
    const group = groups.find((candidate) => candidate.type === type);

    if (!group || group.hits.length === 0) {
      return [];
    }

    const meta = searchTypeMeta(type);

    return [
      {
        id: `${SEARCH_NODE_ID}:${type}`,
        label: meta.plural,
        icon: meta.icon,
        count: group.hits.length,
        // The server caps hits per type and says so. Printing the capped
        // number bare told the reader a broad query had found exactly the
        // cap, which is the one number it is guaranteed not to be. Safe to
        // show: `hasMore` is computed after visibility filtering, so it
        // cannot be used to measure what was withheld.
        truncated: group.hasMore,
        children: [],
      },
    ];
  });

  return {
    id: SEARCH_NODE_ID,
    label: "Results",
    icon: Search,
    count: children.reduce((total, child) => total + child.count, 0),
    truncated: children.some((child) => child.truncated),
    children,
  };
}
