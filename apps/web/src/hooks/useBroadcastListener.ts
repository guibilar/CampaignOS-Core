import { useEffect } from "react";
import type { AnyVariables } from "urql";
import { useSubscription } from "urql";
import type { DocumentInput } from "urql";

export interface UseBroadcastListenerArgs<Data, Variables, Payload> {
  query: DocumentInput<Data, Variables>;
  variables: Variables;
  pause?: boolean;
  // Plucks the broadcast payload out of the subscription's data shape.
  // Called during render, so it must be pure; returning null/undefined
  // means "nothing arrived yet".
  select: (data: Data) => Payload | null | undefined;
  onBroadcast: (payload: Payload) => void;
}

// The receiving half of a server push: subscribe, and run a handler once
// per arriving payload. ForceOpenEntityListener and ForceOpenEventListener
// were byte-for-byte copies of this loop, each carrying its own copy of the
// deps-suppression note below.
export function useBroadcastListener<
  Data,
  Variables extends AnyVariables,
  Payload,
>({
  query,
  variables,
  pause,
  select,
  onBroadcast,
}: UseBroadcastListenerArgs<Data, Variables, Payload>): void {
  const [{ data }] = useSubscription({ query, variables, pause });

  const payload = data ? select(data) : undefined;

  useEffect(() => {
    if (payload) {
      onBroadcast(payload);
    }
    // onBroadcast is re-created every render at the call sites (not
    // memoized) and derived entirely from campaignId/context — only a
    // genuinely new subscription payload (a new `payload` object reference,
    // per urql's useSubscription semantics — see MapsWindow's identical
    // comment) should re-trigger this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload]);
}
