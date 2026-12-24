import type { UseQueryExecute } from "urql";

import { MapsDocument } from "../gql/graphql";
import type { MapsQuery } from "../gql/graphql";
import { useAllPages } from "./useAllPages";
import type { UseAllPagesResult } from "./useAllPages";

const select = (data: MapsQuery) => data.maps;
const combine = (maps: MapsQuery["maps"]): MapsQuery => ({ maps });

/**
 * Every map of the campaign, however many there are. See useAllPages; a
 * drop-in for `useQuery({ query: MapsDocument, variables: { campaignId } })`.
 */
export function useAllMaps({
  campaignId,
  pause = false,
}: {
  campaignId: string;
  pause?: boolean;
}): [UseAllPagesResult<MapsQuery>, UseQueryExecute] {
  return useAllPages({
    document: MapsDocument,
    variables: { campaignId },
    pause,
    select,
    combine,
  });
}
