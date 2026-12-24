import { AuthenticationError, ForbiddenError, User } from "@campaignos/domain";
import { GraphQLContext } from "../../../graphql/context";

export function requireCurrentUser(context: GraphQLContext) {
  if (!context.currentUser) {
    throw new AuthenticationError("Not authenticated");
  }
  return context.currentUser;
}

/**
 * Requires a session that came from a password login, not from an API token.
 *
 * API tokens are handed to third-party software — an MCP server, a script, a
 * desktop AI client — and live for months. They exist to narrow what the
 * owner can do, so the operations that could *widen* it have to sit outside
 * what any token can reach:
 *
 * - minting another token, or a leaked READ_ONLY one asks for READ_WRITE and
 *   the whole scope system is decorative;
 * - anything platform-level, since a SysAdmin's "read-only, one campaign"
 *   token would otherwise still ban users and promote SysAdmins.
 *
 * Taking access *away* is deliberately not gated this way — revokeApiToken
 * accepts a token, because a client that notices its own credential is
 * compromised should be able to burn it.
 */
export function requirePasswordSession(context: GraphQLContext): User {
  const currentUser = requireCurrentUser(context);

  if (context.tokenKind === "API_TOKEN") {
    throw new ForbiddenError(
      "This action requires signing in. API tokens cannot perform it.",
    );
  }

  return currentUser;
}

/**
 * Refuses an API token restricted to particular campaigns on operations that
 * name no campaign — the account itself, the owner's other tokens, creating
 * a new campaign. requireCampaignMember is where a restricted token is
 * normally held to its list, and it never runs for these, so without this a
 * token handed to a tool for campaign A could rename the account, list and
 * revoke the owner's other integrations, and create campaigns. Unrestricted
 * tokens and password sessions pass.
 */
export function requireUnrestrictedCredential(context: GraphQLContext): User {
  const currentUser = requireCurrentUser(context);
  const campaignIds = context.tokenScope?.campaignIds;

  if (campaignIds && campaignIds.length > 0) {
    throw new ForbiddenError(
      "This API token is limited to specific campaigns and cannot act on the account itself.",
    );
  }

  return currentUser;
}

/**
 * Platform-level administration: ban/unban, promote, delete, the user list,
 * the audit log, and admin invites (who may hold an account at all).
 *
 * Deliberately requires a password session as well as the role. The campaign
 * restriction on a token cannot help here — none of these operations name a
 * campaign, so requireCampaignMember never runs and a token scoped to one
 * campaign still saw every user's email address.
 */
export function requireSysAdmin(context: GraphQLContext) {
  const currentUser = requirePasswordSession(context);
  if (!currentUser.isSysAdmin()) {
    throw new ForbiddenError("SysAdmin access required.");
  }
  return currentUser;
}
