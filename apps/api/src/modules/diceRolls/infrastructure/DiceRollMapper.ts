import {
  DiceRoll,
  DiceRollGroupResult,
  DiceRollId,
  DiceRollVisibility,
} from "@campaignos/domain";
import type { DiceRoll as PrismaDiceRoll, Prisma } from "@campaignos/database";

export class DiceRollMapper {
  static toDomain(record: PrismaDiceRoll): DiceRoll {
    return DiceRoll.rehydrate({
      id: DiceRollId.fromString(record.id),
      campaignId: record.campaignId,
      sessionId: record.sessionId ?? null,
      rollerUserId: record.rollerUserId,
      entityId: record.entityId,
      label: record.label,
      kind: record.kind,
      metadataJson: record.metadataJson,
      groups: record.groups as unknown as DiceRollGroupResult[],
      modifier: record.modifier,
      visibility: record.visibility as DiceRollVisibility,
      createdAt: record.createdAt,
    });
  }

  static toPersistence(diceRoll: DiceRoll) {
    return {
      id: diceRoll.Id.toString(),
      campaignId: diceRoll.CampaignId,
      sessionId: diceRoll.SessionId,
      rollerUserId: diceRoll.RollerUserId,
      entityId: diceRoll.EntityId,
      label: diceRoll.Label,
      kind: diceRoll.Kind,
      metadataJson: diceRoll.MetadataJson,
      groups: diceRoll.Groups as unknown as Prisma.InputJsonValue,
      modifier: diceRoll.Modifier,
      total: diceRoll.Total,
      visibility: diceRoll.Visibility,
      createdAt: diceRoll.CreatedAt,
    };
  }
}
