import { Relationship } from "./Relationship";
import { RelationshipId } from "./RelationshipId";
import type { CampaignRole } from "../campaignMember";

/** Who is reading; decides which relationships a page may contain. */
export interface RelationshipViewer {
  userId: string;
  role: CampaignRole;
}

export interface FindVisibleRelationshipsPageQuery {
  campaignId: string;
  viewer: RelationshipViewer;
  /** Only relationships with this entity at either end. */
  entityId?: string;
  /**
   * Keyset cursor for the last relationship of the previous page: its
   * `RelationshipPageCursor` (`<createdAt ISO>|<id>`, read with no lookup, so
   * an edge hidden or deleted since the previous page does not break the
   * next), or — from a client that predates it — its bare id, looked up
   * through the viewer's visibility. The page starts strictly after it in
   * (createdAt, id) order.
   */
  afterId?: string;
  /** Page size; the caller enforces the DoS bound. */
  limit: number;
}

export interface RelationshipRepository {
  findById(id: RelationshipId): Promise<Relationship | null>;

  /**
   * One page of the relationships `viewer` may see, oldest first, in a stable
   * (createdAt, id) order.
   *
   * A relationship is visible when BOTH halves of the rule hold: its own level
   * (`canViewRelationshipVisibility`: PUBLIC, or TARGETED at the viewer;
   * Storyteller tier sees every level) AND each endpoint is either an entity
   * the viewer can see (`canViewEntity`) or the relationship's concealed
   * endpoint (KAN-134), whose id is redacted instead. Both are applied inside
   * the query, before the page limit - the capped, unfiltered
   * `findByCampaign` / `findByEntity` this replaces filtered afterwards, so
   * past 500 relationships the newest vanished for everybody and a Player's
   * list shrank by every hidden one among the 500 oldest. A page shorter than
   * `limit` is the end.
   */
  findVisiblePage(
    query: FindVisibleRelationshipsPageQuery,
  ): Promise<Relationship[]>;

  /**
   * Whether a live relationship already occupies the
   * `(campaignId, source, target, type)` slot the partial unique index
   * guards.
   *
   * `excludeId` skips one relationship — the row being edited. Without it an
   * update that leaves the slot unchanged (e.g. repointing target and then
   * back, or editing only the description) would report itself as a
   * duplicate.
   */
  existsByEdge(
    campaignId: string,
    sourceEntityId: string,
    targetEntityId: string,
    type: string,
    excludeId?: RelationshipId,
  ): Promise<boolean>;

  create(relationship: Relationship): Promise<void>;

  /**
   * Writes the columns this request changed (type, description, endpoints,
   * visibility, recipients, concealment) — never `deletedAt` — and only while
   * the relationship is live. Throws NotFoundError when it was deleted in
   * between, including by an endpoint entity's delete cascade.
   */
  update(relationship: Relationship): Promise<void>;

  /** Soft-deletes the relationship if it is still live. */
  softDelete(relationship: Relationship): Promise<boolean>;

  /**
   * Soft-deletes every relationship with the given entity at either end.
   *
   * Entities are soft-deleted, so the database's ON DELETE CASCADE never
   * fires and an edge would otherwise outlive the node it points at —
   * showing up as a dangling half of a relationship in the graph. Soft
   * rather than hard because a relationship carries authored content (its
   * type, description and recipients) that a delete elsewhere shouldn't
   * destroy outright.
   *
   * Returns the number of relationships affected.
   */
  deleteByEntity(entityId: string): Promise<number>;
}
