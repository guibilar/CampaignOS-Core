import {
  SheetChangeRequest,
  SheetChangeRequestRepository,
  NotFoundError,
  SheetChangeRequestStatus,
  ValidationError,
} from "@campaignos/domain";
import { prisma, Prisma } from "@campaignos/database";
import { SheetChangeRequestMapper } from "./SheetChangeRequestMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";

export class PrismaSheetChangeRequestRepository implements SheetChangeRequestRepository {
  async findById(id: string): Promise<SheetChangeRequest | null> {
    const record = await prisma.sheetChangeRequest.findUnique({
      where: { id },
    });

    return record ? SheetChangeRequestMapper.toDomain(record) : null;
  }

  async findPendingByEntity(
    entityId: string,
  ): Promise<SheetChangeRequest | null> {
    // At most one row can match — the partial unique index on
    // (entityId) WHERE status = 'PENDING' guarantees it.
    const record = await prisma.sheetChangeRequest.findFirst({
      where: { entityId, status: "PENDING" },
    });

    return record ? SheetChangeRequestMapper.toDomain(record) : null;
  }

  async findByCampaign(
    campaignId: string,
    status?: SheetChangeRequestStatus,
  ): Promise<SheetChangeRequest[]> {
    const records = await prisma.sheetChangeRequest.findMany({
      where: { campaignId, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(SheetChangeRequestMapper.toDomain);
  }

  async create(request: SheetChangeRequest): Promise<void> {
    try {
      // Under the entity's row lock — the same one a writer's sheet save
      // takes (PrismaEntityRepository.update) — so a request can't appear
      // between that save's lock check and its write. The write either
      // commits first and the proposal is filed against it, or sees this
      // request and is refused.
      await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Entity"
          WHERE "id" = ${request.EntityId} AND "deletedAt" IS NULL
          FOR UPDATE
        `;
        if (locked.length === 0) {
          throw new NotFoundError("Entity not found.");
        }
        await tx.sheetChangeRequest.create({
          data: SheetChangeRequestMapper.toPersistence(request),
        });
      });
    } catch (error) {
      // The partial unique index on (entityId) WHERE status = 'PENDING': a
      // double-clicked Submit sends two requests that both miss the
      // service's findPendingByEntity, and the second insert lands here.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ValidationError(
          "A change request for this sheet is already pending. Reload to see it.",
        );
      }
      throw error;
    }
  }

  async updateIfUnchanged(
    request: SheetChangeRequest,
    expected: { status: SheetChangeRequestStatus; updatedAt: Date },
  ): Promise<boolean> {
    const { count } = await prisma.sheetChangeRequest.updateMany({
      where: {
        id: request.Id.toString(),
        status: expected.status,
        updatedAt: expected.updatedAt,
      },
      data: SheetChangeRequestMapper.toPersistence(request),
    });

    return count === 1;
  }

  async update(request: SheetChangeRequest): Promise<void> {
    await prisma.sheetChangeRequest.update({
      where: { id: request.Id.toString() },
      data: SheetChangeRequestMapper.toPersistence(request),
    });
  }
}
