import type { MapVisibility } from "./MapVisibility";

/**
 * Keyset page request shared by the map module's list reads: start strictly
 * after `afterId` (the id of the last row of the previous page; it must belong
 * to the same parent), at most `limit` rows, in (createdAt, id) order. A page
 * shorter than `limit` is the end of the list.
 */
export interface PageQuery {
  afterId?: string;
  limit: number;
  /**
   * The visibility levels the viewer may read (permission/MapAccess's
   * readableMapVisibilities), applied in the query so a page limit can't be
   * spent on rows the viewer then never sees. Omitted or null: every level.
   */
  visibilities?: readonly MapVisibility[] | null;
}
