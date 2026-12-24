import type { UseQueryExecute } from "urql";

import { MarkersDocument } from "../gql/graphql";
import type { MarkersQuery } from "../gql/graphql";
import { useAllPages } from "./useAllPages";
import type { UseAllPagesResult } from "./useAllPages";

const select = (data: MarkersQuery) => data.markers;
const combine = (markers: MarkersQuery["markers"]): MarkersQuery => ({
  markers,
});

/**
 * Every pin on a map, however many there are. See useAllPages; a drop-in for
 * `useQuery({ query: MarkersDocument, variables: { campaignId, mapId } })`.
 */
export function useAllMarkers({
  campaignId,
  mapId,
  pause = false,
}: {
  campaignId: string;
  mapId: string;
  pause?: boolean;
}): [UseAllPagesResult<MarkersQuery>, UseQueryExecute] {
  return useAllPages({
    document: MarkersDocument,
    variables: { campaignId, mapId },
    pause,
    select,
    combine,
  });
}
