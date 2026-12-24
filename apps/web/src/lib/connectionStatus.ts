import {
  closeCodeOf,
  isPermanentClose,
  PERMANENT_RETRY_LIMIT,
} from "./wsRetry";

/**
 * Whether the subscription socket is actually carrying events, and how many
 * times it has come back from the dead.
 *
 * The transport already reconnects on its own (`retryAttempts: Infinity` in
 * urqlClient.ts). What it does not do is tell anyone. Two things need to know:
 *
 *   - The user, so a dead socket is visible as a dead socket rather than as
 *     data that mysteriously stopped moving. See ConnectionStatusPill.
 *   - Every open window, because the pub/sub has no replay: whatever was
 *     published while we were away is gone, and the only honest recovery is to
 *     re-read. `resumes` is that signal — see LiveUpdatesContext and
 *     useReconnectRefetch.
 *
 * A module store read through `useSyncExternalStore`, not a React context. The
 * ws client it wraps is already a module singleton created at import time, so a
 * provider would add a mount point without adding a source of truth — and
 * `LiveDesktop` (CampaignDesktopPage) sits above every campaign provider, so
 * there is no existing tree to hang it on. The factory is exported separately
 * from the singleton so tests can drive one without touching the real socket.
 */

/** The parts of a WebSocket this module touches. graphql-ws types it `unknown`. */
interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code: number, reason: string): void;
}

const WS_OPEN = 1;

/**
 * Consecutive failed connections after which the tray stops saying
 * "Reconnecting…" and says live updates have stopped, with a Reload button.
 *
 * The client keeps trying in the background (a transient outage that outlasts
 * this still recovers on its own), but by now — roughly a minute of capped
 * backoff — the honest message is that nothing is arriving and a reload is
 * the quickest way back, not that a wait will fix it.
 */
const STOPPED_AFTER_FAILURES = 6;

/**
 * How long a connection must stay up before it counts as a recovery.
 *
 * Without this, a server that acks and then immediately closes (an operation
 * that crashes on every subscribe) would reset the failure count on every
 * cycle, and the client would reconnect at its shortest backoff forever.
 */
const STABLE_CONNECTION_MS = 10_000;

/** The revoked-session close; see SESSION_REVOKED_CLOSE_CODE in the API. */
export const SESSION_REVOKED_CLOSE = 4403;

/** A clean close the client itself made (the last subscription went away). */
const NORMAL_CLOSURE = 1000;

/**
 * How long to wait for a Pong before declaring the socket dead.
 *
 * Paired with `keepAlive` in urqlClient.ts: the client pings every 10s of quiet,
 * so a genuinely broken path is noticed within ~15s. Short enough that a player
 * whose laptop just woke is not reading stale numbers for a minute; long enough
 * that a slow phone on a train does not close a working connection.
 */
const PONG_WAIT_MS = 5_000;

/**
 * How long after a reconnection to ask every surface to re-read once more.
 *
 * `connected` fires before the client has even re-sent its Subscribe frames,
 * and on the server each subscription's listener only attaches after its
 * context, membership check and first pull. The catch-up queries run over
 * HTTP in parallel, so an event published after a re-read but before its
 * listener attached was in neither — lost until the next change (chat: until
 * the next wake). A second, delayed re-read closes that window; by then every
 * listener is long attached. Bounded: one extra re-read per reconnection.
 */
const SETTLE_REREAD_MS = 1_500;

/** 4408, the code graphql-ws's own documentation uses for this. */
const CLOSE_REQUEST_TIMEOUT = 4408;

export type ConnectionPhase =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline"
  /**
   * The socket is fine; a subscription on it was refused and will not retry.
   * In practice this is the per-user slot cap — see MAX_SUBSCRIPTIONS_PER_USER
   * in the API. Distinguished from the others because the remedy is different:
   * nothing is going to reconnect, so the honest thing is to say some updates
   * are not arriving rather than to imply a wait will fix it.
   */
  | "degraded"
  /**
   * The socket has failed too many times in a row, or failed in a way a retry
   * cannot fix (see lib/wsRetry). Live updates are not arriving and the tray
   * offers a reload instead of an endless "Reconnecting…".
   */
  | "stopped";

export interface ConnectionStatus {
  phase: ConnectionPhase;
  /**
   * Incremented once per *re*-connection, never on the first.
   *
   * The count rather than a boolean or a timestamp, for the same reason
   * LiveUpdatesContext counts changes rather than handing over the latest one: a
   * consumer compares it against what it last acted on, so two reconnections in
   * one React batch cannot collapse into one refetch decision.
   */
  resumes: number;
}

