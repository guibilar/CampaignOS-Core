import { Entity, type EntityExtensionValues } from "./Entity";
import { EntityCategory } from "./EntityCategory";
import { EntityId } from "./EntityId";
import type { CampaignRole } from "../campaignMember";

export interface EntityFilter {
  type?: string;
  category?: EntityCategory;
  isPlayerCharacter?: boolean;
  nameContains?: string;
  tagIds?: string[];
}

/** Who is reading; decides which entities a page may contain. */
export interface EntityViewer {
  userId: string;
  role: CampaignRole;
}

export interface FindVisibleEntitiesPageQuery {
  campaignId: string;
  viewer: EntityViewer;
  filter?: EntityFilter | null;
  /**
   * Keyset cursor: where the previous page ended. Either an encoded
   * `EntityPageCursor` (`<createdAt ISO>|<id>`, read with no lookup — see
   * that type), or, from clients that predate it, the bare id of the last
   * entity of the previous page, looked up through the viewer's visibility.
   * The page starts strictly after it in (createdAt, id) order.
   */
  afterId?: string;
  /** Page size; the caller enforces the DoS bound. */
  limit: number;
}

export interface EntityRepository {
  findById(id: EntityId): Promise<Entity | null>;

  /**
   * One query for many ids, in place of N `findById` calls.
   *
   * `NoteService` hydrated a note's links with `Promise.all(ids.map(findById))`,
   * which is one database round trip per link. With MAX_NOTE_LINKS at 200,
   * a single accepted document over 500 notes issued ~100k queries — priced
   * at well under the query-cost cap, because the cost model counts resolver
   * invocations rather than round trips.
   *
   * Missing ids are simply absent from the result; order is not guaranteed,
   * so callers that care should re-index by id.
   */
  findByIds(ids: EntityId[]): Promise<Entity[]>;

  /**
   * Persists a soft-deleted entity and clears everything pointing at it, in
   * one transaction.
   *
   * Deliberately one method rather than the five calls EntityService used to
   * make. Those ran as five independent commits, with the entity's deletedAt
   * stamped first and its event participations detached last — so any failure
   * in between left EventParticipant rows referencing a deleted entity, which
   * Event.participants then rendered with the full sheet a Storyteller had
   * just deleted.
   *
   * Orchestration in a repository is not the shape this codebase wants (see
   * AGENTS.md's Repository Rules), and it is here only because the
   * repositories share no unit of work — there is no way for a service to
   * open one transaction across five of them. If an injected-client unit of
   * work ever lands, this should move back into EntityService.
   */
  softDeleteWithCascade(entity: Entity): Promise<void>;

  /**
   * One page of the entities `viewer` may see (the `canViewEntity` rule),
   * oldest first, in a stable (createdAt, id) order.
   *
   * Visibility is applied inside the query, before the page limit. The capped
   * `findByCampaign` this replaces filtered afterwards, so past 500 entities
   * the newest vanished for everybody and a Player's list shrank by every
   * hidden entity among the 500 oldest. A page shorter than `limit` is the end.
   */
  findVisiblePage(query: FindVisibleEntitiesPageQuery): Promise<Entity[]>;

  /**
   * Ids only, every entity of the campaign `viewer` may see, with no row cap.
   *
   * The answer to "is this entity visible to the viewer" for guards that gate
   * *other* records (a relationship's endpoints, a dice roll's entity, a
   * plugin-state participant). They used to read a capped 500-entity roster
   * and treat everything outside it as invisible, so past 500 entities such
   * records vanished for Players. Ids are tens of bytes, so no cap is needed
   * to keep the read bounded in practice.
   */
  findVisibleIds(campaignId: string, viewer: EntityViewer): Promise<string[]>;

  existsByName(campaignId: string, name: string): Promise<boolean>;

  findByName(campaignId: string, name: string): Promise<Entity | null>;

  create(entity: Entity): Promise<void>;

  /**
   * Writes the columns this request changed. `options.sheet` makes the sheet
   * lock part of the same transaction as the write, under a row lock on the
   * entity — checking it beforehand left a window in which a player's submit
   * could land between the check and the write, so the approval later
   * reverted the edit the lock exists to protect:
   *
   * - `{ kind: "unlocked" }`: refuse (ValidationError) while a PENDING sheet
   *   change request exists for the entity.
   * - `{ kind: "approve", ... }`: the one write allowed through the lock.
   *   The named request must still be the PENDING row the reviewer loaded
   *   (same updatedAt); it is marked APPROVED in the same transaction, so a
   *   writer's edit can never land between the claim and the apply, and a
   *   failed apply leaves the request PENDING with nothing to roll back.
   *
   * A write that changes the entity's ownership (owner or player-character
   * flag) also closes any PENDING request whose requester is no longer the
   * owner, in the same transaction.
   */
  update(entity: Entity, options?: EntityUpdateOptions): Promise<void>;
}

export type EntitySheetWrite =
  | { kind: "unlocked" }
  | {
      kind: "approve";
      requestId: string;
      expectedUpdatedAt: Date;
      reviewerUserId: string;
      reviewedAt: Date;
      updatedAt: Date;
    };

/**
 * A partial sheet write: these keys are merged over the entity's sheet as it
 * is stored at the moment of the write — read under the same row lock the
 * sheet lock takes — rather than over the copy this request loaded. Two
 * writers touching different keys (a Storyteller applying damage while the player
 * spends Light) then both land, where two whole-sheet writes put back whichever
 * sheet was read first.
 *
 * `validate` runs on the merged result, inside the transaction, before
 * anything is written; it throws to refuse the write.
 */
export interface EntityExtensionValuesPatch {
  patch: EntityExtensionValues;
  validate: (
    merged: EntityExtensionValues,
    stored: EntityExtensionValues,
  ) => void;
}

export interface EntityUpdateOptions {
  sheet?: EntitySheetWrite;
  // Requires `sheet` (a patch is a sheet write). See EntityExtensionValuesPatch.
  extensionValuesPatch?: EntityExtensionValuesPatch;
  // For a whole-sheet write: checks that depend on the sheet as it is stored
  // NOW (a createOnly answer given by a concurrent patch), run inside the
  // transaction under the same row lock. Throws to refuse the write.
  // Requires `sheet`.
  validateAgainstStoredSheet?: (stored: EntityExtensionValues) => void;
}
