import { CampaignMember, CampaignRole } from "./CampaignMember";
import { UserId } from "../user";
import type { AdminAuditEntry } from "../adminAudit/AdminAuditEntry";

export interface CampaignMemberRepository {
  listByCampaign(campaignId: string): Promise<CampaignMember[]>;

  /**
   * Every membership a user holds, across all campaigns. Needed to refuse
   * account deletion for anyone who is the sole OWNER of a campaign —
   * CampaignRepository.listCampaigns returns campaigns, not the caller's
   * role in them.
   */
  listByUser(userId: UserId): Promise<CampaignMember[]>;

  findByCampaignAndUser(
    campaignId: string,
    userId: UserId,
  ): Promise<CampaignMember | null>;

  /** `findByCampaignAndUser` for many users of one campaign in one read. */
  findByCampaignAndUsers(
    campaignId: string,
    userIds: UserId[],
  ): Promise<CampaignMember[]>;

  create(member: CampaignMember): Promise<void>;

  /**
   * Writes the member's new role, but only while the stored role is still
   * `expectedRole` (the role the caller read). A transfer of ownership that
   * commits between the read and this write would otherwise be overwritten —
   * demoting the new OWNER and leaving the campaign with none. A changed role
   * is a ValidationError asking the caller to retry; a vanished member is a
   * NotFoundError.
   */
  update(member: CampaignMember, expectedRole: CampaignRole): Promise<void>;

  /**
   * Removes a non-OWNER membership. The OWNER row is never deleted here, even
   * if the member was promoted after the caller read them — a ValidationError
   * says so. Deleting a member who is already gone is a no-op.
   */
  delete(campaignId: string, userId: UserId): Promise<void>;

  /**
   * Atomically demotes the current OWNER (if any) to demotedRole and
   * promotes newOwnerUserId to OWNER, so the campaign never has zero or two
   * owners even under concurrent calls.
   *
   * With `onlyIfOwnerCannotSignIn`, the outgoing OWNER's account is re-read
   * inside the same transaction and the transfer refused (ValidationError)
   * unless it is banned, deleted or gone — the SysAdmin recovery path's
   * precondition, which a check made before the transaction could see go
   * stale (an unban landing mid-transfer).
   *
   * With `audit`, the entry it builds — handed the outgoing owner as read
   * inside the transaction — is written in that same transaction.
   */
  transferOwnership(
    campaignId: string,
    currentOwnerUserId: UserId | null,
    newOwnerUserId: UserId,
    demotedRole: CampaignRole,
    options?: {
      onlyIfOwnerCannotSignIn?: boolean;
      audit?: (outgoingOwnerUserId: string | null) => AdminAuditEntry;
    },
  ): Promise<void>;
}
