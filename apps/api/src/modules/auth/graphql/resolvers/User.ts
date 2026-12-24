import {
  DELETED_DISPLAY_NAME,
  type User as DomainUser,
} from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import { canViewUserPrivateFields } from "../userFieldVisibility";

export const User = {
  id: (user: DomainUser) => user.Id.toString(),
  role: (user: DomainUser, _args: unknown, context: GraphQLContext) =>
    canViewUserPrivateFields(context, user) ? user.Role : null,
  isDeleted: (user: DomainUser) => user.isDeleted(),

  // markDeleted already anonymized the stored row, so these read as the
  // tombstone without any special-casing here. Kept explicit anyway so a
  // future code path that soft-deletes without anonymizing can't quietly
  // start leaking a departed user's name back into member lists.
  displayName: (user: DomainUser) =>
    user.isDeleted() ? DELETED_DISPLAY_NAME : user.DisplayName,
  avatarUrl: (user: DomainUser) => (user.isDeleted() ? null : user.AvatarUrl),
  // Not anonymized on delete like displayName/avatarUrl: it carries no PII,
  // and it must stay stable so anything that already recorded it (e.g. a
  // resolved CampaignInvite.invitedUser) keeps resolving to the same value.
  campaignOsNumber: (user: DomainUser) => user.CampaignOsNumber,

  // The fields below resolve to null for anyone who isn't this user or a
  // SysAdmin. Null rather than a thrown error on purpose: these are reached
  // through CampaignMember.user, AdminInvite.invitedBy and
  // Session.attendees, where throwing on one member would fail the whole
  // list query for the sake of a field the caller didn't need.
  email: (user: DomainUser, _args: unknown, context: GraphQLContext) =>
    canViewUserPrivateFields(context, user) ? user.Email : null,
  isBanned: (user: DomainUser, _args: unknown, context: GraphQLContext) =>
    canViewUserPrivateFields(context, user) ? user.isBanned() : null,
  bannedAt: (user: DomainUser, _args: unknown, context: GraphQLContext) =>
    canViewUserPrivateFields(context, user) && user.BannedAt
      ? user.BannedAt.toISOString()
      : null,
  createdAt: (user: DomainUser, _args: unknown, context: GraphQLContext) =>
    canViewUserPrivateFields(context, user)
      ? user.CreatedAt.toISOString()
      : null,
  updatedAt: (user: DomainUser, _args: unknown, context: GraphQLContext) =>
    canViewUserPrivateFields(context, user)
      ? user.UpdatedAt.toISOString()
      : null,
  lastLoginAt: (user: DomainUser, _args: unknown, context: GraphQLContext) =>
    canViewUserPrivateFields(context, user) && user.LastLoginAt
      ? user.LastLoginAt.toISOString()
      : null,
};
