import type { UseQueryExecute } from "urql";

import {
  EntityRelationshipsDocument,
  RelationshipsDocument,
} from "../gql/graphql";
import type {
  EntityRelationshipsQuery,
  RelationshipsQuery,
} from "../gql/graphql";
import { useAllPages } from "./useAllPages";
import type { UseAllPagesResult } from "./useAllPages";

export type UseAllRelationshipsResult = UseAllPagesResult<RelationshipsQuery>;

const select = (data: RelationshipsQuery) => data.relationships;
const combine = (
  relationships: RelationshipsQuery["relationships"],
): RelationshipsQuery => ({ relationships });

/**
 * Every relationship the viewer may see, however many there are — the light
 * edge list without endpoint objects (see relationships.graphql). See
 * useAllPages; a drop-in for
 * `useQuery({ query: RelationshipsDocument, variables })`.
 */
export function useAllRelationships({
  campaignId,
  pause = false,
}: {
  campaignId: string;
  pause?: boolean;
}): [UseAllRelationshipsResult, UseQueryExecute] {
  return useAllPages({
    document: RelationshipsDocument,
    variables: { campaignId },
    pause,
    select,
    combine,
  });
}

export type UseAllEntityRelationshipsResult =
  UseAllPagesResult<EntityRelationshipsQuery>;

const selectForEntity = (data: EntityRelationshipsQuery) => data.relationships;
const combineForEntity = (
  relationships: EntityRelationshipsQuery["relationships"],
): EntityRelationshipsQuery => ({ relationships });

/**
 * Every relationship touching one entity, with each counterpart resolved —
 * what an entity's Relationships tab draws.
 */
export function useAllEntityRelationships({
  campaignId,
  entityId,
  pause = false,
}: {
  campaignId: string;
  entityId: string;
  pause?: boolean;
}): [UseAllEntityRelationshipsResult, UseQueryExecute] {
  return useAllPages({
    document: EntityRelationshipsDocument,
    variables: { campaignId, entityId },
    pause,
    select: selectForEntity,
    combine: combineForEntity,
  });
}
