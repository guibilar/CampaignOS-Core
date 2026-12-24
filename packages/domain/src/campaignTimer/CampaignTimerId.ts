import { Id } from "../shared/Id";

export type CampaignTimerId = Id<"CampaignTimer">;

export const CampaignTimerId = {
  create: (): CampaignTimerId => Id.create<"CampaignTimer">(),
  fromString: (value: string): CampaignTimerId =>
    Id.fromString<"CampaignTimer">(value),
};
