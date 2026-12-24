import { useEffect, useRef, useSyncExternalStore } from "react";

import { connectionStatusStore } from "../lib/connectionStatus";
import type { ConnectionStatus } from "../lib/connectionStatus";

/**
 * React's view of lib/connectionStatus — the subscription socket's health, and
 * the `resumes` counter every live surface re-reads on.
 */
export function useConnectionStatus(): ConnectionStatus {
  return useSyncExternalStore(
    connectionStatusStore.subscribe,
    connectionStatusStore.getSnapshot,
    connectionStatusStore.getSnapshot,
  );
}

/**
 * Watches the browser's own hints that the network may have moved, and asks the
 * socket to prove itself when one arrives.
 *
 * Mounted once, by CampaignDesktopPage — the only place a live socket is
 * expected. Deliberately does NOT count as a reconnection: see
 * ConnectionStatusStore.probe for why an alt-tab must not make every open window
 * re-read.
 *
 * `pageshow` with `persisted` is the back/forward cache, which restores a whole
 * page — including a socket the browser froze — with no other event to say so.
 */
export function useConnectionWatch(): void {
  useEffect(() => {
    function probe(): void {
      connectionStatusStore.probe();
    }

    function onVisible(): void {
      if (document.visibilityState === "visible") {
        probe();
      }
    }

    function onOnline(): void {
      connectionStatusStore.setOnline(true);
      probe();
    }

    function onOffline(): void {
      connectionStatusStore.setOnline(false);
    }

    function onPageShow(event: PageTransitionEvent): void {
      if (event.persisted) {
        probe();
      }
    }

    // Seeded rather than assumed: a tab restored while the machine is offline
    // would otherwise report "reconnecting" until the next transition.
    connectionStatusStore.setOnline(navigator.onLine);

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
}

/**
 * Re-reads when the socket comes back, and only then.
 *
 * For the surfaces that carry their own rows on their own channel — dice,
 * timers, the soundscape, combat. Each already has a `network-only` refetch for
 * its titlebar refresh button; this hands that same function the one cue it was
 * missing. The ping-wire surfaces need nothing here: LiveUpdatesContext folds
 * `resumes` into the stream they already watch.
 *
 * Seeded with the current count, like useLiveRefresh's `seenRef`: a hook mounted
 * after a reconnection has just read, and must not read again for a gap that
 * closed before it existed.
 */
export function useReconnectRefetch(refetch: () => void): void {
  const { resumes } = useConnectionStatus();
  const seenRef = useRef(resumes);

  // `refetch` stays in the dependency list even though several call sites pass
  // an inline arrow that is a new function every render. The counter guard is
  // what makes that safe: the effect re-runs, sees it has already acted on this
  // `resumes`, and returns without calling anything.
  useEffect(() => {
    if (resumes === seenRef.current) {
      return;
    }

    seenRef.current = resumes;
    refetch();
  }, [resumes, refetch]);
}
