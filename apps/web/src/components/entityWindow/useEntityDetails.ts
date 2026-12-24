import { useCallback, useState } from "react";
import { useQuery } from "urql";

import { EntityDocument } from "../../gql/graphql";
import type { EntityQuery } from "../../gql/graphql";

export type EntityDetails = NonNullable<EntityQuery["entity"]>;

// The `entity` prop an entity window is opened with is a snapshot taken by
// whoever opened it (the start menu's list, a graph node, a map marker), and
// most of those construction sites carry only the handful of fields they
// already had — no tags, no timestamps, no extensionValues. This is the
// window's own read of the whole record: one query at the top, shared by
// every tab, rather than each tab self-fetching what it happens to need.
// The prop stays the instant-paint value; this fills in the rest a beat
// later and keeps it fresh across refreshes and edits.
export function useEntityDetails(entityId: string) {
  const [{ data, fetching, error }, reexecute] = useQuery({
    query: EntityDocument,
    variables: { id: entityId },
  });

  const refresh = useCallback(() => {
    reexecute({ requestPolicy: "network-only" });
  }, [reexecute]);

  // The record is gone for this viewer — deleted, or moved out of their
  // visibility tier — as opposed to merely still loading or failing on the
  // network. The API answers both with NOT_FOUND / FORBIDDEN, never with a
  // plain null, but a null answer means the same thing.
  const missing =
    (!fetching && data !== undefined && !data.entity && !error) ||
    Boolean(
      error?.graphQLErrors.some((graphQLError) =>
        ["NOT_FOUND", "FORBIDDEN"].includes(
          String(graphQLError.extensions?.code ?? ""),
        ),
      ),
    );

  // urql replaces `data` with undefined when a re-read fails on the network
  // or with a 5xx — it does not keep the previous answer alongside the error.
  // Handing that straight on made every transient blip look like "no details"
  // (but not `missing`), so the window fell back to the snapshot it was
  // opened with: it retitled to a since-replaced name, resynced Settings to
  // stale values, dropped the PC owner's controls, and an untouched editor
  // followed the stale name and could save it back. So the last good read is
  // kept and served while the current one has failed for any reason other
  // than the record being gone; a real NOT_FOUND / FORBIDDEN still clears it.
  // Keyed by id so a reused hook never serves another entity's record.
  const current = (data?.entity ?? null) as EntityDetails | null;
  const [lastGood, setLastGood] = useState<{
    id: string;
    details: EntityDetails;
  } | null>(null);
  // Compared by value once identity differs: a re-read that returns the same
  // record as a new object (and test doubles that build one per render) must
  // not set state on every render.
  if (
    current &&
    lastGood?.details !== current &&
    (lastGood?.id !== entityId ||
      JSON.stringify(lastGood.details) !== JSON.stringify(current))
  ) {
    setLastGood({ id: entityId, details: current });
  }
  const fallback =
    !missing && lastGood && lastGood.id === entityId ? lastGood.details : null;

  return {
    details: current ?? fallback,
    fetching,
    error,
    missing,
    refresh,
  };
}
