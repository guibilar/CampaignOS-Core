import {
  Campaign,
  CampaignRepository,
  CampaignId,
  DEFAULT_THEME_PRESET_KEY,
  DEFAULT_TIMER_SOUND_KEY,
  NotFoundError,
  type CampaignSystemChange,
  type UserId,
} from "@campaignos/domain";
import type { Prisma } from "../../generated/prisma/client";

import { prisma } from "../../client";
import { CampaignMapper } from "./CampaignMapper";
import { claimOwnerAccount } from "../shared/claimOwnerAccount";
import { MAX_LIST_RESULTS } from "../../limits";

export class PrismaCampaignRepository implements CampaignRepository {
  async findById(id: CampaignId): Promise<Campaign | null> {
    const record = await prisma.campaign.findUnique({
      where: {
        id: id.toString(),
      },
      include: { members: true },
    });

    if (!record) {
      return null;
    }

    return CampaignMapper.toDomain(record);
  }

  async listCampaigns(userId: string): Promise<Campaign[]> {
    // Archived campaigns are hidden from the dashboard list (the archive
    // confirm dialog promises exactly that); they stay reachable by id.
    // Scenario workspaces never show here — they have their own list.
    const records = await prisma.campaign.findMany({
      where: {
        members: {
          some: { userId },
        },
        archivedAt: null,
        kind: "CAMPAIGN",
      },
      include: { members: true },
      // Ordered before the cap: a `take` with no order truncates an
      // arbitrary subset, so which rows survive could change between
      // two identical calls.
      orderBy: { updatedAt: "desc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(CampaignMapper.toDomain);
  }

  async listScenarios(userId: string): Promise<Campaign[]> {
    const records = await prisma.campaign.findMany({
      where: {
        members: {
          some: { userId, role: "OWNER" },
        },
        archivedAt: null,
        kind: "SCENARIO",
      },
      include: { members: true },
      orderBy: { updatedAt: "desc" },
      take: MAX_LIST_RESULTS,
    });

    return records.map(CampaignMapper.toDomain);
  }

  async create(
    entity: Campaign,
    options: { ownerUserId?: UserId } = {},
  ): Promise<Campaign> {
    const ownerUserId = options.ownerUserId?.toString();
    const record = await prisma.$transaction(async (tx) => {
      // Locks (and writes) the owner's row first, so an account deletion
      // racing this cannot commit around the new OWNER row and leave the
      // campaign owned by nobody who can sign in (see claimOwnerAccount).
      if (ownerUserId) {
        await claimOwnerAccount(tx, ownerUserId);
      }
      return tx.campaign.create({
        data: {
          ...CampaignMapper.toPersistence(entity),
          // The campaign and its OWNER row land together or not at all.
          ...(ownerUserId
            ? {
                members: {
                  create: { userId: ownerUserId, role: "OWNER" as const },
                },
              }
            : {}),
        },
        include: { members: true },
      });
    });
    return CampaignMapper.toDomain(record);
  }

  async update(
    entity: Campaign,
    options: { systemChange?: CampaignSystemChange } = {},
  ): Promise<Campaign> {
    const id = entity.Id.toString();
    // Only the columns this request changed (CampaignMapper.snapshots), and
    // updateMany + count so a campaign gone mid-request is a NotFoundError
    // rather than Prisma's P2025 as an opaque 500.
    const changed = CampaignMapper.snapshots.changed(
      entity,
      CampaignMapper.toUpdatableColumns(entity),
    );
    const { systemChange } = options;
    return prisma.$transaction(async (tx) => {
      if (Object.keys(changed).length > 0) {
        const { count } = await tx.campaign.updateMany({
          where: { id },
          data: changed,
        });
        if (count === 0) {
          throw new NotFoundError("Campaign not found.");
        }
      }
      if (systemChange) {
        await resetThemeKeysForSystem(tx, id, systemChange);
        const systemId = entity.SystemId;
        await tx.pluginState.deleteMany({
          where: {
            campaignId: id,
            ...(systemId === null ? {} : { pluginId: { not: systemId } }),
          },
        });
      }
      const record = await tx.campaign.findUnique({
        where: { id },
        include: { members: true },
      });
      if (!record) {
        throw new NotFoundError("Campaign not found.");
      }
      return CampaignMapper.toDomain(record);
    });
  }

  async archive(campaign: Campaign): Promise<void> {
    const { count } = await prisma.campaign.updateMany({
      where: { id: campaign.Id.toString() },
      data: { archivedAt: new Date() },
    });
    if (count === 0) {
      throw new NotFoundError("Campaign not found.");
    }
  }
}

// A theme key the old system's plugin contributed means nothing under the new
// one: the pickers don't offer it, setCampaignThemePreset would refuse it, and
// a clone copies it on into every campaign made from this one. Takes the same
// advisory lock as PrismaCampaignThemeRepository.modify, so a concurrent
// preset change can't land between the read and the reset.
async function resetThemeKeysForSystem(
  tx: Prisma.TransactionClient,
  campaignId: string,
  systemChange: CampaignSystemChange,
): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtext(${`campaign-theme:${campaignId}`}))
  `;
  const theme = await tx.campaignTheme.findUnique({
    where: { campaignId },
    select: { presetKey: true, timerSoundKey: true },
  });
  if (!theme) {
    return;
  }
  const data: { presetKey?: string; timerSoundKey?: string } = {};
  if (!systemChange.keepsThemePresetKey(theme.presetKey)) {
    data.presetKey = DEFAULT_THEME_PRESET_KEY;
  }
  if (!systemChange.keepsTimerSoundKey(theme.timerSoundKey)) {
    data.timerSoundKey = DEFAULT_TIMER_SOUND_KEY;
  }
  if (Object.keys(data).length > 0) {
    await tx.campaignTheme.update({ where: { campaignId }, data });
  }
}