export interface ConnectionStatusStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ConnectionStatus;
  /** Wired straight into the ws client's `on` map; see urqlClient.ts. */
  handlers: {
    connecting(isRetry: boolean): void;
    connected(socket: unknown, payload: unknown, wasRetry: boolean): void;
    ping(received: boolean): void;
    pong(received: boolean): void;
    closed(event?: unknown): void;
    error(): void;
  };
  /**
   * graphql-ws's `shouldRetry`: whether to try again after this close. Every
   * close reaches it, including the codes graphql-ws would otherwise give up on
   * outright (urqlClient's socket re-codes those; see lib/wsRetry).
   */
  shouldRetry(errOrCloseEvent: unknown): boolean;
  /** Failed connections since the last stable one; drives the retry wait. */
  consecutiveFailures(): number;
  /** A subscription operation was refused; see the `degraded` phase. */
  onSubscriptionError(error: unknown): void;
  /**
   * Ask the server to prove the connection is alive, right now.
   *
   * For the moments the browser hands us a hint that the network may have moved
   * under us — a tab becoming visible, `online` firing, a page restored from the
   * back/forward cache. Deliberately a *probe* and not a refresh trigger: a
   * hidden tab's socket usually stays up, so treating every alt-tab as a
   * reconnection would have every open window re-read for nothing. If the socket
   * really is dead this shortens the discovery from one keepAlive interval to
   * one pong timeout; if it is alive, it costs two frames.
   */
  probe(): void;
  /** Reports the browser's own offline signal. */
  setOnline(online: boolean): void;
}

