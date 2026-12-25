import { useCallback, useState } from "react";
import type { CombinedError } from "urql";
import { useQuery, useSubscription } from "urql";

import { useReconnectRefetch } from "./useConnectionStatus";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { findCombatPlugin, KNOWN_PLUGINS } from "@campaignos/plugin-runtime";

import {
  OnPluginStateChangedDocument,
  PluginStateDocument,
} from "../gql/graphql";

const NO_RESOURCES: readonly never[] = [];

export interface CombatStateJson {
  // The encounter's serialized state, or null when no fight is running (and
  // when no plugin provides combat at all). Deliberately unparsed: each
  // consumer projects it into its own local shape, so no plugin type has to
  // cross into the host — see the type comments in CombatWindow.
  stateJson: string | null;
  fetching: boolean;
  /**
   * Set when the last read failed. `stateJson` is then the last state known,
   * so a null beside an error is "unknown", not "no fight is running".
   */
  error: CombinedError | undefined;
  refetch: () => void;
  /**
   * A new object identity every time a live event arrives, and nothing more —
   * consumers compare it by reference, never read it.
   *
   * It exists because "an event happened" and "the state changed" are not the
   * same signal. CombatWindow re-reads the *roster* on every event (a
   * participant's sheet may have moved without the encounter blob changing at
   * all), and an event the server dropped for this subscriber still arrives
   * here as a response with a null payload.
   */
  lastEvent: unknown;
}

/**
 * The campaign's combat state as it arrives on the wire, live.
 *
 * Extracted when the round clock's auto-advance needed the same state from
 * outside CombatWindow (KAN-275). What is shared is precisely the part that is
 * easy to get wrong — the two-nulls precedence below — and nothing else: the
 * JSON stays a string, so this hook knows no more about combat than the host
 * is supposed to.
 *
 * Sharing costs nothing on the wire: urql dedupes an identical query and
 * subscription across callers, so a second consumer adds no request.
 */
