import {
  AdminAuditEntry,
  AdminAuditRepository,
  CampaignId,
  CampaignMemberRepository,
  CampaignRepository,
  CampaignRole,
  NotFoundError,
  User,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";

import type { CampaignMemberService } from "../../campaignMembers/application/CampaignMemberService";

export interface AdminOwnershipCandidate {
  userId: string;
  displayName: string;
  role: CampaignRole;
}

export interface AdminOwnedCampaign {
  id: string;
  name: string;
  candidates: AdminOwnershipCandidate[];
}

function canSignIn(user: User | null | undefined): user is User {
  return !!user && !user.isDeleted() && !user.isBanned();
}

/**
 * Recovery for campaigns whose OWNER can no longer sign in. Only the owner
 * holds MANAGE_MEMBERS, so a banned or deleted owner leaves a campaign
 * nobody can manage, invite into or hand on. A SysAdmin can reassign it —
 * but only then: while the owner can still sign in, ownership is theirs to
 * give away, and this refuses.
 */
export class AdminCampaignOwnershipService {
  constructor(
    private readonly campaignMemberRepository: Pick<
      CampaignMemberRepository,
      "listByUser" | "listByCampaign"
    >,
    private readonly campaignRepository: Pick<CampaignRepository, "findById">,
    private readonly userRepository: Pick<
      UserRepository,
      "findById" | "findByIds"
    >,
    private readonly campaignMemberService: Pick<
      CampaignMemberService,
      "transferOwnership"
    >,
    private readonly auditRepository: Pick<AdminAuditRepository, "record">,
  ) {}

  async listOwnedCampaigns(userId: string): Promise<AdminOwnedCampaign[]> {
    const owned = (
      await this.campaignMemberRepository.listByUser(UserId.fromString(userId))
    ).filter((membership) => membership.Role === "OWNER");

    const result: AdminOwnedCampaign[] = [];
    for (const membership of owned) {
      const campaign = await this.campaignRepository.findById(
        CampaignId.fromString(membership.CampaignId),
      );
      if (!campaign) {
        continue;
      }
      const others = (
        await this.campaignMemberRepository.listByCampaign(
          membership.CampaignId,
        )
      ).filter((member) => member.Role !== "OWNER");
      const accounts = new Map(
        (await this.userRepository.findByIds(others.map((m) => m.UserId))).map(
          (user) => [user.Id.toString(), user],
        ),
      );
      result.push({
        id: membership.CampaignId,
        name: campaign.Name,
        candidates: others.flatMap((member) => {
          const account = accounts.get(member.UserId.toString());
          return canSignIn(account)
            ? [
                {
                  userId: member.UserId.toString(),
                  displayName: account.DisplayName,
                  role: member.Role,
                },
              ]
            : [];
        }),
      });
    }
    return result;
  }

  async transferOwnership(
    campaignId: string,
    newOwnerUserId: string,
    actingUserId: string,
    ip: string | null = null,
  ): Promise<void> {
    const owner = (
      await this.campaignMemberRepository.listByCampaign(campaignId)
    ).find((member) => member.Role === "OWNER");
    if (!owner) {
      throw new NotFoundError("That campaign has no owner to replace.");
    }

    const ownerAccount = await this.userRepository.findById(owner.UserId);
    if (canSignIn(ownerAccount)) {
      throw new ValidationError(
        "This campaign's owner can still sign in. Only they can hand it on.",
      );
    }

    // The member checks (target is a member with a live account) and the
    // atomic demote/promote are the ordinary transfer's. The check above is
    // a fast refusal only: the repository re-checks the outgoing owner under
    // a row lock in the same transaction, so an unban landing in between
    // stops the transfer instead of losing the race.
    //
    // The audit row is written inside that same transaction, from the owner
    // the transaction actually demoted: recorded afterwards, a failed write
    // left a campaign handed to someone else with no trace of who did it.
    await this.campaignMemberService.transferOwnership(
      campaignId,
      newOwnerUserId,
      {
        onlyIfOwnerCannotSignIn: true,
        audit: (outgoingOwnerUserId) =>
          AdminAuditEntry.create({
            actorUserId: UserId.fromString(actingUserId),
            action: "TRANSFER_CAMPAIGN_OWNERSHIP",
            targetUserId: UserId.fromString(newOwnerUserId),
            targetType: "Campaign",
            targetId: campaignId,
            metadata: {
              fromUserId: outgoingOwnerUserId ?? owner.UserId.toString(),
            },
            ip,
          }),
      },
    );
  }
}
