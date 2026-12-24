import type { UseQueryExecute } from "urql";

import { NotesDocument } from "../gql/graphql";
import type { NotesQuery } from "../gql/graphql";
import { LIST_PAGE_SIZE, useAllPages } from "./useAllPages";
import type { UseAllPagesResult } from "./useAllPages";

/** The server's hard per-request page size for `notes`. */
export const NOTES_PAGE_SIZE = LIST_PAGE_SIZE;

export type UseAllNotesResult = UseAllPagesResult<NotesQuery>;

const select = (data: NotesQuery) => data.notes;
const combine = (notes: NotesQuery["notes"]): NotesQuery => ({ notes });

/**
 * Every note the viewer may see, however many there are. See useAllPages; a
 * drop-in for `useQuery({ query: NotesDocument, variables: { campaignId } })`.
 */
export function useAllNotes({
  campaignId,
  pause = false,
}: {
  campaignId: string;
  pause?: boolean;
}): [UseAllNotesResult, UseQueryExecute] {
  return useAllPages({
    document: NotesDocument,
    variables: { campaignId },
    pause,
    select,
    combine,
  });
}
