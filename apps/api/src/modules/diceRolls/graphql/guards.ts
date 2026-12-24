import {
  CampaignMember,
  canViewEntity,
  canViewSession,
  DiceRoll,
  DiceRollLinkedEntityAccess,
  Session,
  SessionStatus,
  ValidationError,
  isStorytellerTier,
} from "@campaignos/domain";
import { GraphQLContext } from "../../../graphql/context";
import { requireCampaignRole } from "../../campaignMembers/graphql/guards";
import { requireSessionViewer } from "../../sessions/graphql/guards";

export async function requireCampaignDiceRoller(
  context: GraphQLContext,
  campaignId: string,
): Promise<CampaignMember> {
  return requireCampaignRole(context, campaignId, "CREATE_DICE_ROLL");
}

/**
 * Gate for rolling *into* a session: the roller must be able to view the
 * session (attendee, or Storyteller-tier, or it's PUBLIC — see
 * SessionAccess.canViewSession) AND the session must currently be
 * IN_PROGRESS. Reading a session's rolls uses only the view half of this
 * (requireSessionViewer directly) — status never gates reads, only writes.
 */
export async function requireRollableSession(
  context: GraphQLContext,
  session: Session,
): Promise<void> {
  await requireSessionViewer(context, session);

  if (session.Status !== SessionStatus.IN_PROGRESS) {
    throw new ValidationError(
      "Rolls can only be logged to a session that is in progress.",
    );
  }
}

/**
 * Second half of the read-gate below: the roll's *linked entity*.
 *
 * Redacting `DiceRoll.entityId`/`entity` (resolvers/DiceRoll.ts) hides which
 * entity a roll belongs to, but not the roll itself — so a Storyteller's
 * roll for a still-secret NPC survived into a player's feed with its label
 * ("Keen Eyes"), dice and total intact, only the attribution blanked. The
 * label alone is content a player was never meant to read, so the roll has to
 * go, not just its link.
 *
 * A roll with no linked entity is attributable to nobody and stays visible —
 * that's the ordinary case for a player rolling for themselves.
 *
 * Goes through the campaign-wide roster (requestCache.listEntities, memoized
 * per request) rather than a findEntity per roll, so filtering a 100-roll
 * page costs one query instead of a hundred — the same shape relationships'
 * `visibleEntityIds` uses for exactly this reason.
 *
 * A soft-deleted entity is judged by the visibility it had: entities are never
 * hard-deleted, so the schema's `onDelete: SetNull` ("deleting the character
 * shouldn't erase the roll") never fires, and failing closed on every deleted
 * entity hid a player's own rolls for a retired character from the player.
 * Judging the deleted row instead keeps that history while a deleted
 * still-secret NPC's rolls stay hidden. The attribution is redacted either
 * way, since DiceRoll.entity/entityId only resolve live entities.
 *
 * Safe on the subscription path too, but only because the cache is now
 * replaced at the start of every published event (graphql/executionBudget.ts).
 * It was not before: a subscription is one request for the whole life of its
 * SSE connection, so this roster was a snapshot taken when the first roll
 * arrived, and an NPC flipped PUBLIC -> STORYTELLER mid-session kept streaming
 * its rolls — label, dice and totals — to every player already watching, until
 * they happened to reconnect.
 */
async function canViewDiceRollEntityForMember(
  context: GraphQLContext,
  membership: CampaignMember,
  diceRoll: DiceRoll,
): Promise<boolean> {
  if (!diceRoll.EntityId) {
    return true;
  }

  // Storyteller-tier roles see every entity, so the roster can't exclude
  // anything for them — skip the lookup entirely.
  if (isStorytellerTier(membership.Role)) {
    return true;
  }

  const visible = await context.requestCache.visibleEntityIds(
    context.entityService,
    diceRoll.CampaignId,
    { userId: membership.UserId.toString(), role: membership.Role },
  );

  if (visible.has(diceRoll.EntityId)) {
    return true;
  }

  // A miss is normally "hidden or deleted", but it can also be an entity
  // created between this execution's id read and the roll being published —
  // dropping those outright would silently hide a brand-new NPC's rolls from
  // every connected player. A miss is rare, and findEntity is memoized per
  // id, so this stays a single extra read rather than a per-roll one. It is
  // a *fresh* read either way now that the cache is per event, so it cannot
  // resurrect a stale visibility.
  const entity = await context.requestCache.findEntity(diceRoll.EntityId);

  if (entity) {
    return canViewEntity(entity, membership.Role, membership.UserId.toString());
  }

  const deleted = await linkedEntityAccess(context, diceRoll.EntityId);

  return Boolean(
    deleted &&
    canViewEntity(deleted, membership.Role, membership.UserId.toString()),
  );
}

