import { NotFoundError } from "@campaignos/domain";
import { Prisma } from "@campaignos/database";

/**
 * Runs a write whose parent row the service checked beforehand. A parent
 * deleted between that check and the write fails the foreign key (P2003),
 * which reached the client as an opaque 500. The parent being gone is a
 * not-found like any other.
 */
export async function withMissingParentMapped<T>(
  write: () => Promise<T>,
  message: string,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    ) {
      throw new NotFoundError(message);
    }
    throw error;
  }
}
