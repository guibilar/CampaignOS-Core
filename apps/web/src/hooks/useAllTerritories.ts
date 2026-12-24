import type { UseQueryExecute } from "urql";

import { TerritoriesDocument } from "../gql/graphql";
import type { TerritoriesQuery } from "../gql/graphql";
import { useAllPages } from "./useAllPages";
import type { UseAllPagesResult } from "./useAllPages";

const select = (data: TerritoriesQuery) => data.territories;
const combine = (
  territories: TerritoriesQuery["territories"],
): TerritoriesQuery => ({ territories });

/**
 * Every territory on a map, however many there are. See useAllPages; a drop-in
 * for `useQuery({ query: TerritoriesDocument, variables: { campaignId, mapId } })`.
 */
export function useAllTerritories({
  campaignId,
  mapId,
  pause = false,
}: {
  campaignId: string;
  mapId: string;
  pause?: boolean;
}): [UseAllPagesResult<TerritoriesQuery>, UseQueryExecute] {
  return useAllPages({
    document: TerritoriesDocument,
    variables: { campaignId, mapId },
    pause,
    select,
    combine,
  });
}
