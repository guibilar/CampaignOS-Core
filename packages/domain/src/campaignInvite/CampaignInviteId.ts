import { Id } from "../shared/Id";

export type CampaignInviteId = Id<"CampaignInvite">;

export const CampaignInviteId = {
  create: (): CampaignInviteId => Id.create<"CampaignInvite">(),
  fromString: (value: string): CampaignInviteId =>
    Id.fromString<"CampaignInvite">(value),
};
