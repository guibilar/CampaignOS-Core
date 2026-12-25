import {
  CampaignId,
  CampaignInvite,
  CampaignInviteId,
  CampaignInviteRepository,
  CampaignMember,
  CampaignMemberRepository,
  CampaignRepository,
  CampaignRole,
  ForbiddenError,
  hasPermission,
  NotFoundError,
  User,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";
import { WEB_ORIGIN } from "../../../config/env";
import { EmailService } from "./EmailService";
import {
  hashCredentialToken,
  issueCredentialToken,
} from "../../../shared/credentialToken";

export interface CreateCampaignInviteDto {
  campaignId: string;
  campaignOsNumber: string;
  role: CampaignRole;
}

/** Time an invite stays acceptable after being sent or resent. */
const INVITE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

export class CampaignInviteService {
  constructor(
    private readonly campaignInviteRepository: CampaignInviteRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
    private readonly campaignRepository: CampaignRepository,
    private readonly userRepository: UserRepository,
    private readonly emailService: EmailService,
  ) {}

  async createInvite(
    dto: CreateCampaignInviteDto,
    invitedByUserId: string,
  ): Promise<CampaignInvite> {
    // Ownership transfer has its own mutation (transferOwnership) — a
    // campaign can only ever have one OWNER, so inviting someone directly
    // into that role would either collide with the existing owner or leave
    // two once accepted.
    if (dto.role === "OWNER") {
      throw new ValidationError(
        "Cannot invite someone directly as OWNER. Transfer ownership instead.",
      );
    }

    const campaignOsNumber = User.normalizeCampaignOsNumber(
      dto.campaignOsNumber,
    );

    const campaign = await this.campaignRepository.findById(
      CampaignId.fromString(dto.campaignId),
    );
    if (!campaign) {
      throw new NotFoundError(`No campaign found with ID "${dto.campaignId}".`);
    }
    if (campaign.ArchivedAt) {
      throw new ValidationError(
        "This campaign is archived and can't take new members.",
      );
    }

    // No account exists at all with this number — a narrower disclosure
    // than the old email-based flow (a CampaignOS number isn't
    // dictionary-guessable the way an email is), but still worth keeping
    // behind MANAGE_MEMBERS and the caller's rate limit.
    const invitedUser =
      await this.userRepository.findByCampaignOsNumber(campaignOsNumber);
    if (!invitedUser || invitedUser.isDeleted()) {
      throw new NotFoundError(
        `No account found with CampaignOS number "${campaignOsNumber}".`,
      );
    }

    const existingMember =
      await this.campaignMemberRepository.findByCampaignAndUser(
        dto.campaignId,
        invitedUser.Id,
      );
    if (existingMember) {
      throw new ValidationError(
        `${invitedUser.DisplayName} is already a member of this campaign.`,
      );
    }

    const { token, tokenHash } = issueCredentialToken();
    const expiresAt = new Date(Date.now() + INVITE_EXPIRY_MS);

    // Resend semantics: reissue the existing PENDING row instead of creating
    // a duplicate. The partial unique index on (campaignId, invitedUserId)
    // WHERE status = 'PENDING' backs this up against concurrent
    // double-creates.
    const existingInvite =
      await this.campaignInviteRepository.findPendingByCampaignAndUser(
        dto.campaignId,
        invitedUser.Id,
      );

    let invite: CampaignInvite;
    if (existingInvite) {
      existingInvite.reissue(
        tokenHash,
        expiresAt,
        dto.role,
        UserId.fromString(invitedByUserId),
      );
      await this.campaignInviteRepository.update(existingInvite);
      invite = existingInvite;
    } else {
      invite = CampaignInvite.create({
        campaignId: dto.campaignId,
        invitedUserId: invitedUser.Id,
        role: dto.role,
        tokenHash,
        invitedByUserId: UserId.fromString(invitedByUserId),
        expiresAt,
      });
      await this.campaignInviteRepository.create(invite);
    }

    // Awaited, not queued — a send failure fails the mutation rather than
    // leaving a PENDING invite the invitee never hears about. Sent to the
    // invitee's own registered address, which the campaign manager never
    // has to know or type — only their CampaignOS number.
    await this.emailService.sendCampaignInvite({
      to: invitedUser.Email,
      campaignName: campaign.Name,
      role: dto.role,
      acceptUrl: `${WEB_ORIGIN}/invites#${token}`,
    });

    return invite;
  }

  async listInvites(campaignId: string): Promise<CampaignInvite[]> {
    return this.campaignInviteRepository.listByCampaign(campaignId);
  }

  async revokeInvite(campaignId: string, inviteId: string): Promise<void> {
    const invite = await this.campaignInviteRepository.findById(
      CampaignInviteId.fromString(inviteId),
    );
    if (!invite || invite.CampaignId !== campaignId) {
      throw new NotFoundError(`No invite found with ID "${inviteId}".`);
    }

    invite.revoke();
    await this.campaignInviteRepository.update(invite);
  }

  /**
   * Returns null uniformly for not-found/expired/revoked/accepted — the
   * frontend renders one "invalid or expired" state regardless of cause.
   */
  async getInviteByToken(token: string): Promise<CampaignInvite | null> {
    const invite = await this.campaignInviteRepository.findByTokenHash(
      hashCredentialToken(token),
    );
    if (!invite || !invite.isPending()) {
      return null;
    }

    // Mirrors acceptAndCreateMember's inviter check, so AcceptInvitePage
    // doesn't offer an Accept button that can only fail.
    if (!(await this.inviterCanStillInvite(invite))) {
      return null;
    }

    // Accepting refuses an archived campaign too.
    const campaign = await this.campaignRepository.findById(
      CampaignId.fromString(invite.CampaignId),
    );
    if (!campaign || campaign.ArchivedAt) {
      return null;
    }

    return invite;
  }

  /**
   * Whether the invite's issuer is still an active account holding
   * MANAGE_MEMBERS in the invite's campaign. The authoritative check runs
   * inside the accept transaction; this is the preview's read-only copy.
   */
  private async inviterCanStillInvite(
    invite: CampaignInvite,
  ): Promise<boolean> {
    const membership =
      await this.campaignMemberRepository.findByCampaignAndUser(
        invite.CampaignId,
        invite.InvitedByUserId,
      );
    if (!membership || !hasPermission(membership.Role, "MANAGE_MEMBERS")) {
      return false;
    }

    const inviter = await this.userRepository.findById(invite.InvitedByUserId);
    return !!inviter && !inviter.isBanned() && !inviter.isDeleted();
  }

  async acceptInvite(
    token: string,
    currentUser: User,
    // The calling API token's campaign restriction, when it has one. Joining
    // a campaign is acting on it, and this mutation names no campaign for
    // requireCampaignMember to scope-check — the campaign is the invite's.
    allowedCampaignIds?: readonly string[],
  ): Promise<CampaignMember> {
    const tokenHash = hashCredentialToken(token);
    const invite =
      await this.campaignInviteRepository.findByTokenHash(tokenHash);
    if (!invite || !invite.isPending()) {
      throw new NotFoundError("This invite is no longer valid.");
    }

    if (
      allowedCampaignIds &&
      allowedCampaignIds.length > 0 &&
      !allowedCampaignIds.includes(invite.CampaignId)
    ) {
      throw new ForbiddenError(
        "This API token is restricted to other campaigns.",
      );
    }

    // Prevents accepting an invite addressed to a different account.
    if (!invite.InvitedUserId.equals(currentUser.Id)) {
      throw new ForbiddenError("This invite was sent to a different account.");
    }

    const existingMember =
      await this.campaignMemberRepository.findByCampaignAndUser(
        invite.CampaignId,
        currentUser.Id,
      );
    if (existingMember) {
      throw new ValidationError("You are already a member of this campaign.");
    }

    // Delegated to the repository so the PENDING re-check and the
    // CampaignMember insert happen in one transaction — closes the TOCTOU
    // race a plain read-then-write here couldn't.
    return this.campaignInviteRepository.acceptAndCreateMember(
      invite.Id,
      tokenHash,
      currentUser.Id,
    );
  }
}
