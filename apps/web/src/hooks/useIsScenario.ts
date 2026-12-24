import { useQuery } from "urql";

import { CampaignDocument } from "../gql/graphql";

/**
 * Whether the campaign is a scenario workspace (Campaign.kind SCENARIO).
 * Reads the same CampaignDocument every shell surface already fetched, so
 * inside a mounted desktop this is a cache hit, not a new request. Used to
 * hide player-presuming affordances (PC toggle, TARGETED visibility) —
 * cosmetic only; the API rejects those mutations regardless.
 */
export function useIsScenario(campaignId: string | undefined): boolean {
  const [{ data }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId ?? "" },
    pause: !campaignId,
  });

  return data?.campaign?.kind === "SCENARIO";
}
