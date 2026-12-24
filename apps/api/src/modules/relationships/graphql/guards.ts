import {
  canViewRelationshipVisibility,
  Relationship,
  RelationshipEndpoint,
  isStorytellerTier,
  NotFoundError,
} from "@campaignos/domain";
import type { CampaignMember } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import { requireCampaignMember } from "../../campaignMembers/graphql/guards";

async function visibleEntityIds(
  context: GraphQLContext,
  campaignId: string,
  membership: CampaignMember,
): Promise<Set<string>> {
  return context.requestCache.visibleEntityIds(
    context.entityService,
    campaignId,
    { userId: membership.UserId.toString(), role: membership.Role },
  );
}

// Both halves of the rule. The relationship's own level (domain) and the
// endpoint rule (here) are ANDed: marking a relationship PUBLIC never
// reveals a link into an entity the viewer can't see, and two public
// endpoints never expose a STORYTELLER/TARGETED relationship between them.
//
// A concealed endpoint (KAN-134) is the one deliberate exception: its real
// id never reaches a non-Storyteller viewer (redacted in resolvers/
// Relationship.ts), so that side's own entity visibility no longer needs to
// gate the whole relationship — nothing leaks either way. This is what lets
// a relationship point at a still-secret, STORYTELLER-only NPC while staying
// visible (with that one side blanked out) instead of vanishing entirely.
function passesEndpointRule(
  relationship: Relationship,
  visibleEntities: Set<string>,
): boolean {
  const sourceOk =
    relationship.ConcealedEndpoint === RelationshipEndpoint.SOURCE ||
    visibleEntities.has(relationship.SourceEntityId);
  const targetOk =
    relationship.ConcealedEndpoint === RelationshipEndpoint.TARGET ||
    visibleEntities.has(relationship.TargetEntityId);

  return sourceOk && targetOk;
}

function passesOwnVisibility(
  relationship: Relationship,
  membership: CampaignMember,
): boolean {
  return canViewRelationshipVisibility(
    relationship,
    membership.UserId,
    membership.Role,
  );
}

/**
 * Single-relationship read gate: the same two-half rule the repository applies
 * to a page (`findVisiblePage`), evaluated for one row. Mirrors how
 * Query.entity rejects a hidden entity — a NotFoundError, the same answer a
 * missing id gets, so holding a hidden relationship's id doesn't confirm it
 * exists.
 */
export async function requireRelationshipViewer(
  context: GraphQLContext,
  relationship: Relationship,
): Promise<void> {
  const membership = await requireCampaignMember(
    context,
    relationship.CampaignId,
  );

  if (isStorytellerTier(membership.Role)) {
    return;
  }

  const visible = await visibleEntityIds(
    context,
    relationship.CampaignId,
    membership,
  );

  if (
    !passesEndpointRule(relationship, visible) ||
    !passesOwnVisibility(relationship, membership)
  ) {
    throw new NotFoundError("Relationship not found.");
  }
}