export function createConnectionStatusStore(
  options: {
    pongWaitMs?: number;
    settleRereadMs?: number;
    stoppedAfterFailures?: number;
    stableConnectionMs?: number;
    now?: () => number;
    /**
     * Called when the server closed the socket because the session it was
     * opened with is no longer valid (4403) — so the app can check whether
     * the reader is still signed in at all, and send them to sign in if not.
     */
    onSessionRevoked?: () => void;
  } = {},
): ConnectionStatusStore {
  const pongWaitMs = options.pongWaitMs ?? PONG_WAIT_MS;
  const settleRereadMs = options.settleRereadMs ?? SETTLE_REREAD_MS;
  const stoppedAfter = options.stoppedAfterFailures ?? STOPPED_AFTER_FAILURES;
  const stableMs = options.stableConnectionMs ?? STABLE_CONNECTION_MS;
  const now = options.now ?? Date.now;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let gaveUp = false;
  let connectedAt: number | null = null;

  function stopped(): boolean {
    return gaveUp || failures >= stoppedAfter;
  }

  let status: ConnectionStatus = { phase: "connecting", resumes: 0 };
  let socket: SocketLike | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;
  let online = true;
  const listeners = new Set<() => void>();

  function emit(next: ConnectionStatus): void {
    // Identity is the subscription contract for useSyncExternalStore: returning
    // a fresh object for an unchanged state would re-render every consumer on
    // every keepAlive tick.
    if (next.phase === status.phase && next.resumes === status.resumes) {
      return;
    }

    status = next;
    for (const listener of listeners) {
      listener();
    }
  }

  function clearPongTimer(): void {
    if (pongTimer !== null) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
  }

  function armPongTimer(): void {
    // One outstanding probe at a time. A second arm would leak the first timer
    // and close a socket that a later pong had already vouched for.
    if (pongTimer !== null) {
      return;
    }

    pongTimer = setTimeout(() => {
      pongTimer = null;

      // Closing is the whole point: the client only retries on a close, so
      // without this a half-open socket stays "connected" forever and every
      // subscription on it is silently deaf. 4408 is not a code graphql-ws
      // gives up on, and `shouldRetry` below retries it.
      if (socket && socket.readyState === WS_OPEN) {
        socket.close(CLOSE_REQUEST_TIMEOUT, "Request Timeout");
      }
    }, pongWaitMs);
  }

  /**
   * Whether a GraphQL error is the subscription-slot refusal.
   *
   * Read structurally rather than by message text: the code is the part of the
   * error the API commits to (graphql/subscriptionLimit.ts sets it deliberately,
   * so a client can tell "close a window" apart from "you sent nonsense"), and
   * the wording is not.
   */
  function isTooManyRequests(error: unknown): boolean {
    if (typeof error !== "object" || error === null) {
      return false;
    }

    const graphQLErrors = (error as { graphQLErrors?: unknown }).graphQLErrors;
    const candidates = Array.isArray(graphQLErrors)
      ? graphQLErrors
      : Array.isArray(error)
        ? error
        : [error];

    return candidates.some((candidate) => {
      const extensions = (candidate as { extensions?: { code?: unknown } })
        ?.extensions;

      return extensions?.code === "TOO_MANY_REQUESTS";
    });
  }

  function clearSettleTimer(): void {
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
  }

  /** Down, but expected back — distinct from `offline`, which is the OS saying no. */
  function lost(): void {
    socket = null;
    clearPongTimer();
    // The next reconnection schedules its own; this one's re-read would only
    // land on a socket that is already gone.
    clearSettleTimer();
    emit({
      ...status,
      phase: !online ? "offline" : stopped() ? "stopped" : "reconnecting",
    });
  }

  return {
    subscribe(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot() {
      return status;
    },

    handlers: {
      connecting(isRetry) {
        emit({
          ...status,
          phase: !isRetry
            ? "connecting"
            : stopped()
              ? "stopped"
              : "reconnecting",
        });
      },

      connected(nextSocket, _payload, wasRetry) {
        socket = nextSocket as SocketLike;
        clearPongTimer();
        connectedAt = now();
        gaveUp = false;

        // `wasRetry` is graphql-ws's own "this connection came from a retry"
        // flag, which is exactly the question. Note what it excludes: the client
        // is lazy, so a socket that closed because the last subscription went
        // away and reopened when a new one arrived is NOT a retry — and nothing
        // was missed in that gap, because nobody was listening.
        // Unconditionally "connected", which also clears `degraded`: a fresh
        // connection re-acquires its slots, so a refusal from the previous one
        // says nothing about this one.
        emit({
          phase: "connected",
          resumes: status.resumes + (wasRetry ? 1 : 0),
        });

        if (wasRetry) {
          clearSettleTimer();
          settleTimer = setTimeout(() => {
            settleTimer = null;

            if (status.phase === "connected") {
              emit({ ...status, resumes: status.resumes + 1 });
            }
          }, settleRereadMs);
        }
      },

      ping(received) {
        // `received: false` means we sent it, so a pong is now owed.
        if (!received) {
          armPongTimer();
        }
      },

      pong(received) {
        if (received) {
          clearPongTimer();
        }
      },

      closed(event) {
        const code = closeCodeOf(event);

        // A connection that stayed up long enough was a success, whatever
        // ended it; one that dropped straight after its ack was not.
        if (connectedAt !== null && now() - connectedAt >= stableMs) {
          failures = 0;
        }
        connectedAt = null;

        // The client's own lazy close is not a failure: nobody was listening.
        if (code !== NORMAL_CLOSURE) {
          failures += 1;
        }

        lost();

        if (code === SESSION_REVOKED_CLOSE) {
          options.onSessionRevoked?.();
        }
      },
      // The close that follows every error is what gets counted.
      error: lost,
    },

    shouldRetry(errOrCloseEvent) {
      const code = closeCodeOf(errOrCloseEvent);

      if (
        code !== null &&
        isPermanentClose(code) &&
        failures >= PERMANENT_RETRY_LIMIT
      ) {
        gaveUp = true;
        emit({ ...status, phase: online ? "stopped" : "offline" });
        return false;
      }

      return true;
    },

    consecutiveFailures() {
      return failures;
    },

    onSubscriptionError(error) {
      // Only the refusals that will not resolve themselves. A transient error
      // on a socket that is about to reconnect is already covered by `lost`,
      // and reporting it here would leave the pill stuck on a state nothing
      // clears.
      if (!isTooManyRequests(error)) {
        return;
      }

      emit({ ...status, phase: "degraded" });
    },

    probe() {
      if (!socket || socket.readyState !== WS_OPEN) {
        // Already closed: the client is retrying, and `connecting`/`connected`
        // will report it. Nothing to prove.
        return;
      }

      // The graphql-ws Ping message on the wire. Sent directly rather than
      // through the client because the client offers no "ping now" — its own
      // ping is the keepAlive timer, which is what we are trying to pre-empt.
      // The reply arrives as an ordinary `pong` event, so the timer below is
      // cleared by the same handler that clears a keepAlive ping's.
      socket.send(JSON.stringify({ type: "ping" }));
      armPongTimer();
    },

    setOnline(nextOnline) {
      online = nextOnline;

      if (!nextOnline) {
        emit({ ...status, phase: "offline" });
      } else if (status.phase === "offline") {
        // The browser's offline signal does not close a WebSocket: a short
        // Wi-Fi blip (or DevTools' offline toggle) commonly leaves the socket
        // open the whole time, still delivering. Going to "reconnecting" then
        // waited for a `connected` that never comes — the tray said
        // "Reconnecting…" indefinitely over a live, working connection. With
        // the socket still open, report it as connected; the probe the
        // `online` handler sends straight after this re-proves it, and a
        // socket that died while offline fails that probe and takes the
        // normal close -> reconnect -> re-read path.
        emit({
          ...status,
          phase:
            socket && socket.readyState === WS_OPEN
              ? "connected"
              : stopped()
                ? "stopped"
                : "reconnecting",
        });
      }
    },
  };
}

/**
 * Wired by urqlClient (which owns the session check), set once at import time
 * there. A late-bound callback rather than an import, because urqlClient
 * imports this module.
 */
let sessionRevokedHandler: (() => void) | null = null;

export function onSessionRevokedClose(handler: () => void): void {
  sessionRevokedHandler = handler;
}

/** The store the real socket reports into. */
export const connectionStatusStore = createConnectionStatusStore({
  onSessionRevoked: () => sessionRevokedHandler?.(),
});
