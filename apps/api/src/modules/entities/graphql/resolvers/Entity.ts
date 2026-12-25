import {
  canViewEntity,
  canViewEntitySheet,
  EntityPageCursor,
  isUploadOwnedBy,
} from "@campaignos/domain";
import type { Entity as DomainEntity } from "@campaignos/domain";
import { GraphQLContext } from "../../../../graphql/context";
import { signSharedImageToken } from "../../../sharedImages/application/sharedImageToken";

const UPLOAD_PATH = /^\/uploads\/[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/;

// The only way a member receives an entity they cannot read is
// forceOpenEntityWindow's deliberate reveal (KAN-132). The uploads route
// gates a portrait on canViewEntity, so the raw `/uploads/<entityId>/…`
// path would 403 for exactly those viewers — and would name the hidden
// entity's id in the URL besides. Hand them a sealed `/shared-images/`
// grant instead: the same mechanism "show image to players" uses, which
// re-checks membership and the owner's campaign on every request but not
// the owner's visibility. Every other viewer gets the stored path.
async function resolveImage(
  entity: DomainEntity,
  context: GraphQLContext,
): Promise<string | null> {
  const image = entity.Image;

  if (!image || !UPLOAD_PATH.test(image) || !context.currentUser) {
    return image;
  }

  const membership = await context.requestCache.getMembership(
    entity.CampaignId,
    context.currentUser.Id.toString(),
  );

  if (
    !membership ||
    canViewEntity(entity, membership.Role, membership.UserId.toString())
  ) {
    return image;
  }

  // The grant skips the owning record's visibility, and the reveal was of this
  // entity alone. `image` can name another record's file, which nobody
  // decided to show.
  if (!isUploadOwnedBy(image, entity.Id.toString())) {
    return null;
  }

  return `/shared-images/${signSharedImageToken({
    path: image,
    campaignId: entity.CampaignId,
  })}`;
}

// Per-viewer sheet gate, resolved against the same request-cached
// membership every other per-entity check uses. Fails closed: no
// authenticated user or no membership (e.g. a stale subscription context)
// reads as "cannot view the sheet" rather than throwing, so one redacted
// field never breaks the query around it. This runs on every path that
// yields an Entity — queries, mutations returning the entity, and
// subscription payloads (forceOpenEntityWindow included: the entity-level
// reveal is intentional there, the sheet redaction still applies).
async function viewerCanSeeSheet(
  entity: DomainEntity,
  context: GraphQLContext,
): Promise<boolean> {
  const currentUser = context.currentUser;

  if (!currentUser) {
    return false;
  }

  const membership = await context.requestCache.getMembership(
    entity.CampaignId,
    currentUser.Id.toString(),
  );

  if (!membership) {
    return false;
  }

  return canViewEntitySheet(
    entity,
    membership.Role,
    membership.UserId.toString(),
  );
}

export const Entity = {
  id: (entity: DomainEntity) => entity.Id.toString(),
  campaignId: (entity: DomainEntity) => entity.CampaignId,
  type: (entity: DomainEntity) => entity.Type,
  category: (entity: DomainEntity) => entity.Category,
  name: (entity: DomainEntity) => entity.Name,
  description: (entity: DomainEntity) => entity.Description,
  icon: (entity: DomainEntity) => entity.Icon,
  image: (entity: DomainEntity, _args: unknown, context: GraphQLContext) =>
    resolveImage(entity, context),
  color: (entity: DomainEntity) => entity.Color,
  // Redacted per viewer — `{}` rather than null so the field can stay
  // JSON! and an empty sheet and a hidden one are told apart by
  // `canViewSheet` below, not by nullability.
  extensionValues: async (
    entity: DomainEntity,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    (await viewerCanSeeSheet(entity, context)) ? entity.ExtensionValues : {},
  canViewSheet: (
    entity: DomainEntity,
    _args: unknown,
    context: GraphQLContext,
  ) => viewerCanSeeSheet(entity, context),
  sheetPublic: (entity: DomainEntity) => entity.SheetPublic,
  visibility: (entity: DomainEntity) => entity.Visibility,
  isPlayerCharacter: (entity: DomainEntity) => entity.IsPlayerCharacter,
  hiddenFromGraph: (entity: DomainEntity) => entity.HiddenFromGraph,
  ownerUserId: (entity: DomainEntity) => entity.OwnerUserId,
  // Through the request cache, like canViewEntitySheet above and tags below:
  // listing N entities with their owners otherwise issues N membership reads,
  // and a party's entities share only a handful of distinct owners.
  ownerMember: (
    entity: DomainEntity,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    entity.OwnerUserId
      ? context.requestCache.getMembership(
          entity.CampaignId,
          entity.OwnerUserId,
        )
      : null,
  createdAt: (entity: DomainEntity) => entity.CreatedAt.toISOString(),
  updatedAt: (entity: DomainEntity) => entity.UpdatedAt.toISOString(),
  pageCursor: (entity: DomainEntity) =>
    EntityPageCursor.encode({
      createdAt: entity.CreatedAt,
      id: entity.Id.toString(),
    }),
  deletedAt: (entity: DomainEntity) => entity.DeletedAt?.toISOString() ?? null,
  // Routed through the per-request cache so listing N entities with their tags
  // doesn't issue N uncached queries (N+1) — mirrors ownerMember/markers.
  tags: (entity: DomainEntity, _args: unknown, context: GraphQLContext) =>
    context.requestCache.listEntityTags(
      context.tagService,
      entity.Id.toString(),
    ),
};
