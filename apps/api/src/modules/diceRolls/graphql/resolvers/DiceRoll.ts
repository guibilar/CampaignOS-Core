import {
  canViewEntity,
  canViewEntitySheet,
  isStorytellerTier,
} from "@campaignos/domain";
import type { DiceRoll as DomainDiceRoll, Entity } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { linkedEntityAccess } from "../guards";

// The linked entity can be reached through any query or subscription that yields
// a dice roll (campaignDiceRolls, the campaignDiceRolled subscription), so its
// visibility is re-checked here against the viewer's own membership — a
// PLAYER/OBSERVER must never see a STORYTELLER/PRIVATE entity via a roll a
// Storyteller made for it. Both `entity` and `entityId` route through this so a
// hidden link leaks neither the object nor its raw id. Cached lookups make the
// second call free.
//
// Accepted edge (Low): on the subscription path the context — and so this
// requestCache — lives for the whole SSE connection, so the entity row and
// membership are read once and reused. If a Storyteller *tightens* an entity's
// visibility (PUBLIC -> STORYTELLER) after a player's stream is already open,
// that player can still see it on rolls pushed later in the same connection,
// until they reconnect. The per-event guard in Subscription.ts re-derives
// membership/ban/session live (uncached), so revocation of the *subscriber*
// still takes effect immediately; only the linked entity's own visibility
// rides the cache. Making this live would reintroduce the per-roll N+1 the
// cache exists to prevent on the campaignDiceRolls query path, so it's left as
// a reconnect-scoped window rather than fixed here.
async function viewableEntity(
  entityId: string | null,
  context: GraphQLContext,
): Promise<Entity | null> {
  if (!entityId) {
    return null;
  }

  const entity = await context.requestCache.findEntity(entityId);

  if (!entity) {
    return null;
  }

  const currentUser = requireCurrentUser(context);
  const membership = await context.requestCache.getMembership(
    entity.CampaignId,
    currentUser.Id.toString(),
  );

  if (
    !membership ||
    !canViewEntity(entity, membership.Role, currentUser.Id.toString())
  ) {
    return null;
  }

  return entity;
}

// Whether this viewer may read the linked entity's sheet — the values a roll's
// metadata can carry (an attribute's rating, say). False when the
// entity is hidden from them outright.
//
// Storyteller-tier viewers read every sheet (canViewEntitySheet's own first
// rule), so nothing is redacted for them — not an unlinked roll, and not a
// roll for an entity that has since been soft-deleted.
//
// A kinded roll with no linked entity is served whole only to its roller.
// The Combat window deliberately drops the entity link from a concealed
// (HIDDEN/MASKED) combatant's rolls so the log doesn't name it, and that
// roll's metadata still carries the monster's skill value; a Player's own
// unlinked roll carries their sheet, which other Players may not read either.
// This used to ask whether the *roller* was currently below Storyteller tier,
// which served a demoted Co-Storyteller's old concealed-combatant rolls whole
// to every player, and one Player's sheet values to the rest of the table.
//
// A soft-deleted linked entity is judged by the row it left behind
// (findLinkedEntityAccess), as the feed's read gate in guards.ts judges it;
// failing closed on every deleted entity redacted a player's own rolls for a
// retired character from that player.
async function mayReadRollSheet(
  diceRoll: DomainDiceRoll,
  context: GraphQLContext,
): Promise<boolean> {
  const currentUser = requireCurrentUser(context);
  const viewerId = currentUser.Id.toString();

  if (!diceRoll.EntityId && !diceRoll.Kind) {
    return true;
  }

  const viewer = await context.requestCache.getMembership(
    diceRoll.CampaignId,
    viewerId,
  );

  if (!viewer) {
    return false;
  }

  if (isStorytellerTier(viewer.Role)) {
    return true;
  }

  if (!diceRoll.EntityId) {
    return diceRoll.RollerUserId === viewerId;
  }

  const sheet =
    (await context.requestCache.findEntity(diceRoll.EntityId)) ??
    (await linkedEntityAccess(context, diceRoll.EntityId));

  return Boolean(
    sheet &&
    canViewEntity(sheet, viewer.Role, viewerId) &&
    canViewEntitySheet(sheet, viewer.Role, viewerId),
  );
}

export const DiceRoll = {
  id: (diceRoll: DomainDiceRoll) => diceRoll.Id.toString(),
  campaignId: (diceRoll: DomainDiceRoll) => diceRoll.CampaignId,
  sessionId: (diceRoll: DomainDiceRoll) => diceRoll.SessionId,
  session: (
    diceRoll: DomainDiceRoll,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    diceRoll.SessionId
      ? context.requestCache.findSession(
          context.sessionService,
          diceRoll.SessionId,
        )
      : null,
  rollerUserId: (diceRoll: DomainDiceRoll) => diceRoll.RollerUserId,
  roller: (diceRoll: DomainDiceRoll, _args: unknown, context: GraphQLContext) =>
    context.requestCache.getMembership(
      diceRoll.CampaignId,
      diceRoll.RollerUserId,
    ),
  // Null when the linked entity isn't viewable, so the id doesn't leak that a
  // hidden entity was rolled for.
  entityId: async (
    diceRoll: DomainDiceRoll,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    (await viewableEntity(diceRoll.EntityId, context))
      ? diceRoll.EntityId
      : null,
  entity: (diceRoll: DomainDiceRoll, _args: unknown, context: GraphQLContext) =>
    viewableEntity(diceRoll.EntityId, context),
  label: (diceRoll: DomainDiceRoll) => diceRoll.Label,
  kind: (diceRoll: DomainDiceRoll) => diceRoll.Kind,
  // Redacted by the roll's own kind for a viewer who may not read the rolling
  // entity's sheet: the dice log is shared, and a Storyteller's skill check for an
  // NPC otherwise told every player that NPC's skill. Field-level, so the
  // query and the subscription (which resolve the same type) both apply it.
  metadataJson: async (
    diceRoll: DomainDiceRoll,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    context.diceRollService.readableMetadataJson(
      diceRoll,
      await mayReadRollSheet(diceRoll, context),
    ),
  groups: (diceRoll: DomainDiceRoll) => diceRoll.Groups,
  modifier: (diceRoll: DomainDiceRoll) => diceRoll.Modifier,
  total: (diceRoll: DomainDiceRoll) => diceRoll.Total,
  visibility: (diceRoll: DomainDiceRoll) => diceRoll.Visibility,
  createdAt: (diceRoll: DomainDiceRoll) => diceRoll.CreatedAt.toISOString(),
};
