import { useCallback, useSyncExternalStore } from "react";

// Which live session a writer has said their rolls go to, when more than one
// is IN_PROGRESS (see resolveRollSession). Shared by every surface that rolls —
// the Dice Rolls composer, a character sheet, the Combat window — because the
// choice is "which scene am I running right now", not a per-surface setting.
// In memory and per tab: a reload asks again, which is the safe direction.
const choices = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRollSessionChoice(
  campaignId: string,
): [string | null, (sessionId: string | null) => void] {
  const chosen = useSyncExternalStore(
    subscribe,
    () => choices.get(campaignId) ?? null,
    () => null,
  );
  const choose = useCallback(
    (sessionId: string | null) => {
      if (sessionId) {
        choices.set(campaignId, sessionId);
      } else {
        choices.delete(campaignId);
      }
      for (const listener of listeners) {
        listener();
      }
    },
    [campaignId],
  );
  return [chosen, choose];
}

// Tests only: forget every choice between cases.
export function resetRollSessionChoices(): void {
  choices.clear();
}
