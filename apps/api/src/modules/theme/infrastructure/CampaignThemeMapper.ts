import { CampaignTheme, CampaignThemeId } from "@campaignos/domain";
import type { CampaignTheme as PrismaCampaignTheme } from "@campaignos/database";

export class CampaignThemeMapper {
  static toDomain(record: PrismaCampaignTheme): CampaignTheme {
    return CampaignTheme.rehydrate({
      id: CampaignThemeId.fromString(record.id),
      campaignId: record.campaignId,
      presetKey: record.presetKey,
      timerSoundKey: record.timerSoundKey,
      backgroundImage: record.backgroundImageUrl
        ? {
            url: record.backgroundImageUrl,
            fileName: record.backgroundImageFileName!,
            mimeType: record.backgroundImageMimeType!,
            sizeBytes: record.backgroundImageSizeBytes!,
            width: record.backgroundImageWidth!,
            height: record.backgroundImageHeight!,
          }
        : null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(theme: CampaignTheme) {
    const backgroundImage = theme.BackgroundImage;

    return {
      id: theme.Id.toString(),
      campaignId: theme.CampaignId,
      presetKey: theme.PresetKey,
      timerSoundKey: theme.TimerSoundKey,
      backgroundImageUrl: backgroundImage?.url ?? null,
      backgroundImageFileName: backgroundImage?.fileName ?? null,
      backgroundImageMimeType: backgroundImage?.mimeType ?? null,
      backgroundImageSizeBytes: backgroundImage?.sizeBytes ?? null,
      backgroundImageWidth: backgroundImage?.width ?? null,
      backgroundImageHeight: backgroundImage?.height ?? null,
      createdAt: theme.CreatedAt,
      updatedAt: theme.UpdatedAt,
    };
  }
}
