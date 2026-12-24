import type { AdminAuditEntry, User } from "@campaignos/domain";

/**
 * A stored file a deleted campaign left behind, with the record ids it may
 * legitimately live under. The service deletes it only when its path is pinned
 * to one of them, so a column that ever named another record's file can never
 * become a delete of that record's file.
 */
export interface OrphanedUpload {
  url: string;
  ownerIds: string[];
}

export interface AccountDeletionResult {
  /** False when the delete was refused because the target is the last SysAdmin. */
  deleted: boolean;
  /** Files the deleted campaigns owned, to remove best effort afterwards. */
  orphanedUploads: OrphanedUpload[];
}

/**
 * The account-deletion half of the user repository that this module needs
 * beyond the domain's UserRepository: deleting an account together with the
 * archived campaigns it alone was left in, in one transaction.
 *
 * An archived campaign is read-only, so nobody can be invited into one and its
 * ownership cannot be handed to anybody — an owner who is its only member
 * could never satisfy "transfer ownership first", and was locked out of
 * deleting their account for good. Such a campaign has no one else to lose it,
 * so it goes with the account. Every other owned campaign still blocks.
 */
export interface AccountDeletionRepository {
  /**
   * Ids of the archived campaigns `userId` owns and is the only member of.
   * Advisory: softDeleteAccount re-checks every id inside its transaction.
   */
  listAbandonedArchivedCampaignIds(userId: string): Promise<string[]>;

  /**
   * softDeleteIfNotLastSysAdmin, additionally hard-deleting `campaignIds` in
   * the same transaction. Throws a ValidationError, deleting nothing, when any
   * of them is no longer an archived campaign the user alone owns (someone
   * joined or it was restored meanwhile), or when the user still owns any
   * other campaign.
   */
  softDeleteAccount(
    entity: User,
    campaignIds: readonly string[],
    /**
     * Written inside the deletion's transaction, so the account is never
     * erased without its audit row (nor the row written for a refused one).
     */
    audit?: AdminAuditEntry,
  ): Promise<AccountDeletionResult>;
}
