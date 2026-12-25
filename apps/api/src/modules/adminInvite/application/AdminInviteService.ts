import {
  AdminAuditEntry,
  AdminAuditRepository,
  AdminInvite,
  AdminInviteId,
  AdminInviteRepository,
  NotFoundError,
  User,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";
import { WEB_ORIGIN } from "../../../config/env";
import { EmailService } from "../../campaignInvite/application/EmailService";
import {
  hashCredentialToken,
  issueCredentialToken,
} from "../../../shared/credentialToken";

export interface CreateAdminInviteDto {
  email: string;
}

/** Time an invite stays acceptable after being sent or resent. */
const INVITE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

export class AdminInviteService {
  constructor(
    private readonly adminInviteRepository: AdminInviteRepository,
    private readonly userRepository: UserRepository,
    private readonly emailService: EmailService,
    private readonly auditRepository: AdminAuditRepository,
  ) {}

  async createInvite(
    dto: CreateAdminInviteDto,
    invitedByUserId: string,
    ip: string | null = null,
  ): Promise<AdminInvite> {
    const email = User.normalizeEmail(dto.email);

    const existingUser = await this.userRepository.existsByEmail(email);
    if (existingUser) {
      throw new ValidationError(`An account with "${email}" already exists.`);
    }

    const { token, tokenHash } = issueCredentialToken();
    const expiresAt = new Date(Date.now() + INVITE_EXPIRY_MS);

    // Resend semantics: reissue the existing PENDING row instead of creating
    // a duplicate. The partial unique index on (emailHash) WHERE status =
    // 'PENDING' backs this up against concurrent double-creates.
    const existingInvite =
      await this.adminInviteRepository.findPendingByEmail(email);

    // Minting a registration invite is a privileged act on an invite-only
    // platform — it decides who can have an account at all. The entry is
    // written in the same transaction as the invite (see the repository),
    // so the invite can never exist without its record. It names the invite and
    // not the address: emails are encrypted at rest everywhere else, and the
    // audit log's metadata is plain JSON.
    const auditFor = (target: AdminInvite) =>
      AdminAuditEntry.create({
        actorUserId: UserId.fromString(invitedByUserId),
        action: "CREATE_ADMIN_INVITE",
        targetType: "AdminInvite",
        targetId: target.Id.toString(),
        ip,
      });

    let invite: AdminInvite;
    if (existingInvite) {
      // The resender becomes the inviter of record: acceptance requires the
      // inviter to still be an active SysAdmin, so a resend by a current
      // admin must not inherit a demoted/banned/deleted original inviter.
      existingInvite.reissue(
        tokenHash,
        expiresAt,
        UserId.fromString(invitedByUserId),
      );
      await this.adminInviteRepository.update(
        existingInvite,
        auditFor(existingInvite),
      );
      invite = existingInvite;
    } else {
      invite = AdminInvite.create({
        email,
        tokenHash,
        invitedByUserId: UserId.fromString(invitedByUserId),
        expiresAt,
      });
      await this.adminInviteRepository.create(invite, auditFor(invite));
    }

    // Awaited, not queued — a send failure fails the mutation rather than
    // leaving a PENDING invite the invitee never hears about.
    await this.emailService.sendAdminInvite({
      to: email,
      acceptUrl: `${WEB_ORIGIN}/register#${token}`,
    });

    return invite;
  }

  async listInvites(): Promise<AdminInvite[]> {
    return this.adminInviteRepository.listAll();
  }

  async revokeInvite(
    inviteId: string,
    actingUserId: string,
    ip: string | null = null,
  ): Promise<void> {
    const invite = await this.adminInviteRepository.findById(
      AdminInviteId.fromString(inviteId),
    );
    if (!invite) {
      throw new NotFoundError(`No invite found with ID "${inviteId}".`);
    }

    invite.revoke();
    // The revoke and its audit row commit together.
    await this.adminInviteRepository.update(
      invite,
      AdminAuditEntry.create({
        actorUserId: UserId.fromString(actingUserId),
        action: "REVOKE_ADMIN_INVITE",
        targetType: "AdminInvite",
        targetId: invite.Id.toString(),
        ip,
      }),
    );
  }

  /**
   * Returns null uniformly for not-found/expired/revoked/accepted — the
   * frontend renders one "invalid or expired" state regardless of cause.
   */
  async getInviteByToken(token: string): Promise<AdminInvite | null> {
    const invite = await this.adminInviteRepository.findByTokenHash(
      hashCredentialToken(token),
    );
    if (!invite || !invite.isPending()) {
      return null;
    }

    // Mirrors acceptAndCreateUser's inviter check, so RegisterPage doesn't
    // render a form whose submit can only fail.
    const inviter = await this.userRepository.findById(invite.InvitedByUserId);
    if (
      !inviter ||
      !inviter.isSysAdmin() ||
      inviter.isBanned() ||
      inviter.isDeleted()
    ) {
      return null;
    }

    return invite;
  }
}
