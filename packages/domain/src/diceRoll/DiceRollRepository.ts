import { EntityCategory, EntityVisibility } from "../entity";
import { DiceRoll } from "./DiceRoll";
import { DiceRollCursor } from "./DiceRollCursor";
import { DiceRollId } from "./DiceRollId";

export interface DiceRollPage {
  rolls: DiceRoll[];
  hasMore: boolean;
}

/**
 * What the feed's read gate needs to know about a roll's linked entity when
 * that entity has been soft-deleted: the ordinary entity reads skip deleted
 * rows, but whether the viewer could have seen it still decides whether the
 * roll stays in their history — and whether they could have read its sheet
 * decides whether the roll's metadata reaches them unredacted.
 */
export interface DiceRollLinkedEntityAccess {
  Visibility: EntityVisibility;
  OwnerUserId: string | null;
  Category: EntityCategory;
  SheetPublic: boolean;
}

export interface DiceRollRepository {
  findById(id: DiceRollId): Promise<DiceRoll | null>;

  // Newest-first, cursor-paginated feed of every roll in a campaign —
  // tied to a session or not, ordered by (createdAt, id) descending. `before`,
  // when given, excludes rolls at or after that position compared as a tuple
  // (a legacy id-less cursor excludes everything at or after its instant), so
  // repeated calls page backward through history without dropping ties. `entityId`
  // narrows the feed to the rolls made for one entity (its window's Rolls
  // tab); without it the caller would have to walk the whole campaign's
  // history to find them.
  findByCampaignPage(
    campaignId: string,
    before: DiceRollCursor | null,
    limit: number,
    entityId?: string | null,
  ): Promise<DiceRollPage>;

  // The linked entity's access fields, including a soft-deleted row. Null
  // when no such entity row exists at all.
  findLinkedEntityAccess(
    entityId: string,
  ): Promise<DiceRollLinkedEntityAccess | null>;

  create(diceRoll: DiceRoll): Promise<void>;
}
