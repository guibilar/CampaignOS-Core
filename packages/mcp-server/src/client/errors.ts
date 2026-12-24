/**
 * A failure the model should see and can usually act on, as opposed to a
 * transport fault it can do nothing about.
 *
 * The API maps every domain error to a code in `extensions.code`
 * (BAD_USER_INPUT / FORBIDDEN / UNAUTHENTICATED / NOT_FOUND /
 * TOO_MANY_REQUESTS). Carrying it through means a tool can say "you don't
 * have permission on that campaign" rather than "request failed", which is
 * the difference between the model correcting itself and the model retrying
 * the same call.
 */
export class CampaignOSError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
    /** From the API's rate limiter, when it says how long to wait. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "CampaignOSError";
  }

  /**
   * Advice appended to the message for the codes where the model's next move
   * is genuinely different. Silence for the rest — a guess dressed as
   * guidance is worse than none.
   */
  get hint(): string | null {
    switch (this.code) {
      case "UNAUTHENTICATED":
        return "The API token is missing, revoked, or expired — or its owner's account is banned, which revokes every token it holds. It needs to be replaced in the MCP client's configuration with a token from an account in good standing; retrying will not help.";
      case "FORBIDDEN":
        return "The token's owner lacks the required campaign role, or the token is restricted to other campaigns. Retrying will not help.";
      case "TOO_MANY_REQUESTS":
        return this.retryAfterMs !== undefined
          ? `Rate limited. Wait about ${Math.max(1, Math.ceil(this.retryAfterMs / 1000))} seconds before retrying.`
          : "Rate limited. Wait before retrying.";
      case "BAD_USER_INPUT":
        return isArchivedCampaignMessage(this.message)
          ? "The campaign is archived and read-only: no write to it will succeed, and retrying will not help. Reads still work."
          : null;
      default:
        return null;
    }
  }
}

/**
 * The API's refusal for any write to an archived campaign
 * (apps/api campaignMembers/graphql/archivedCampaign.ts). It arrives as an
 * ordinary BAD_USER_INPUT, so the message is the only thing that tells it apart
 * from a mistake in the request — and unlike one, it is about the campaign,
 * not the input, so every further write fails the same way.
 */
export const ARCHIVED_CAMPAIGN_MESSAGE = "This campaign is archived.";

export function isArchivedCampaignMessage(message: string): boolean {
  return message.includes(ARCHIVED_CAMPAIGN_MESSAGE);
}
