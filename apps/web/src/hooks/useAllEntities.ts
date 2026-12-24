import type { UseQueryExecute } from "urql";

import { EntitiesDocument } from "../gql/graphql";
import type { EntitiesQuery } from "../gql/graphql";
import { useAllPages } from "./useAllPages";
import type { UseAllPagesResult } from "./useAllPages";

export type UseAllEntitiesResult = UseAllPagesResult<EntitiesQuery>;

const select = (data: EntitiesQuery) => data.entities;
const combine = (entities: EntitiesQuery["entities"]): EntitiesQuery => ({
  entities,
});
// Not the id: a bare-id cursor is resolved through the viewer's visibility and
// fails once that entity is hidden mid-walk. pageCursor needs no lookup.
const cursorOf = (entity: EntitiesQuery["entities"][number]) =>
  entity.pageCursor;

/**
 * Every entity the viewer may see, however many there are. See useAllPages; a
 * drop-in for `useQuery({ query: EntitiesDocument, variables: { campaignId } })`.
 */
export function useAllEntities({
  campaignId,
  pause = false,
}: {
  campaignId: string;
  pause?: boolean;
}): [UseAllEntitiesResult, UseQueryExecute] {
  return useAllPages({
    document: EntitiesDocument,
    variables: { campaignId },
    pause,
    select,
    combine,
    cursorOf,
  });
}
