/**
 * The stored states of an invite. EXPIRED is deliberately absent: it is
 * derived from `expiresAt` at read time, never written.
 *
 * `AdminInviteStatus` and `CampaignInviteStatus` are both this enum.
 */
export enum InviteStatus {
  PENDING = "PENDING",
  ACCEPTED = "ACCEPTED",
  REVOKED = "REVOKED",
}
