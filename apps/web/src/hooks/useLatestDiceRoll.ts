import { useSubscription } from "urql";

import { OnCampaignDiceRolledDocument } from "../gql/graphql";
import type { OnCampaignDiceRolledSubscription } from "../gql/graphql";

export type LatestDiceRoll = NonNullable<
  OnCampaignDiceRolledSubscription["campaignDiceRolled"]
>;

/**
 * The most recent roll made anywhere in the campaign, live.
 *
 * For the surfaces that react to a roll *happening* rather than showing the
 * log: the sound/haptic listener and the mobile status bar's heads-up banner.
 * Both were opening this subscription themselves and doing the same thing
 * with the result, which is how the banner's wording drifted from the log's
 * (see lib/diceRollTiers.ts).
 *
 * Cheap to call from several places at once. urql caches one result source
 * per operation key, so every caller with the same campaignId shares a single
 * subscription — this hook and useCampaignDiceFeed's own copy included. The
 * cost of a second caller is a second React subscriber, not a second stream.
 */
export function useLatestDiceRoll(
  campaignId: string,
): LatestDiceRoll | undefined {
  const [{ data }] = useSubscription({
    query: OnCampaignDiceRolledDocument,
    variables: { campaignId },
    pause: !campaignId,
  });

  return data?.campaignDiceRolled ?? undefined;
}
