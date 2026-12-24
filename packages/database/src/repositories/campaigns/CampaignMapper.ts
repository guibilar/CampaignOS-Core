import {
  Campaign,
  CampaignId,
  CampaignMember,
  UserId,
  type CampaignKind,
  type CombatMode,
} from "@campaignos/domain";
import type { Prisma } from "../../generated/prisma/client";
import { PersistedSnapshots } from "../shared/persistedSnapshots";

export type PrismaCampaignWithMembers = Prisma.CampaignGetPayload<{
  include: { members: true };
}>;

export class CampaignMapper {
  /**
   * The settings columns as each hydrated campaign was read, so
   * `PrismaCampaignRepository.update` writes only what the request changed:
   * two Owner saves each changing one setting no longer revert each other.
   */
  static readonly snapshots = new PersistedSnapshots<Campaign>();

  static toDomain(record: PrismaCampaignWithMembers): Campaign {
    const campaign = Campaign.rehydrate({
      id: CampaignId.fromString(record.id),
      name: record.name,
      description: record.description,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      archivedAt: record.archivedAt,
      campaignMembers: record.members.map((member) =>
        CampaignMember.rehydrate({
          campaignId: member.campaignId,
          userId: UserId.fromString(member.userId),
          role: member.role,
          createdAt: member.createdAt,
          updatedAt: member.updatedAt,
        }),
      ),
      entities: [], // Assuming you will fetch entities separately
      disabledWindows: record.disabledWindows,
      combatMode: record.combatMode as CombatMode,
      combatTurnSeconds: record.combatTurnSeconds,
      requireSheetApproval: record.requireSheetApproval,
      systemId: record.systemId,
      kind: record.kind as CampaignKind,
    });
    return CampaignMapper.snapshots.remember(
      campaign,
      CampaignMapper.toUpdatableColumns(campaign),
    );
  }

  /** Every column an update may write: all of toPersistence except the id. */
  static toUpdatableColumns(entity: Campaign) {
    const columns: Partial<ReturnType<typeof CampaignMapper.toPersistence>> =
      CampaignMapper.toPersistence(entity);
    delete columns.id;
    return columns as Omit<
      ReturnType<typeof CampaignMapper.toPersistence>,
      "id"
    >;
  }

  static toPersistence(entity: Campaign) {
    return {
      id: entity.Id.toString(),
      name: entity.Name,
      description: entity.Description,
      disabledWindows: entity.DisabledWindows,
      combatMode: entity.CombatMode,
      combatTurnSeconds: entity.CombatTurnSeconds,
      requireSheetApproval: entity.RequireSheetApproval,
      systemId: entity.SystemId,
      kind: entity.Kind,
    };
  }
}
