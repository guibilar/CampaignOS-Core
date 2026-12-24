import { type CampaignMember, UserId } from "@campaignos/domain";

import type { GraphQLContext } from "./context";
import { resolveSessionUser, resolveUsableAccount } from "./session";

/**
 * What to do when a subscription's *credential* — not its membership — turns
 * out to be dead mid-stream. Registered per operation context by the
 * transport (websocket.ts); absent in tests and on any path that has no
 * socket to act on.
 *
 * Dropping events is right for a membership that ended: the person really may
 * no longer read this campaign. It is wrong for a credential that was merely
 * replaced. Changing a password bumps `sessionsValidFrom` and sets a new
 * cookie, and every *other* tab's socket keeps the claims it connected with —
 * so every event was silently dropped while that tab's ordinary queries kept
 * working on the new cookie, and nothing told it to reconnect. Closing the
 * socket makes the client reconnect, and the handshake carries whatever cookie
 * the browser now holds: a replaced session resumes, and a revoked one comes
 * back unauthenticated and is refused at subscribe like any other.
 */
const sessionRevokedHandlers = new WeakMap<object, () => void>();

export function onSubscriptionSessionRevoked(
  context: object,
  handler: () => void,
): void {
  sessionRevokedHandlers.set(context, handler);
}

/**
 * Re-derives, right now, whether the subscriber is still a member of a
 * campaign — and still has a usable session at all.
 *
 * A subscription's context is built once, when the SSE connection opens,
 * and then lives for as long as the client stays connected. Everything on
 * it is a snapshot: `currentUser` is the user row as it looked at connect
 * time, and a guard called in `subscribe()` decides membership exactly
 * once. Neither notices a member being removed, demoted, banned or deleted
 * while the stream is open, so without a per-event check a revoked
 * subscriber keeps receiving campaign traffic indefinitely.
 *
 * Call this from a channel's `resolve`, not its `subscribe`, and drop the
 * event by returning null when it answers null. `campaignDiceRolled`
 * already worked this way for session visibility; this generalizes it and
 * adds the session half.
 *
 * Deliberately goes through campaignMemberService rather than
 * context.requestCache: that cache is scoped to a request, and a
 * subscription is one request for its whole lifetime, so a cached
 * membership would be the very snapshot this exists to avoid.
 */
export async function currentCampaignMembership(
  context: GraphQLContext,
  campaignId: string,
): Promise<CampaignMember | null> {
  const userId = context.currentUserId;

  if (!userId) {
    return null;
  }

  if (!(await isSubscriptionCredentialValid(context))) {
    sessionRevokedHandlers.get(context)?.();
    return null;
  }

  // A campaign-restricted token narrows what it may be pushed, exactly as
  // requireCampaignMember narrows what it may request.
  const allowed = context.tokenScope?.campaignIds;

  if (allowed && allowed.length > 0 && !allowed.includes(campaignId)) {
    return null;
  }

  return context.campaignMemberService.getMembership(campaignId, userId);
}

/**
 * Whether the credential a subscription connected with is still honoured:
 * the account exists and is not banned, a JWT was not issued before the
 * account's `sessionsValidFrom`, and an API token has not been revoked or
 * expired.
 *
 * Shared by the per-event check above and by the transport's immediate
 * revocation (liveOperations.ts), which re-runs it for one user's sockets the
 * moment a logout, password change, ban or token revocation lands — so an
 * idle socket is closed at once instead of on its next event.
 */
export async function isSubscriptionCredentialValid(
  context: GraphQLContext,
): Promise<boolean> {
  const userId = context.currentUserId;

  if (!userId) {
    return false;
  }

  // An API token carries its own revocation, independent of the account's.
  // Checked before the user row is read so a revoked token costs one query
  // rather than two.
  if (context.tokenKind === "API_TOKEN") {
    if (
      !context.apiTokenId ||
      !(await context.apiTokenService.findUsableById(context.apiTokenId))
    ) {
      return false;
    }
  }

  // One read of the live row, shared by both credential kinds. A ban or a
  // deletion since the connection opened has to end delivery, not just
  // future connections.
  const user = await context.userRepository.findById(UserId.fromString(userId));

  // The remaining half differs: a JWT is additionally revoked by
  // sessionsValidFrom, which an API token deliberately survives.
  return context.tokenKind === "API_TOKEN"
    ? resolveUsableAccount(user) !== null
    : context.tokenClaims !== null &&
        resolveSessionUser(user, context.tokenClaims) !== null;
}
