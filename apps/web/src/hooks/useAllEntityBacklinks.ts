import type { UseQueryExecute } from "urql";

import { EntityNotesDocument } from "../gql/graphql";
import type { EntityNotesQuery } from "../gql/graphql";
import { useAllPages } from "./useAllPages";
import type { UseAllPagesResult } from "./useAllPages";

const select = (data: EntityNotesQuery) => data.entity?.backlinks ?? [];
const combine = (
  backlinks: NonNullable<EntityNotesQuery["entity"]>["backlinks"],
  head: EntityNotesQuery,
): EntityNotesQuery => ({
  ...head,
  entity: head.entity ? { ...head.entity, backlinks } : head.entity,
});

/**
 * Every note (the viewer may see) that links to an entity, however many there
 * are. See useAllPages; a drop-in for
 * `useQuery({ query: EntityNotesDocument, variables: { id } })`.
 */
export function useAllEntityBacklinks({
  entityId,
}: {
  entityId: string;
}): [UseAllPagesResult<EntityNotesQuery>, UseQueryExecute] {
  return useAllPages({
    document: EntityNotesDocument,
    variables: { id: entityId },
    select,
    combine,
  });
}
