import { WorkspaceState, WorkspaceStateId } from "@campaignos/domain";
import {
  Prisma,
  type WorkspaceState as PrismaWorkspaceState,
} from "@campaignos/database";

export class WorkspaceStateMapper {
  static toDomain(record: PrismaWorkspaceState): WorkspaceState {
    return WorkspaceState.rehydrate({
      id: WorkspaceStateId.fromString(record.id),
      userId: record.userId,
      campaignId: record.campaignId,
      layout: record.layout as Record<string, unknown>,
      recentEntityIds: record.recentEntityIds as string[],
      theme: record.theme as Record<string, unknown> | null,
      presets: record.presets as Record<string, unknown> | null,
      preferences: record.preferences as Record<string, unknown> | null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(workspaceState: WorkspaceState) {
    return {
      id: workspaceState.Id.toString(),
      userId: workspaceState.UserId,
      campaignId: workspaceState.CampaignId,
      layout: workspaceState.Layout as Prisma.InputJsonValue,
      recentEntityIds: workspaceState.RecentEntityIds as Prisma.InputJsonValue,
      theme: (workspaceState.Theme ?? Prisma.DbNull) as Prisma.InputJsonValue,
      presets: (workspaceState.Presets ??
        Prisma.DbNull) as Prisma.InputJsonValue,
      preferences: (workspaceState.Preferences ??
        Prisma.DbNull) as Prisma.InputJsonValue,
      createdAt: workspaceState.CreatedAt,
      updatedAt: workspaceState.UpdatedAt,
    };
  }
}
