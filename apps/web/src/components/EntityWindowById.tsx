import { useCallback, useState } from "react";
import { useQuery } from "urql";

import { EntityDocument } from "../gql/graphql";
import { windowQueryGate } from "./WindowQueryGate";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { EntityWindow } from "./EntityWindow";
import { EmptyState } from "@campaignos/ui";

export interface EntityWindowByIdProps {
  entityId: string;
  campaignId: string;
}

// EntityWindow takes a whole EntitySummary, which the opener normally
// already has in hand. A window restored after a reload has only the id
// recovered from its `entity:{id}` key, so this fetches the entity itself —
// the same shape NoteViewWindow already uses for notes.
export function EntityWindowById({
  entityId,
  campaignId,
}: EntityWindowByIdProps) {
  const [{ data, fetching, error }, reexecute] = useQuery({
    query: EntityDocument,
    variables: { id: entityId },
  });

  // A useCallback rather than the inline arrow this used to pass: it is now
  // read by two hooks, and a fresh closure each render would re-register the
  // chrome's refresh handler on every one of them.
  const refetch = useCallback(
    () => reexecute({ requestPolicy: "network-only" }),
    [reexecute],
  );

  // Only this entity. The window it hands off to re-reads the entity's own
  // details, relationships and backlinks; this outer query is just the summary
  // that names it, so it re-reads when that row changes.
  useLiveRefresh(["ENTITY"], refetch, { id: entityId });
  useWindowChromeSync(fetching, refetch);

  // The last entity this query answered with. urql replaces `data` with
  // undefined when a re-read fails on the network or with a 5xx, so gating on
  // the current result alone swapped an already-rendered EntityWindow for
  // "Unable to load this entity." — unmounting it, and throwing away any
  // unsaved draft without the close prompt. Once something has rendered it
  // stays mounted: EntityWindow runs its own read of the same record, keeps
  // its last good copy through a transient failure, and shows "no longer
  // available" itself when the record really is gone (NOT_FOUND/FORBIDDEN).
  const [lastEntity, setLastEntity] = useState(data?.entity ?? null);
  if (
    data?.entity &&
    data.entity !== lastEntity &&
    JSON.stringify(data.entity) !== JSON.stringify(lastEntity)
  ) {
    setLastEntity(data.entity);
  }
  const entity = data?.entity ?? lastEntity;

  if (entity) {
    return <EntityWindow entity={entity} campaignId={campaignId} />;
  }

  // `&& !data`, like EventWindow and NoteViewWindow: a refetch (a save, a
  // live ENTITY ping, a reconnect) must not swap the window for the loading
  // gate. Only reached before anything has rendered.
  const gate = windowQueryGate({
    fetching: fetching && !data,
    error,
    // Past the branch above there is no entity to keep on screen.
    loaded: false,
    noun: "entity",
    errorNoun: "this entity",
  });
  if (gate) {
    return gate;
  }

  return <EmptyState>This entity is no longer available.</EmptyState>;
}