// Memoized per request (keyed on the request's own cache object) so a page of
// rolls for one deleted character costs one lookup rather than one per roll.
// Exported for the entity-scoped feed and the metadata redaction
// (resolvers/DiceRoll.ts), which judge a deleted entity the same way.
const linkedEntityAccessByRequest = new WeakMap<
  object,
  Map<string, Promise<DiceRollLinkedEntityAccess | null>>
>();

export function linkedEntityAccess(
  context: GraphQLContext,
  entityId: string,
): Promise<DiceRollLinkedEntityAccess | null> {
  let perRequest = linkedEntityAccessByRequest.get(context.requestCache);

  if (!perRequest) {
    perRequest = new Map();
    linkedEntityAccessByRequest.set(context.requestCache, perRequest);
  }

  let pending = perRequest.get(entityId);

  if (!pending) {
    pending = context.diceRollService.findLinkedEntityAccess(entityId);
    perRequest.set(entityId, pending);
  }

  return pending;
}

/**
 * Gate for an *entity-scoped* roll feed (`campaignDiceRolls(entityId:)`).
 *
 * Existence oracle (same class as KAN-238 in the relationships module): an
 * entity-scoped feed filters on the *supplied* entityId before the per-roll
 * redaction runs, and that redaction only blanks a roll's attribution — the
 * rows themselves survive. So a PLAYER/OBSERVER holding a still-secret NPC's
 * id could read that NPC's whole roll history (free-text labels like "Spot
 * Hidden", dice and totals), and a non-empty page would confirm the entity
 * exists at all. Gate on the supplied entity's own visibility up front: no
 * viewable entity, nothing to correlate. Storyteller-tier roles see every
 * entity, so this is a no-op for them — and for a feed with no entity scope.
 *
 * A soft-deleted entity is judged by the row it left behind, as the per-roll
 * gate judges it (above) — otherwise a player opening their retired
 * character's Rolls tab got an empty feed while the campaign log still showed
 * them those very rolls.
 */
export async function mayReadEntityRollFeed(
  context: GraphQLContext,
  membership: CampaignMember,
  entityId: string | null | undefined,
): Promise<boolean> {
  if (!entityId || isStorytellerTier(membership.Role)) {
    return true;
  }

  const entity =
    (await context.requestCache.findEntity(entityId)) ??
    (await linkedEntityAccess(context, entityId));

  return Boolean(
    entity &&
    canViewEntity(entity, membership.Role, membership.UserId.toString()),
  );
}

/**
 * Read-gate for a single roll in the aggregated campaign feed
 * (`campaignDiceRolls`/`campaignDiceRolled`, KAN-142): a session-less roll
 * is visible to any campaign member, a session-tied roll only to whoever
 * can view that session (`SessionAccess.canViewSession`), and — either way —
 * only when the roll's linked entity is one the viewer may see. Takes an
 * already-resolved `membership` rather than re-deriving it, since callers
 * filtering a whole page/stream already have it from their own base gate.
 */
export async function canViewDiceRollForMember(
  context: GraphQLContext,
  membership: CampaignMember,
  diceRoll: DiceRoll,
): Promise<boolean> {
  if (!(await canViewDiceRollEntityForMember(context, membership, diceRoll))) {
    return false;
  }

  if (!diceRoll.SessionId) {
    return true;
  }

  // Through the request cache: a page of rolls is mostly a handful of
  // sessions, and an uncached lookup per row made this the most expensive
  // read in the API (see RequestCache.findSession).
  const session = await context.requestCache.findSession(
    context.sessionService,
    diceRoll.SessionId,
  );

  if (!session) {
    return false;
  }

  const attendeeIds = await context.requestCache.listSessionAttendeeUserIds(
    context.sessionService,
    diceRoll.SessionId,
  );

  return canViewSession(
    session,
    membership.UserId,
    membership.Role,
    attendeeIds,
  );
}
