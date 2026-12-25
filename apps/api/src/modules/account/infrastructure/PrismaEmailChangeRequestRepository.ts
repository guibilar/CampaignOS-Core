import {
  EmailChangeRequest,
  EmailChangeRequestId,
  EmailChangeRequestRepository,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import {
  decryptEmail,
  encryptEmail,
  hashEmailForLookup,
  prisma,
  Prisma,
} from "@campaignos/database";

import { EmailChangeRequestMapper } from "./EmailChangeRequestMapper";

const NO_LONGER_VALID = "This confirmation link is no longer valid.";

export class PrismaEmailChangeRequestRepository implements EmailChangeRequestRepository {
  async findByTokenHash(tokenHash: string): Promise<EmailChangeRequest | null> {
    const record = await prisma.emailChangeRequest.findUnique({
      where: { tokenHash },
    });

    return record ? EmailChangeRequestMapper.toDomain(record) : null;
  }

  async findActiveByUserId(userId: UserId): Promise<EmailChangeRequest | null> {
    const record = await prisma.emailChangeRequest.findFirst({
      where: { userId: userId.toString(), usedAt: null },
    });

    return record ? EmailChangeRequestMapper.toDomain(record) : null;
  }

  async create(request: EmailChangeRequest): Promise<void> {
    await prisma.emailChangeRequest.create({
      data: EmailChangeRequestMapper.toPersistence(request),
    });
  }

  async update(request: EmailChangeRequest): Promise<void> {
    // Conditional on the row still being unused: a password reset or change
    // retires pending requests, and writing back the stale snapshot (with its
    // `usedAt: null`) would revive a link the owner's recovery just killed.
    const { count } = await prisma.emailChangeRequest.updateMany({
      where: { id: request.Id.toString(), usedAt: null },
      data: EmailChangeRequestMapper.toPersistence(request),
    });
    if (count === 0) {
      throw new ValidationError(NO_LONGER_VALID);
    }
  }

  async invalidateActiveForUser(userId: UserId): Promise<void> {
    await prisma.emailChangeRequest.updateMany({
      where: { userId: userId.toString(), usedAt: null },
      data: { usedAt: new Date() },
    });
  }

  async useAndChangeEmail(
    requestId: EmailChangeRequestId,
    tokenHash: string,
  ): Promise<void> {
    try {
      await prisma.$transaction(async (tx) => {
        // Re-validates unused *inside* the transaction, so only one of two
        // concurrent confirmations of the same link can flip this row —
        // the TOCTOU race a read-then-write in the service couldn't close.
        // The presented link's hash is re-checked with it: a reissue rotates
        // the hash on this row, and a superseded link must not still confirm.
        const { count } = await tx.emailChangeRequest.updateMany({
          where: { id: requestId.toString(), usedAt: null, tokenHash },
          data: { usedAt: new Date() },
        });

        if (count === 0) {
          throw new ValidationError(NO_LONGER_VALID);
        }

        const request = await tx.emailChangeRequest.findUniqueOrThrow({
          where: { id: requestId.toString() },
        });

        if (request.expiresAt.getTime() < Date.now()) {
          throw new ValidationError(NO_LONGER_VALID);
        }

        // request.newEmail is AES-256-GCM ciphertext (see
        // EmailChangeRequestMapper), encrypted under the same key as
        // User.email but not usable as-is: it has to be decrypted and
        // re-encrypted into User.email's own ciphertext, with emailHash
        // recomputed alongside it — writing it through unchanged would
        // store EmailChangeRequest's ciphertext as if it were User's,
        // which decryptEmail can still technically parse (same algorithm,
        // same key) but which would desync `emailHash` from `email`,
        // breaking every future login lookup for this account.
        const newEmail = decryptEmail(request.newEmail);

        // updateMany so a deleted account can be filtered out: the link
        // needs no login, and moving an address onto a deleted row would
        // park it behind the unique emailHash forever — no one could
        // register with it again. A banned one as well: moving its address
        // would free the banned one to register a second time.
        const { count: changed } = await tx.user.updateMany({
          where: { id: request.userId, deletedAt: null, bannedAt: null },
          data: {
            email: encryptEmail(newEmail),
            emailHash: hashEmailForLookup(newEmail),
            // An email change is a credential change: the address is both
            // the login identifier and the password-reset destination, so
            // every session issued before it has to stop being honoured.
            sessionsValidFrom: new Date(),
          },
        });

        if (changed === 0) {
          throw new ValidationError(NO_LONGER_VALID);
        }

        // The reverse of invalidateActiveForUser: reset links already mailed
        // to the OLD address must not stay usable once it stops being the
        // account's address.
        await tx.passwordResetToken.updateMany({
          where: { userId: request.userId, usedAt: null },
          data: { usedAt: new Date() },
        });
      });
    } catch (error) {
      // The unique constraint is only met here, so a collision means the
      // address was claimed between requesting and confirming.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ValidationError("That email is already in use.");
      }

      throw error;
    }
  }
}
