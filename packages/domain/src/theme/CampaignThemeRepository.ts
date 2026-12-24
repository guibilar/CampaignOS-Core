import { CampaignTheme } from "./CampaignTheme";

export interface CampaignThemeRepository {
  findByCampaign(campaignId: string): Promise<CampaignTheme | null>;

  upsert(theme: CampaignTheme): Promise<void>;

  /**
   * Reads the campaign's theme row (null when it has none), hands it to
   * `mutate`, and writes back what `mutate` returns — all under one lock per
   * campaign, so two theme writes can never each change a copy the other is
   * about to overwrite. `mutate` must be synchronous and side-effect free
   * beyond the aggregate (it may run again on retry); file deletion belongs
   * after this resolves.
   */
  modify(
    campaignId: string,
    mutate: (current: CampaignTheme | null) => CampaignTheme,
  ): Promise<CampaignTheme>;
}
