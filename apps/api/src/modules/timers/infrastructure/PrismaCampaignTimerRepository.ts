import {
  CampaignTimer,
  CampaignTimerId,
  CampaignTimerRepository,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { CampaignTimerMapper } from "./CampaignTimerMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";

/**
 * Turns the one database constraint this table carries that the domain can't
 * enforce — at most one ROUND timer per campaign, a partial unique index (see
 * the add_campaign_timers migration) — into a domain error.
 *
 * Without this the violation escapes as a raw PrismaClientKnownRequestError,
 * which `toGraphQLError` doesn't recognise and masks as "Unexpected error." —
 * telling an owner nothing about what they did wrong. The UI already disables
 * the option once a round clock exists, so reaching here means either a race
 * between two Storytellers or a direct API call; both deserve the real reason.
 */
function translateWriteError(error: unknown): never {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  ) {
    throw new ValidationError(
      "This campaign already has a round clock. Edit that one instead.",
    );
  }

  throw error;
}

export class PrismaCampaignTimerRepository implements CampaignTimerRepository {
  async findById(id: CampaignTimerId): Promise<CampaignTimer | null> {
    const record = await prisma.campaignTimer.findUnique({
      where: { id: id.toString() },
    });

    if (!record) {
      return null;
    }

    return CampaignTimerMapper.toDomain(record);
  }

  async findByCampaign(campaignId: string): Promise<CampaignTimer[]> {
    const records = await prisma.campaignTimer.findMany({
      where: { campaignId },
      orderBy: { createdAt: "asc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(CampaignTimerMapper.toDomain);
  }

  async findRoundTimerByCampaign(
    campaignId: string,
  ): Promise<CampaignTimer | null> {
    // findFirst, not findUnique, even though a partial unique index guarantees
    // at most one: the index has a WHERE clause, so Prisma doesn't model it as
    // a unique constraint and there is no generated `where` input for it.
    const record = await prisma.campaignTimer.findFirst({
      where: { campaignId, mode: "ROUND" },
    });

    if (!record) {
      return null;
    }

    return CampaignTimerMapper.toDomain(record);
  }

  async create(timer: CampaignTimer): Promise<void> {
    try {
      await prisma.campaignTimer.create({
        data: CampaignTimerMapper.toPersistence(timer),
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  async update(timer: CampaignTimer): Promise<void> {
    try {
      // Same constraint applies here — switching an existing timer INTO round
      // mode can collide just as a create can.
      await prisma.campaignTimer.update({
        where: { id: timer.Id.toString() },
        data: CampaignTimerMapper.toPersistence(timer),
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  async modify(
    id: CampaignTimerId,
    mutate: (timer: CampaignTimer) => void,
  ): Promise<CampaignTimer | null> {
    try {
      return await prisma.$transaction(async (tx) => {
        // Row lock: a second modify on the same timer blocks here until the
        // first commits, then reads the committed state.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "CampaignTimer" WHERE "id" = ${id.toString()} FOR UPDATE
        `;

        if (locked.length === 0) {
          return null;
        }

        const record = await tx.campaignTimer.findUnique({
          where: { id: id.toString() },
        });

        if (!record) {
          return null;
        }

        const timer = CampaignTimerMapper.toDomain(record);
        mutate(timer);

        await tx.campaignTimer.update({
          where: { id: timer.Id.toString() },
          data: CampaignTimerMapper.toPersistence(timer),
        });

        return timer;
      });
    } catch (error) {
      translateWriteError(error);
    }
  }

  async delete(id: CampaignTimerId): Promise<CampaignTimer> {
    return prisma.$transaction(async (tx) => {
      // Locked, so the row read here is the row deleted. A second delete of
      // the same timer (two Storytellers, or a double click) finds nothing
      // rather than raising Prisma's P2025, which the client saw as a masked
      // 500.
      await tx.$queryRaw`
        SELECT "id" FROM "CampaignTimer" WHERE "id" = ${id.toString()} FOR UPDATE
      `;
      const record = await tx.campaignTimer.findUnique({
        where: { id: id.toString() },
      });
      if (!record) {
        throw new NotFoundError("Timer not found.");
      }
      await tx.campaignTimer.delete({ where: { id: record.id } });
      return CampaignTimerMapper.toDomain(record);
    });
  }
}
