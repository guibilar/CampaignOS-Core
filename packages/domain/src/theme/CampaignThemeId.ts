import { Id } from "../shared/Id";

export type CampaignThemeId = Id<"CampaignTheme">;

export const CampaignThemeId = {
  create: (): CampaignThemeId => Id.create<"CampaignTheme">(),
  fromString: (value: string): CampaignThemeId =>
    Id.fromString<"CampaignTheme">(value),
};
