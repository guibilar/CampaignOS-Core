import {
  NotFoundError,
  truncateForMessage,
  ValidationError,
} from "@campaignos/domain";
import {
  Campaign,
  CampaignId,
  CampaignMemberRepository,
  CampaignRepository,
  isKnownThemePresetKey,
  isKnownTimerSoundKey,
  UserId,
  type CampaignKind,
  type CampaignSystemChange,
  type CombatMode,
} from "@campaignos/domain";

export interface CreateCampaignDTO {
  name: string;
  description: string;
  disabledWindows?: string[];
  combatMode?: CombatMode;
  combatTurnSeconds?: number;
  requireSheetApproval?: boolean;
  systemId?: string | null;
  // Not exposed on the public createCampaign mutation — scenario workspaces
  // are created only through the explicit createScenario flow.
  kind?: CampaignKind;
}

export interface UpdateCampaignDTO {
  id: string;
  name?: string;
  description?: string | null;
  disabledWindows?: string[];
  combatMode?: CombatMode;
  combatTurnSeconds?: number;
  requireSheetApproval?: boolean;
  systemId?: string | null;
}

/**
 * How many of a campaign's live entities use a type some OTHER game system's
 * plugin declares. Entity writes refuse a plugin type that doesn't belong to
 * the campaign's system (EntityService.assertEntityTypeMatchesSystem), so a
 * system change that strands such entities makes every one of them
 * unsavable — sheet edits, HP changes in combat, a pending change request's
 * approval.
 */
export interface PluginEntityCensus {
  countEntitiesOfOtherSystems(
    campaignId: string,
    systemId: string | null,
  ): Promise<number>;
}

/**
 * Which theme keys a game system offers — built-ins plus that system's own
 * plugin contributions. Backed by the plugin registry in production; the
 * campaigns module itself names no plugin.
 */
export interface SystemThemeCatalog {
  offersThemePresetKey(presetKey: string, systemId: string | null): boolean;
  offersTimerSoundKey(timerSoundKey: string, systemId: string | null): boolean;
}

export class CampaignService {
  constructor(
    private readonly campaignRepository: CampaignRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
    // Manifest ids of the plugins registered at boot. The domain only
    // validates the id's shape; membership in the actual plugin catalog is
    // this service's job — same split as disabledWindows.
    private readonly knownSystemIds: ReadonlySet<string> = new Set(),
    private readonly pluginEntityCensus?: PluginEntityCensus,
    private readonly systemThemeCatalog?: SystemThemeCatalog,
  ) {}

  private assertKnownSystemId(systemId: string | null | undefined): void {
    if (systemId === null || systemId === undefined) {
      return;
    }

    if (!this.knownSystemIds.has(systemId)) {
      throw new ValidationError(
        `Unknown game system: "${truncateForMessage(systemId)}".`,
      );
    }
  }

  async createCampaign({
    input: dto,
    ownerId,
  }: {
    input: CreateCampaignDTO;
    ownerId: string;
  }): Promise<Campaign> {
    this.assertKnownSystemId(dto.systemId);

    const campaign = Campaign.create(dto);

    // The campaign and its OWNER membership are one write. They were two, and
    // a failure between them left a campaign nobody could reach.
    return this.campaignRepository.create(campaign, {
      ownerUserId: UserId.fromString(ownerId),
    });
  }

  async getCampaignById(id: string): Promise<Campaign | null> {
    return this.campaignRepository.findById(CampaignId.fromString(id));
  }

  async updateCampaign({
    input: dto,
  }: {
    input: UpdateCampaignDTO;
  }): Promise<Campaign> {
    const campaign = await this.getCampaignById(dto.id);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${dto.id}" not found.`);
    }

    if (dto.name !== undefined) campaign.rename(dto.name);

    if (dto.description !== undefined)
      campaign.changeDescription(dto.description);

    if (dto.disabledWindows !== undefined)
      campaign.setDisabledWindows(dto.disabledWindows);

    if (dto.combatMode !== undefined) campaign.setCombatMode(dto.combatMode);

    if (dto.combatTurnSeconds !== undefined)
      campaign.setCombatTurnSeconds(dto.combatTurnSeconds);

    if (dto.requireSheetApproval !== undefined)
      campaign.setRequireSheetApproval(dto.requireSheetApproval);

    let systemChange: CampaignSystemChange | undefined;
    if (dto.systemId !== undefined) {
      this.assertKnownSystemId(dto.systemId);
      if (dto.systemId !== campaign.SystemId) {
        await this.assertNoStrandedEntities(dto.id, dto.systemId);
        systemChange = this.systemChangeTo(dto.systemId);
      }
      campaign.setSystemId(dto.systemId);
    }

    return await this.campaignRepository.update(
      campaign,
      systemChange ? { systemChange } : undefined,
    );
  }

  // What a system change resets: the old system's theme and timer-sound
  // keys, which the new system's pickers don't offer and its setters would
  // refuse, but which otherwise stayed stored — shown on the dashboard card,
  // selected in the Theme window, and copied into every clone. Without a
  // catalog (tests, a build with no plugins) only built-ins are kept.
  private systemChangeTo(systemId: string | null): CampaignSystemChange {
    const catalog = this.systemThemeCatalog;
    return {
      keepsThemePresetKey: (key) =>
        isKnownThemePresetKey(key) ||
        (catalog?.offersThemePresetKey(key, systemId) ?? false),
      keepsTimerSoundKey: (key) =>
        isKnownTimerSoundKey(key) ||
        (catalog?.offersTimerSoundKey(key, systemId) ?? false),
    };
  }

  // Refuses a system change that would leave entities on another system's
  // types — they could no longer be saved at all. Retyping or deleting them
  // first is the way through; migrating sheets between systems automatically
  // is not something any field mapping could do faithfully.
  private async assertNoStrandedEntities(
    campaignId: string,
    systemId: string | null,
  ): Promise<void> {
    const stranded =
      (await this.pluginEntityCensus?.countEntitiesOfOtherSystems(
        campaignId,
        systemId,
      )) ?? 0;

    if (stranded > 0) {
      throw new ValidationError(
        `Can't change the game system: ${stranded} ${
          stranded === 1 ? "entity uses a type" : "entities use types"
        } from the current system. Change their type or delete them first.`,
      );
    }
  }

  async archiveCampaign(id: string): Promise<void> {
    const campaign = await this.getCampaignById(id);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${id}" not found.`);
    }

    if (campaign.ArchivedAt) {
      throw new ValidationError(
        `Campaign with ID "${id}" is already archived.`,
      );
    }

    if (!campaign.Members.some((m) => m.Role === "OWNER")) {
      throw new ValidationError(
        `Cannot archive campaign with ID "${id}" because it has no owner.`,
      );
    }

    campaign.archive();

    await this.campaignRepository.archive(campaign);
  }

  async listCampaigns(userId: string): Promise<Campaign[]> {
    return this.campaignRepository.listCampaigns(userId);
  }

  async listScenarios(userId: string): Promise<Campaign[]> {
    return this.campaignRepository.listScenarios(userId);
  }
}
