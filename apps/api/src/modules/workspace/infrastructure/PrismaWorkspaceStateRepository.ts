import { WorkspaceState, WorkspaceStateRepository } from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import type { Prisma } from "@campaignos/database";
import { WorkspaceStateMapper } from "./WorkspaceStateMapper";

export class PrismaWorkspaceStateRepository implements WorkspaceStateRepository {
  async findByUserAndCampaign(
    userId: string,
    campaignId: string,
  ): Promise<WorkspaceState | null> {
    const record = await prisma.workspaceState.findUnique({
      where: { userId_campaignId: { userId, campaignId } },
    });

    if (!record) {
      return null;
    }

    return WorkspaceStateMapper.toDomain(record);
  }

  async upsert(workspaceState: WorkspaceState): Promise<void> {
    await upsertWith(prisma, workspaceState);
  }

  async modify(
    userId: string,
    campaignId: string,
    build: (existing: WorkspaceState | null) => WorkspaceState,
  ): Promise<WorkspaceState> {
    return prisma.$transaction(async (tx) => {
      // An advisory lock rather than FOR UPDATE: a first-ever save has no row
      // to lock, and two of those racing would both build from null.
      // Transaction-scoped, keyed on the pair, released at commit/rollback.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtext(${`workspace-state:${userId}:${campaignId}`}))
      `;
      const record = await tx.workspaceState.findUnique({
        where: { userId_campaignId: { userId, campaignId } },
      });
      const workspaceState = build(
        record ? WorkspaceStateMapper.toDomain(record) : null,
      );
      await upsertWith(tx, workspaceState);
      return workspaceState;
    });
  }
}

async function upsertWith(
  client: Pick<Prisma.TransactionClient, "workspaceState">,
  workspaceState: WorkspaceState,
): Promise<void> {
  const data = WorkspaceStateMapper.toPersistence(workspaceState);

  await client.workspaceState.upsert({
    where: {
      userId_campaignId: {
        userId: data.userId,
        campaignId: data.campaignId,
      },
    },
    create: data,
    // Every column the client can change has to be named here, not just on
    // create: `presets` was missing, so a saved layout preset was written
    // once on the first-ever insert and never updated again.
    update: {
      layout: data.layout,
      recentEntityIds: data.recentEntityIds,
      theme: data.theme,
      presets: data.presets,
      preferences: data.preferences,
      updatedAt: data.updatedAt,
    },
  });
}
