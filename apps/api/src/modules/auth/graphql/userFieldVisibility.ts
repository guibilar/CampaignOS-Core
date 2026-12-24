import type { User } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";

/**
 * Whether the caller may see the private half of a User: their email
 * address and their ban state. True only for the user themselves and for
 * SysAdmins signed in with a password session.
 *
 * A SysAdmin's API token does not count as SysAdmin here, for the same
 * reason requireSysAdmin refuses it: tokens are handed to third-party
 * software and can be restricted to one campaign, so a "read-only, one
 * campaign" token must not read the platform-private fields of every member
 * it can list. A token still sees the owner's own fields.
 *
 * A plain predicate rather than a schema directive, matching the guards in
 * guards.ts — authorization in this codebase is an explicit call at the top
 * of a resolver, not something woven into the schema.
 *
 * Deliberately *not* "shares a campaign with the caller". That would be a
 * database round-trip on every User field of every member list, and it
 * would still hand every campaign member every peer's address. Peers get
 * displayName, which is what the UI actually needs to identify someone.
 */
export function canViewUserPrivateFields(
  context: GraphQLContext,
  user: User,
): boolean {
  const currentUser = context.currentUser;
  if (!currentUser) {
    return false;
  }

  if (currentUser.Id.equals(user.Id)) {
    return true;
  }

  return currentUser.isSysAdmin() && context.tokenKind !== "API_TOKEN";
}
