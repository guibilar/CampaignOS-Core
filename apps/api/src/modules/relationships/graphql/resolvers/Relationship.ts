import {
  canSeeRelationshipEndpoint,
  RelationshipEndpoint,
  RelationshipPageCursor,
  type Relationship as DomainRelationship,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";

// sourceEntityId/targetEntityId are the one place a concealed relationship
// (KAN-134) actually gets redacted: the domain object always carries the
// real ids, and this is where a non-Storyteller viewer's copy has the
// concealed side blanked to null before it ever reaches the wire. Mirrors
// the per-row requireCampaignMember lookup Note.parent already does
// (apps/api/src/modules/notes/graphql/resolvers/Note.ts).
async function visibleEndpointId(
  relationship: DomainRelationship,
  endpoint: RelationshipEndpoint,
  realId: string,
  context: GraphQLContext,
): Promise<string | null> {
  const membership = await requireCampaignMember(
    context,
    relationship.CampaignId,
  );

  return canSeeRelationshipEndpoint(relationship, endpoint, membership.Role)
    ? realId
    : null;
}

export const Relationship = {
  id: (relationship: DomainRelationship) => relationship.Id.toString(),
  campaignId: (relationship: DomainRelationship) => relationship.CampaignId,
  sourceEntityId: (
    relationship: DomainRelationship,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    visibleEndpointId(
      relationship,
      RelationshipEndpoint.SOURCE,
      relationship.SourceEntityId,
      context,
    ),
  targetEntityId: (
    relationship: DomainRelationship,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    visibleEndpointId(
      relationship,
      RelationshipEndpoint.TARGET,
      relationship.TargetEntityId,
      context,
    ),
  // Goes through the same visibleEndpointId check as sourceEntityId/
  // targetEntityId above — a concealed endpoint must never resolve to the
  // real entity object, or the id redaction it enforces would be pointless.
  // Both the membership lookup and the entity lookup are request-cached
  // (KAN-222), so resolving the nested entity alongside the raw id costs
  // nothing extra.
  sourceEntity: async (
    relationship: DomainRelationship,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const id = await visibleEndpointId(
      relationship,
      RelationshipEndpoint.SOURCE,
      relationship.SourceEntityId,
      context,
    );

    return id ? context.requestCache.findEntity(id) : null;
  },
  targetEntity: async (
    relationship: DomainRelationship,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const id = await visibleEndpointId(
      relationship,
      RelationshipEndpoint.TARGET,
      relationship.TargetEntityId,
      context,
    );

    return id ? context.requestCache.findEntity(id) : null;
  },
  concealedEndpoint: (relationship: DomainRelationship) =>
    relationship.ConcealedEndpoint,
  type: (relationship: DomainRelationship) => relationship.Type,
  description: (relationship: DomainRelationship) => relationship.Description,
  visibility: (relationship: DomainRelationship) => relationship.Visibility,
  recipientIds: (relationship: DomainRelationship) =>
    relationship.RecipientIds.map((userId) => userId.toString()),
  createdAt: (relationship: DomainRelationship) =>
    relationship.CreatedAt.toISOString(),
  updatedAt: (relationship: DomainRelationship) =>
    relationship.UpdatedAt.toISOString(),
  pageCursor: (relationship: DomainRelationship) =>
    RelationshipPageCursor.encode({
      createdAt: relationship.CreatedAt,
      id: relationship.Id.toString(),
    }),
  deletedAt: (relationship: DomainRelationship) =>
    relationship.DeletedAt?.toISOString() ?? null,
};
