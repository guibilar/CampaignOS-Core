import {
  AdminAuditEntry,
  CampaignMember,
  CampaignMemberRepository,
  CampaignRole,
  NotFoundError,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";

export interface UpdateCampaignMemberRoleDto {
  campaignId: string;
  userId: string;
  role: CampaignRole;
}

/** Role the outgoing OWNER is left with after a transfer. */
const DEMOTED_OWNER_ROLE: CampaignRole = "STORYTELLER";

export class CampaignMemberService {
  constructor(
    private readonly campaignMemberRepository: CampaignMemberRepository,
    private readonly userRepository: Pick<UserRepository, "findById">,
  ) {}

  async listMembers(campaignId: string): Promise<CampaignMember[]> {
    return this.campaignMemberRepository.listByCampaign(campaignId);
  }

  async getMembership(
    campaignId: string,
    userId: string,
  ): Promise<CampaignMember | null> {
    return this.campaignMemberRepository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(userId),
    );
  }

  /** `getMembership` for many users of one campaign in one read. */
  async getMemberships(
    campaignId: string,
    userIds: string[],
  ): Promise<CampaignMember[]> {
    return this.campaignMemberRepository.findByCampaignAndUsers(
      campaignId,
      userIds.map((id) => UserId.fromString(id)),
    );
  }

  async removeMember(campaignId: string, userId: string): Promise<void> {
    const target = UserId.fromString(userId);
    const existing = await this.campaignMemberRepository.findByCampaignAndUser(
      campaignId,
      target,
    );
    if (!existing) {
      throw new NotFoundError(
        `User with ID "${userId}" is not a member of this campaign.`,
      );
    }

    // Only one OWNER can exist per campaign (see assertNoOtherOwner), so
    // removing an OWNER always leaves the campaign with no one able to
    // manage members or settings, or to archive it.
    if (existing.Role === "OWNER") {
      throw new ValidationError(
        "The campaign owner cannot be removed. A campaign must always have an owner.",
      );
    }

    await this.campaignMemberRepository.delete(campaignId, target);
  }

  /**
   * A member removing themselves. Distinct from removeMember because the
   * authorization is different, not the effect: removeMember needs
   * MANAGE_MEMBERS (which only OWNER holds), so without this a player who
   * wanted out had to ask the owner — and was stuck for good if the owner
   * had gone quiet.
   *
   * The caller's id comes from the session, never from an argument, so this
   * can't be repurposed into an unguarded removeMember.
   */
  async leaveCampaign(campaignId: string, userId: string): Promise<void> {
    const target = UserId.fromString(userId);
    const existing = await this.campaignMemberRepository.findByCampaignAndUser(
      campaignId,
      target,
    );
    if (!existing) {
      throw new NotFoundError(
        `User with ID "${userId}" is not a member of this campaign.`,
      );
    }

    // Same invariant removeMember enforces: leaving must not become a back
    // door around "a campaign must always have an owner".
    if (existing.Role === "OWNER") {
      throw new ValidationError(
        "The campaign owner cannot leave. Transfer ownership to another member first.",
      );
    }

    await this.campaignMemberRepository.delete(campaignId, target);
  }

  async updateMemberRole(
    dto: UpdateCampaignMemberRoleDto,
  ): Promise<CampaignMember> {
    const member = await this.campaignMemberRepository.findByCampaignAndUser(
      dto.campaignId,
      UserId.fromString(dto.userId),
    );
    if (!member) {
      throw new NotFoundError(
        `User with ID "${dto.userId}" is not a member of this campaign.`,
      );
    }

    if (dto.role === "OWNER" && member.Role !== "OWNER") {
      await this.assertNoOtherOwner(dto.campaignId);
    }

    // Same invariant as removeMember: demoting the sole OWNER would orphan
    // the campaign (nobody left with MANAGE_MEMBERS/MANAGE_CAMPAIGN_SETTINGS).
    if (member.Role === "OWNER" && dto.role !== "OWNER") {
      throw new ValidationError(
        "The campaign owner cannot be demoted. A campaign must always have an owner.",
      );
    }

    // The role as read is the write's condition: an ownership transfer
    // landing in between (making this member the OWNER) must not be undone.
    const readRole = member.Role;
    member.changeRole(dto.role);
    await this.campaignMemberRepository.update(member, readRole);

    return member;
  }

  /**
   * Hands OWNER over to another existing member, atomically demoting the
   * current OWNER. Unlike updateMemberRole (which rejects a second OWNER
   * outright), this is the only sanctioned way to change who owns a
   * campaign — without it, an OWNER could never be replaced.
   */
  async transferOwnership(
    campaignId: string,
    newOwnerUserId: string,
    options: {
      onlyIfOwnerCannotSignIn?: boolean;
      // The owner-initiated path names the caller: the repository refuses the
      // transfer unless they still hold the campaign at write time.
      expectedOwnerUserId?: string;
      // Built from the outgoing owner as the transaction reads it, and
      // written in that transaction (the SysAdmin recovery path's record).
      audit?: (outgoingOwnerUserId: string | null) => AdminAuditEntry;
    } = {},
  ): Promise<CampaignMember> {
    const newOwner = await this.campaignMemberRepository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(newOwnerUserId),
    );
    if (!newOwner) {
      throw new NotFoundError(
        `User with ID "${newOwnerUserId}" is not a member of this campaign.`,
      );
    }

    if (newOwner.Role === "OWNER") {
      return newOwner;
    }

    // Deleting or banning an account leaves its membership rows behind, and
    // the members list still offers them ("Deleted user"). Handing the
    // campaign to one would leave an OWNER who can never sign in, and so a
    // campaign nobody can manage, invite into or transfer back out of.
    const account = await this.userRepository.findById(newOwner.UserId);
    if (!account || account.isDeleted() || account.isBanned()) {
      throw new ValidationError(
        "That member's account can't take ownership. Choose another member.",
      );
    }

    // The outgoing OWNER is deliberately NOT resolved here. Reading it outside
    // the demote/promote transaction is a TOCTOU race: two concurrent
    // transfers could both observe the same owner (or a stale one), demote it,
    // and each promote a different target, leaving two OWNERs. The repository
    // resolves and demotes the current owner inside the same transaction as
    // the promotion, so the campaign atomically moves from one owner to the
    // next. The expected owner is only checked against that row, never used
    // to pick it.
    await this.campaignMemberRepository.transferOwnership(
      campaignId,
      options.expectedOwnerUserId
        ? UserId.fromString(options.expectedOwnerUserId)
        : null,
      newOwner.UserId,
      DEMOTED_OWNER_ROLE,
      {
        onlyIfOwnerCannotSignIn: options.onlyIfOwnerCannotSignIn,
        audit: options.audit,
      },
    );

    newOwner.changeRole("OWNER");

    return newOwner;
  }

  private async assertNoOtherOwner(campaignId: string): Promise<void> {
    const members =
      await this.campaignMemberRepository.listByCampaign(campaignId);
    if (members.some((m) => m.Role === "OWNER")) {
      throw new ValidationError(
        "This campaign already has an owner. Only one owner is allowed per campaign.",
      );
    }
  }
}
