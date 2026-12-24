import {
  AdminAuditAction,
  AdminAuditEntry,
  AdminAuditRepository,
  NotFoundError,
  User,
  UserId,
  UserPage,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";

export class AdminUserService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly auditRepository: AdminAuditRepository,
  ) {}

  async listUsers(
    before: Date | null,
    limit: number,
    beforeId: string | null = null,
  ): Promise<UserPage> {
    return this.userRepository.listPaginated(before, limit, beforeId);
  }

  async listAuditLog(
    before: Date | null,
    limit: number,
    beforeId: string | null = null,
  ) {
    return this.auditRepository.listPaginated(before, limit, beforeId);
  }

  async banUser(
    userId: string,
    actingUserId: string,
    ip: string | null = null,
  ): Promise<User> {
    if (userId === actingUserId) {
      throw new ValidationError("You cannot ban your own account.");
    }

    const user = await this.findUserOrThrow(userId);
    user.ban();
    // A banned admin cannot sign in, so banning the last active one locks
    // the platform out as surely as demoting them would.
    const banned = await this.recordAndUpdate(user, "BAN_USER", actingUserId, {
      guardLastActiveSysAdmin: true,
      ip,
    });
    if (!banned) {
      throw new ValidationError(
        "You cannot ban the last SysAdmin — promote another account first.",
      );
    }

    return user;
  }

  async unbanUser(
    userId: string,
    actingUserId: string,
    ip: string | null = null,
  ): Promise<User> {
    const user = await this.findUserOrThrow(userId);
    user.unban();
    await this.recordAndUpdate(user, "UNBAN_USER", actingUserId, { ip });

    return user;
  }

  async promoteToSysAdmin(
    userId: string,
    actingUserId: string,
    ip: string | null = null,
  ): Promise<User> {
    const user = await this.findUserOrThrow(userId);
    user.promoteToSysAdmin();
    await this.recordAndUpdate(user, "PROMOTE_TO_SYSADMIN", actingUserId, {
      ip,
    });

    return user;
  }

  /** The user write and its audit row commit or roll back together. */
  private async recordAndUpdate(
    user: User,
    action: AdminAuditAction,
    actingUserId: string,
    options: { guardLastActiveSysAdmin?: boolean; ip?: string | null } = {},
  ): Promise<boolean> {
    return this.auditRepository.recordWithUserUpdate(
      user,
      AdminAuditEntry.create({
        actorUserId: UserId.fromString(actingUserId),
        action,
        targetUserId: user.Id,
        ip: options.ip ?? null,
      }),
      { guardLastActiveSysAdmin: options.guardLastActiveSysAdmin },
    );
  }

  /**
   * Self-demotion is allowed, unlike self-ban (blocked above) — stepping
   * down is how an admin handoff ends. The lockout that the self-ban guard
   * exists to prevent is already prevented here by the last-SysAdmin check,
   * which the repository performs in the same transaction as the write.
   */
  async demoteFromSysAdmin(
    userId: string,
    actingUserId: string,
    ip: string | null = null,
  ): Promise<User> {
    const user = await this.findUserOrThrow(userId);

    if (!user.isSysAdmin()) {
      throw new ValidationError("This user is not a SysAdmin.");
    }

    user.demoteToUser();

    // Through recordAndUpdate like ban/unban/promote: the role write, the
    // last-active-admin check and the audit row share one serializable
    // transaction. Recording the audit row after a separate demote left the
    // demotion standing unaudited whenever that second write failed.
    const demoted = await this.recordAndUpdate(
      user,
      "DEMOTE_FROM_SYSADMIN",
      actingUserId,
      { guardLastActiveSysAdmin: true, ip },
    );
    if (!demoted) {
      throw new ValidationError(
        "You cannot demote the last SysAdmin — promote another account first.",
      );
    }

    return user;
  }

  private async findUserOrThrow(userId: string): Promise<User> {
    const user = await this.userRepository.findById(UserId.fromString(userId));
    if (!user) {
      throw new NotFoundError(`No user found with ID "${userId}".`);
    }

    return user;
  }
}
