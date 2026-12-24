import type { AdminAuditEntry as DomainEntry } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";

export const AdminAuditEntry = {
  id: (entry: DomainEntry) => entry.Id.toString(),
  action: (entry: DomainEntry) => entry.Action,
  targetType: (entry: DomainEntry) => entry.TargetType,
  targetId: (entry: DomainEntry) => entry.TargetId,
  ip: (entry: DomainEntry) => entry.Ip,
  createdAt: (entry: DomainEntry) => entry.CreatedAt.toISOString(),

  // Resolved lazily so the list query doesn't join users it may not be
  // asked for. findById intentionally returns soft-deleted rows, so an
  // action by an account that has since been deleted still names its actor
  // — as a tombstone, via the User resolvers.
  actor: async (entry: DomainEntry, _args: unknown, context: GraphQLContext) =>
    entry.ActorUserId
      ? await context.userRepository.findById(entry.ActorUserId)
      : null,
  target: async (
    entry: DomainEntry,
    _args: unknown,
    context: GraphQLContext,
  ) =>
    entry.TargetUserId
      ? await context.userRepository.findById(entry.TargetUserId)
      : null,
};
