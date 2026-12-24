import type { CampaignTheme as DomainCampaignTheme } from "@campaignos/domain";

export const CampaignTheme = {
  campaignId: (theme: DomainCampaignTheme) => theme.CampaignId,
  presetKey: (theme: DomainCampaignTheme) => theme.PresetKey,
  timerSoundKey: (theme: DomainCampaignTheme) => theme.TimerSoundKey,
  backgroundImage: (theme: DomainCampaignTheme) => theme.BackgroundImage,
  updatedAt: (theme: DomainCampaignTheme) => theme.UpdatedAt.toISOString(),
};
