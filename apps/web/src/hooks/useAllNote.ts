import { useCallback, useMemo } from "react";
import type { UseQueryExecute } from "urql";

import { NoteDocument } from "../gql/graphql";
import type { NoteQuery } from "../gql/graphql";
import { useAllPages } from "./useAllPages";
import type { UseAllPagesResult } from "./useAllPages";

type NoteRow = NonNullable<NoteQuery["note"]>;

const selectChildren = (data: NoteQuery) => data.note?.children ?? [];
const combineChildren = (
  children: NoteRow["children"],
  head: NoteQuery,
): NoteQuery => ({
  ...head,
  note: head.note ? { ...head.note, children } : head.note,
});
const selectBacklinks = (data: NoteQuery) => data.note?.backlinks ?? [];
const combineBacklinks = (
  backlinks: NoteRow["backlinks"],
  head: NoteQuery,
): NoteQuery => ({
  ...head,
  note: head.note ? { ...head.note, backlinks } : head.note,
});

/**
 * One note with *all* of its children and backlinks, however many there are.
 * The two lists page independently (each has its own cursor variable), so this
 * runs the shared paging once per list over the same document and stitches the
 * results; the first page of each is the one request, deduplicated by the
 * query layer. A drop-in for `useQuery({ query: NoteDocument, variables })`.
 */
export function useAllNote({
  noteId,
}: {
  noteId: string;
}): [UseAllPagesResult<NoteQuery>, UseQueryExecute] {
  const [childrenResult, reexecuteChildren] = useAllPages({
    document: NoteDocument,
    variables: { id: noteId },
    cursorVariable: "afterChildren",
    select: selectChildren,
    combine: combineChildren,
  });
  const [backlinksResult, reexecuteBacklinks] = useAllPages({
    document: NoteDocument,
    variables: { id: noteId },
    cursorVariable: "afterBacklinks",
    select: selectBacklinks,
    combine: combineBacklinks,
  });

  const childData = childrenResult.data;
  const backlinkData = backlinksResult.data;
  const data = useMemo<NoteQuery | undefined>(() => {
    if (!childData || !backlinkData) {
      return childData ?? backlinkData;
    }
    const backlinks = backlinkData.note?.backlinks;
    if (!childData.note || backlinks === childData.note.backlinks) {
      // No extra backlink pages: the children result already is the note.
      return childData;
    }
    return {
      ...childData,
      note: { ...childData.note, backlinks: backlinks ?? [] },
    };
  }, [childData, backlinkData]);

  const reexecute = useCallback<UseQueryExecute>(
    (opts) => {
      reexecuteChildren(opts);
      reexecuteBacklinks(opts);
    },
    [reexecuteChildren, reexecuteBacklinks],
  );

  return [
    {
      data,
      fetching: childrenResult.fetching || backlinksResult.fetching,
      error: childrenResult.error ?? backlinksResult.error,
    },
    reexecute,
  ];
}
