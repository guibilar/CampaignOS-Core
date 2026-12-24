import {
  PasswordResetToken,
  PasswordResetTokenId,
  PasswordResetTokenRepository,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PasswordResetTokenMapper } from "./PasswordResetTokenMapper";

export class PrismaPasswordResetTokenRepository implements PasswordResetTokenRepository {
  async findById(id: PasswordResetTokenId): Promise<PasswordResetToken | null> {
    const record = await prisma.passwordResetToken.findUnique({
      where: { id: id.toString() },
    });

    return record ? PasswordResetTokenMapper.toDomain(record) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<PasswordResetToken | null> {
    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
    });

    return record ? PasswordResetTokenMapper.toDomain(record) : null;
  }

  async findActiveByUserId(userId: UserId): Promise<PasswordResetToken | null> {
    const record = await prisma.passwordResetToken.findFirst({
      where: { userId: userId.toString(), usedAt: null },
    });

    return record ? PasswordResetTokenMapper.toDomain(record) : null;
  }

  async create(token: PasswordResetToken): Promise<void> {
    await prisma.passwordResetToken.create({
      data: PasswordResetTokenMapper.toPersistence(token),
    });
  }

  async update(token: PasswordResetToken): Promise<void> {
    // Conditional on the row still being unused: the snapshot was read before
    // this write, and writing it back wholesale would reset `usedAt` to null
    // on a token consumed or retired in between.
    const { count } = await prisma.passwordResetToken.updateMany({
      where: { id: token.Id.toString(), usedAt: null },
      data: PasswordResetTokenMapper.toPersistence(token),
    });
    if (count === 0) {
      throw new ValidationError("This reset link is no longer valid.");
    }
  }

  async invalidateActiveForUser(userId: UserId): Promise<void> {
    await prisma.passwordResetToken.updateMany({
      where: { userId: userId.toString(), usedAt: null },
      data: { usedAt: new Date() },
    });
  }

  async useAndChangePassword(
    tokenId: PasswordResetTokenId,
    tokenHash: string,
    newHashedPassword: string,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      // Re-validates unused *inside* the transaction — closes the TOCTOU
      // race a plain read-then-write in the application layer couldn't:
      // only one of two concurrent uses can flip this row. The presented
      // token's hash and the expiry are re-checked too: a reissue rotates the
      // hash on this same row, and the superseded link must not still work.
      const { count } = await tx.passwordResetToken.updateMany({
        where: {
          id: tokenId.toString(),
          usedAt: null,
          tokenHash,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });

      if (count === 0) {
        throw new ValidationError("This reset link is no longer valid.");
      }

      const token = await tx.passwordResetToken.findUniqueOrThrow({
        where: { id: tokenId.toString() },
      });

      // A token issued before the account was deleted is still unused and
      // unexpired. Deletion anonymizes the row and gives it an unusable
      // password (User.markDeleted); redeeming such a token must not
      // overwrite that. Thrown inside the transaction, so the usedAt flip
      // above rolls back with it.
      const owner = await tx.user.findUnique({
        where: { id: token.userId },
        select: { deletedAt: true },
      });

      if (!owner || owner.deletedAt !== null) {
        throw new ValidationError("This reset link is no longer valid.");
      }

      await tx.user.update({
        where: { id: token.userId },
        data: {
          password: newHashedPassword,
          sessionsValidFrom: new Date(),
          // Completing a reset proves control of the mailbox, which is a
          // stronger claim on the account than any login attempt makes — so
          // it clears the lockout too. Otherwise the one escape route from a
          // lock is barred by it: only a successful login clears these
          // counters, a locked account can't produce one, and the owner who
          // has just proved ownership would still be turned away with
          // "Invalid email or password." until the window expired.
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });

      // A pending email change was requested by whoever held the account
      // before this reset — possibly the attacker the reset is locking out.
      // Its link needs no login, so it is retired with the old credential
      // (see EmailChangeRequestRepository.invalidateActiveForUser).
      await tx.emailChangeRequest.updateMany({
        where: { userId: token.userId, usedAt: null },
        data: { usedAt: new Date() },
      });
    });
  }
}