export function useCombatStateJson(
  campaignId: string,
  // The campaign's declared system. Combat is resolved per campaign, the
  // same way the server scopes plugin state: a core-only campaign (null) or
  // one whose system has no combat reads nothing, rather than asking for a
  // slot the server refuses to serve it.
  systemId: string | null | undefined,
): CombatStateJson {
  const combat = findCombatPlugin(KNOWN_PLUGINS, systemId);

  const [{ data: queriedState, fetching, error }, reexecute] = useQuery({
    query: PluginStateDocument,
    variables: {
      campaignId,
      pluginId: combat?.pluginId ?? "",
      key: combat?.combat.stateKey ?? "",
    },
    pause: !combat,
    requestPolicy: "cache-and-network",
  });

  // "Last write wins": once ANY live event arrives (including one carrying
  // `state: null` for "combat just ended"), it must win over the query's
  // possibly-stale cached value — a plain `??` would incorrectly fall back
  // to the old query data on a null event, since `null ?? x` evaluates to
  // `x`. Tracking "has an event arrived at all" via the reducer's return
  // value (not just its payload) avoids that.
  const [{ data: liveEvent }] = useSubscription(
    {
      query: OnPluginStateChangedDocument,
      variables: {
        campaignId,
        pluginId: combat?.pluginId ?? "",
        key: combat?.combat.stateKey ?? "",
      },
      pause: !combat,
    },
    (_previous, response) => response,
  );

  // Two different nulls, and collapsing them with `??` is wrong. A *delivered*
  // event whose `state` is null means combat ended — that null is the answer,
  // and falling back to the query would resurrect the encounter that just
  // finished. A null `pluginStateChanged` means the server dropped the event
  // for this subscriber (removed, demoted or banned mid-stream), which says
  // nothing about combat, so whatever was showing still stands.
  //
  // Which source is newer is tracked explicitly rather than "any live event
  // beats the query forever". That rule made every re-read a no-op once a
  // single event had arrived: after a reconnect the catch-up query came back
  // with the encounter as it is now, and was ignored in favour of the last
  // event from before the socket dropped — so a turn advanced while a player
  // was disconnected stayed un-advanced on their screen until the *next*
  // event. A query result now wins when it was requested after the last
  // event arrived; one requested earlier and landing later is older than the
  // event and still loses.
  // Seeded from an event already present at mount: urql shares one
  // subscription between this hook's consumers, so one that mounts mid-fight
  // starts with the latest event in hand. The mount's own read was requested
  // after that event, so its network answer still counts as newer.
  const initialPayload = liveEvent?.pluginStateChanged;
  const [order, setOrder] = useState(() => {
    const live = initialPayload ? 1 : 0;
    return { live, requestedAt: live };
  });
  const [shown, setShown] = useState<
    { from: "query" } | { from: "live"; state: string | null }
  >(
    initialPayload
      ? { from: "live", state: initialPayload.state ?? null }
      : { from: "query" },
  );
  const [seenLive, setSeenLive] = useState(liveEvent);
  // By value, not identity: a query result is a fresh object whenever its
  // caller re-renders in some setups (and in tests), and comparing identity
  // here re-set state on every render. A re-read that returns the same blob
  // as the last one carries no news either way.
  const answeredJson = queriedState?.pluginState?.state ?? null;
  const [seenQuery, setSeenQuery] = useState(answeredJson);
  // A failed read is no answer: taken as one, its missing data read as "no
  // fight is running" and a 502 mid-combat cleared the board.
  const queriedJson = error ? seenQuery : answeredJson;
  // A re-read this hook asked for, followed through to its answer. Comparing
  // values alone missed the one answer that matters most after a reconnect:
  // combat ended while the socket was down, the re-read said null, and the
  // query had said null before the fight started too — so "nothing changed"
  // and the ended fight stayed on screen. A requested read that completes is
  // news whatever it says.
  const [reread, setReread] = useState<"idle" | "requested" | "fetching">(
    "idle",
  );
  if (reread === "requested" && fetching) {
    setReread("fetching");
  }
  const rereadLanded = reread === "fetching" && !fetching;
  if (liveEvent !== seenLive) {
    setSeenLive(liveEvent);
    const payload = liveEvent?.pluginStateChanged;
    if (payload) {
      setShown({ from: "live", state: payload.state ?? null });
      setOrder((current) => ({ ...current, live: current.live + 1 }));
    }
  } else if (queriedJson !== seenQuery || rereadLanded) {
    setSeenQuery(queriedJson);
    if (rereadLanded) setReread("idle");
    if (!error && order.requestedAt === order.live) {
      setShown({ from: "query" });
    }
  }

  // Stable across renders on purpose. CombatWindow feeds this into the
  // useCallback behind its title-bar refresh, and a fresh arrow here would
  // re-register that handler on every subscription event during a fight —
  // which is the exact churn that callback's own comment exists to prevent.
  const hasCombat = combat !== null;
  const refetch = useCallback(() => {
    // Reexecuting ignores `pause`, and without combat there is no slot to read.
    if (!hasCombat) return;
    setOrder((current) => ({ ...current, requestedAt: current.live }));
    setReread("requested");
    reexecute({ requestPolicy: "network-only" });
  }, [hasCombat, reexecute]);

  // The encounter blob is replace-with-latest, so a missed event is simply an
  // old blob sitting on screen with nothing to correct it.
  useReconnectRefetch(refetch);

  // The server redacts the blob per viewer (a masked monster's numbers), so
  // this viewer's own role change re-reads it too — otherwise a demoted
  // Storyteller kept exact HP on screen until the next combat event. No
  // resources: useLiveRefresh treats the viewer's own MEMBER change as
  // relevant to everyone.
  useLiveRefresh(NO_RESOURCES, refetch);

  return {
    stateJson: shown.from === "live" ? shown.state : queriedJson,
    fetching,
    error,
    refetch,
    lastEvent: liveEvent,
  };
}
