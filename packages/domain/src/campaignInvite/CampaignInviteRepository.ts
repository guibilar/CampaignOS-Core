import { CampaignInvite } from "./CampaignInvite";
import { CampaignInviteId } from "./CampaignInviteId";
import { CampaignMember } from "../campaignMember";
import { UserId } from "../user";

export interface CampaignInviteRepository {
  findById(id: CampaignInviteId): Promise<CampaignInvite | null>;

  findByTokenHash(tokenHash: string): Promise<CampaignInvite | null>;

  findPendingByCampaignAndUser(
    campaignId: string,
    userId: UserId,
  ): Promise<CampaignInvite | null>;

  listByCampaign(campaignId: string): Promise<CampaignInvite[]>;

  create(invite: CampaignInvite): Promise<void>;

  /**
   * Writes a revoke or reissue, but only over a row that is still PENDING —
   * a ValidationError otherwise. The invite was read before this write, and
   * an accept landing in between must not be overwritten back to
   * REVOKED/PENDING while the membership it created stays.
   */
  update(invite: CampaignInvite): Promise<void>;

  /**
   * Transactionally re-validates the invite is still PENDING, marks it
   * ACCEPTED, and creates the CampaignMember row — kept on the interface
   * (rather than composed from update() + a separate member-create call in
   * the application layer) so the application layer stays infra-agnostic
   * while the concurrency guard (re-check PENDING inside the transaction)
   * lives at the persistence boundary where it belongs.
   *
   * The re-check also covers the presented token (`tokenHash`) and expiry,
   * and the member's role is the row's as of that check — not a value read
   * earlier — so a manager reissuing the invite (new token, maybe a new
   * role) while the old link is being accepted cannot be raced past.
   */
  acceptAndCreateMember(
    inviteId: CampaignInviteId,
    tokenHash: string,
    userId: UserId,
  ): Promise<CampaignMember>;
}
