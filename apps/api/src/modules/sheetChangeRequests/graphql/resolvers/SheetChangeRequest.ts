import type { SheetChangeRequest as DomainSheetChangeRequest } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";

export const SheetChangeRequest = {
  id: (request: DomainSheetChangeRequest) => request.Id.toString(),
  campaignId: (request: DomainSheetChangeRequest) => request.CampaignId,
  entityId: (request: DomainSheetChangeRequest) => request.EntityId,
  // Routed through the per-request cache like every other entity lookup in
  // a list context — reviewing N requests costs one read per distinct
  // entity, not one per row. No extra viewability gate: everyone who can
  // reach a request (writers, or the requester via mySheetChangeRequest)
  // may see the entity it targets.
  entity: (
    request: DomainSheetChangeRequest,
    _args: unknown,
    context: GraphQLContext,
  ) => context.requestCache.findEntity(request.EntityId),
  requesterUserId: (request: DomainSheetChangeRequest) =>
    request.RequesterUserId,
  requesterMember: (
    request: DomainSheetChangeRequest,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    context.requestCache.getMembership(
      request.CampaignId,
      request.RequesterUserId,
    ),
  proposedExtensionValues: (request: DomainSheetChangeRequest) =>
    request.ProposedExtensionValues,
  status: (request: DomainSheetChangeRequest) => request.Status,
  reviewerUserId: (request: DomainSheetChangeRequest) => request.ReviewerUserId,
  reviewerMember: (
    request: DomainSheetChangeRequest,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    request.ReviewerUserId
      ? context.requestCache.getMembership(
          request.CampaignId,
          request.ReviewerUserId,
        )
      : null,
  reviewedAt: (request: DomainSheetChangeRequest) =>
    request.ReviewedAt?.toISOString() ?? null,
  createdAt: (request: DomainSheetChangeRequest) =>
    request.CreatedAt.toISOString(),
  updatedAt: (request: DomainSheetChangeRequest) =>
    request.UpdatedAt.toISOString(),
};
