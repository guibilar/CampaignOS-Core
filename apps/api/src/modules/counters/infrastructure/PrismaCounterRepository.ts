import {
  Counter,
  CounterId,
  CounterRepository,
  NotFoundError,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import { CounterMapper } from "./CounterMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";

// Steps are always loaded with their counter, in index order.
const withSteps = { steps: { orderBy: { index: "asc" } } } as const;

export class PrismaCounterRepository implements CounterRepository {
  async findById(id: CounterId): Promise<Counter | null> {
    const record = await prisma.counter.findUnique({
      where: { id: id.toString() },
      include: withSteps,
    });

    if (!record) {
      return null;
    }

    return CounterMapper.toDomain(record);
  }

  async findByCampaign(
    campaignId: string,
    options: { visibleToPlayersOnly?: boolean } = {},
  ): Promise<Counter[]> {
    const records = await prisma.counter.findMany({
      // Filtered before `take`, so the cap counts only what the viewer reads.
      where: {
        campaignId,
        ...(options.visibleToPlayersOnly ? { visibleToPlayers: true } : {}),
      },
      include: withSteps,
      orderBy: { createdAt: "asc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(CounterMapper.toDomain);
  }

  async create(counter: Counter): Promise<void> {
    await prisma.counter.create({
      data: {
        ...CounterMapper.toPersistence(counter),
        steps: {
          create: counter.Steps.map((step) => ({
            index: step.Index,
            description: step.Description,
          })),
        },
      },
    });
  }

  async update(counter: Counter): Promise<void> {
    // Steps are value objects with no identity worth preserving, so a save
    // replaces the whole set rather than diffing it. One transaction, because
    // a counter with its old steps deleted and its new ones missing would
    // violate the aggregate's contiguous-1..n invariant on the next read.
    await prisma.$transaction([
      prisma.counter.update({
        where: { id: counter.Id.toString() },
        data: CounterMapper.toPersistence(counter),
      }),
      prisma.counterStep.deleteMany({
        where: { counterId: counter.Id.toString() },
      }),
      prisma.counterStep.createMany({
        data: CounterMapper.stepsToPersistence(counter),
      }),
    ]);
  }

  async modify(
    id: CounterId,
    mutate: (counter: Counter) => void,
  ): Promise<Counter | null> {
    return prisma.$transaction(async (tx) => {
      // Row lock: a second modify on the same counter blocks here until the
      // first commits, then reads the committed state.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Counter" WHERE "id" = ${id.toString()} FOR UPDATE
      `;

      if (locked.length === 0) {
        return null;
      }

      const record = await tx.counter.findUnique({
        where: { id: id.toString() },
        include: withSteps,
      });

      if (!record) {
        return null;
      }

      const counter = CounterMapper.toDomain(record);
      mutate(counter);

      await tx.counter.update({
        where: { id: counter.Id.toString() },
        data: CounterMapper.toPersistence(counter),
      });
      await tx.counterStep.deleteMany({
        where: { counterId: counter.Id.toString() },
      });
      await tx.counterStep.createMany({
        data: CounterMapper.stepsToPersistence(counter),
      });

      return counter;
    });
  }

  async delete(id: CounterId): Promise<void> {
    // deleteMany: a concurrent delete that got there first is a
    // NotFoundError, not Prisma's P2025 surfacing as an opaque 500.
    const { count } = await prisma.counter.deleteMany({
      where: { id: id.toString() },
    });
    if (count === 0) {
      throw new NotFoundError("Counter not found.");
    }
  }
}
