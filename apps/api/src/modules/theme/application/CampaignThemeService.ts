import {
  CampaignId,
  CampaignRepository,
  CampaignTheme,
  CampaignThemeRepository,
  isKnownThemePresetKey,
  isKnownTimerSoundKey,
  NotFoundError,
  ValidationError,
  isUploadOwnedBy,
} from "@campaignos/domain";
import {
  isKnownThemeKeyForSystem,
  isKnownTimerSoundKeyForSystem,
  PluginRegistry,
} from "@campaignos/plugin-runtime";

export interface CampaignThemeFileStore {
  delete(url: string): Promise<void>;
}

export interface UploadCampaignBackgroundImageDto {
  campaignId: string;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}

export class CampaignThemeService {
  constructor(
    private readonly repository: CampaignThemeRepository,
    private readonly fileStore: CampaignThemeFileStore,
    private readonly pluginRegistry: PluginRegistry,
    // Read by setPreset to gate a plugin-contributed theme against the
    // campaign's declared system — same reasoning as EntityService's
    // campaignRepository.
    private readonly campaignRepository: CampaignRepository,
  ) {}

  async getTheme(campaignId: string): Promise<CampaignTheme | null> {
    return this.repository.findByCampaign(campaignId);
  }

  async setPreset(
    campaignId: string,
    presetKey: string,
  ): Promise<CampaignTheme> {
    if (!isKnownThemePresetKey(presetKey)) {
      const campaign = await this.campaignRepository.findById(
        CampaignId.fromString(campaignId),
      );

      if (
        !isKnownThemeKeyForSystem(
          presetKey,
          this.pluginRegistry,
          campaign?.SystemId ?? null,
        )
      ) {
        throw new ValidationError(`Unknown theme preset "${presetKey}".`);
      }
    }

    return this.repository.modify(campaignId, (existing) => {
      if (!existing) {
        return CampaignTheme.create({ campaignId, presetKey });
      }
      existing.changePreset(presetKey);
      return existing;
    });
  }

  async setTimerSoundKey(
    campaignId: string,
    timerSoundKey: string,
  ): Promise<CampaignTheme> {
    // Same two-step check as setPreset: built-in keys pass outright, any
    // other key must be a pack contributed by the campaign's declared
    // system's plugin.
    if (!isKnownTimerSoundKey(timerSoundKey)) {
      const campaign = await this.campaignRepository.findById(
        CampaignId.fromString(campaignId),
      );

      if (
        !isKnownTimerSoundKeyForSystem(
          timerSoundKey,
          this.pluginRegistry,
          campaign?.SystemId ?? null,
        )
      ) {
        throw new ValidationError(
          `Unknown timer sound style "${timerSoundKey}".`,
        );
      }
    }

    return this.repository.modify(campaignId, (existing) => {
      // Unlike setPreset, create() takes no timerSoundKey prop, so the
      // mutator runs on a fresh row too.
      const theme = existing ?? CampaignTheme.create({ campaignId });
      theme.changeTimerSoundKey(timerSoundKey);
      return theme;
    });
  }

  // Re-uploading replaces the existing background image in place (same id)
  // rather than creating a second row — one theme row per campaign
  // (@@unique([campaignId])), same idiom as MapService.uploadImage. The
  // previous file is deleted from disk after the new row is persisted, so a
  // failed upsert never orphans the old one.
  async uploadBackgroundImage(
    dto: UploadCampaignBackgroundImageDto,
  ): Promise<CampaignTheme> {
    // The previous URL is the one the locked read saw, so a concurrent
    // upload's file is the one replaced and deleted, never left orphaned.
    let previousUrl: string | null = null;
    const theme = await this.repository.modify(dto.campaignId, (existing) => {
      previousUrl = existing?.BackgroundImage?.url ?? null;
      const next =
        existing ?? CampaignTheme.create({ campaignId: dto.campaignId });
      next.replaceBackgroundImage(dto);
      return next;
    });

    // Pinned to this campaign's own directory: the column is only ever
    // written by the upload above, but deleting whatever it named would turn
    // any row that ever held someone else's path into a delete of their file.
    if (
      previousUrl &&
      previousUrl !== dto.url &&
      isUploadOwnedBy(previousUrl, dto.campaignId)
    ) {
      await this.deleteBestEffort(previousUrl);
    }

    return theme;
  }

  async deleteBackgroundImage(campaignId: string): Promise<void> {
    let previousUrl: string | null = null;
    await this.repository.modify(campaignId, (existing) => {
      if (!existing?.BackgroundImage) {
        throw new NotFoundError("Campaign background image not found.");
      }
      previousUrl = existing.BackgroundImage.url;
      existing.clearBackgroundImage();
      return existing;
    });
    if (previousUrl && isUploadOwnedBy(previousUrl, campaignId)) {
      await this.deleteBestEffort(previousUrl);
    }
  }

  // Best effort, and never allowed to throw: the row has already moved off
  // this file. uploadBackgroundImage runs inside LocalImageStore's commit
  // callback, where a throw makes the store delete the NEW file the row now
  // points at, so a failed unlink of the old background would leave every
  // member with a broken one.
  private async deleteBestEffort(url: string): Promise<void> {
    try {
      await this.fileStore.delete(url);
    } catch (error) {
      console.error(
        "[theme] couldn't delete a replaced background image",
        error,
      );
    }
  }
}
