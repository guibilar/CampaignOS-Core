import {
  cacheExchange,
  createClient,
  fetchExchange,
  subscriptionExchange,
} from "urql";
import { createClient as createWsClient } from "graphql-ws";

import { MeDocument } from "../gql/graphql";
import { accessEndedFrom, campaignAccessStore } from "./campaignAccess";
import {
  connectionStatusStore,
  onSessionRevokedClose,
} from "./connectionStatus";
import { lastGoodDataExchange } from "./lastGoodData";
import { resetAndNavigate } from "./logout";
import { redirectToSignIn, sessionExpiryExchange } from "./sessionExpiry";
import { createRetryableWebSocket, retryWaitMs } from "./wsRetry";

/**
 * The absolute fallback is for `pnpm dev` only, where vite serves the app on
 * :5173 and the API runs separately on :4000 — a relative "/graphql" would
 * resolve against the vite dev server, which proxies nothing.
 *
 * It is deliberately NOT the deployed default: every container build sets
 * VITE_API_URL, defaulting to the relative "/graphql" that apps/web/nginx.conf
 * proxies (see the ARG in apps/web/Dockerfile). Same-origin is what the rest
 * of the stack is built around — the CSP's `connect-src 'self'`, nginx's 6MB
 * body cap on /graphql, the X-Forwarded-For hop the API's rate limiter trusts,
 * and the SameSite auth cookie, which a cross-site request would not send.
 */
export const API_URL =
  import.meta.env.VITE_API_URL ?? "http://localhost:4000/graphql";

/**
 * The same endpoint, as a WebSocket URL.
 *
 * Resolved against the page rather than parsed by hand, so the relative
 * "/graphql" a deployment uses and the absolute dev URL both come out right —
 * and so the scheme follows the page's: a page served over https gets wss,
 * which is not optional (a browser refuses a plaintext ws from a secure
 * context, and the CSP would refuse it first).
 */
export function subscriptionUrl(
  apiUrl: string = API_URL,
  base: string = window.location.href,
): string {
  const url = new URL(apiUrl, base);

  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

  return url.toString();
}

/**
 * Subscriptions travel over one multiplexed WebSocket; queries and mutations
 * still go over HTTP.
 *
 * They used to share the HTTP endpoint, as SSE responses to a long-lived POST
 * — one connection per subscription. That is fine for one or two and breaks
 * badly at ten, which is what the campaign desktop opens: a browser allows six
 * connections per origin on HTTP/1.1, so past six every *other* request queues
 * behind streams that never end. Windows opened after the desktop settles hang
 * on "Loading…", and the re-read a live-update ping asks for never leaves the
 * tab. HTTP/2 multiplexes and hides it, which is why it survived — invisible
 * in a deployment behind a TLS terminator, total in local dev.
 *
 * One socket carries every subscription, so the desktop costs one connection
 * instead of ten regardless of protocol version.
 */
const wsClient = createWsClient({
  url: () => subscriptionUrl(),
  // The auth cookie rides the handshake, exactly as it rides a fetch. Nothing
  // is sent in the connection payload: a token in `connectionParams` would be
  // a second credential path to keep in step with the first, and this one is
  // already SameSite-scoped and httpOnly.
  //
  // Lazy by default, so a page with no subscriptions (the dashboard, the login
  // screen) opens no socket at all.
  retryAttempts: Infinity,
  // graphql-ws gives up for good on a list of close codes before it ever asks
  // `shouldRetry` — 4500 for any unexpected server error among them — which
  // left a tab on "Reconnecting…" until a reload. This socket re-codes those
  // so every close reaches the decision below (lib/wsRetry).
  webSocketImpl:
    typeof WebSocket === "undefined"
      ? undefined
      : createRetryableWebSocket(WebSocket),
  // Retries transient closes for as long as it takes — including 4408, which
  // the pong timeout below uses — and gives up only on closes a retry cannot
  // fix, after a few tries; the tray then offers a reload
  // (connectionStatus's `stopped` phase).
  shouldRetry: (errOrCloseEvent) =>
    connectionStatusStore.shouldRetry(errOrCloseEvent),
  // Capped exponential backoff over consecutive *failed* connections, rather
  // than graphql-ws's uncapped default over its own counter, which resets on
  // every ack — so a server that acks and then closes would be retried at the
  // shortest wait forever.
  retryWait: async () => {
    const failures = connectionStatusStore.consecutiveFailures();
    await new Promise((resolve) =>
      setTimeout(resolve, retryWaitMs(Math.max(0, failures - 1))),
    );
  },
  // Ping the server every 10s of quiet. This is the only liveness signal the
  // *page* can observe: the `ws` server pings too (websocket.ts), but those are
  // protocol control frames answered by the browser's network stack, so they
  // prove the client is alive to the server and tell this JavaScript nothing.
  //
  // A half-open socket — laptop resumed from sleep, Wi-Fi switched, NAT entry
  // expired — looks perfectly open from here. Without a ping of our own the tab
  // stays "subscribed" to a connection that will never deliver another event,
  // and the first anyone notices is a window quietly showing last hour's data.
  keepAlive: 10_000,
  // graphql-ws does NOTHING on its own when a ping goes unanswered (see the
  // option's own docs) — `on.ping`/`on.pong` below is what turns silence into a
  // close, and the close into a retry. See lib/connectionStatus.
  on: connectionStatusStore.handlers,
  // The handshake completes but the server never acks: terminate rather than
  // sit on a socket that will never carry an operation.
  connectionAckWaitTimeout: 10_000,
});

export const urqlClient = createClient({
  url: API_URL,
  /**
   * Every query re-reads on mount, showing what it has while it does.
   *
   * urql's default is cache-first, which is wrong for this app specifically:
   * DesktopBoard unmounts a minimized window's content, so minimizing a window
   * and restoring it is a full remount — and cache-first answers that remount
   * from a cache nobody refreshed. Worse, it compounds with useLiveRefresh,
   * which seeds `seenRef` at the stream's current position on mount: a change
   * that arrives while a window is rolled down is missed by the listener *and*
   * invisible to the query that replaces it. The window is then confidently
   * stale until someone presses refresh, which is the failure this whole area
   * exists to remove. The sharpest case is a character sheet, because the dice
   * pool a plugin builds from it is composed client-side — a stale sheet is not
   * a stale display, it is a wrong roll.
   *
   * Set here rather than at the ~60 call sites: nine of them already say
   * `cache-and-network` for exactly this reason and the rest are the same bug
   * waiting, so one default is both the fix and the place the reason lives.
   * Those nine are now redundant and kept as documentation.
   *
   * No flicker: urql marks a background re-read `stale`, not `fetching`, so the
   * `fetching && !data` guards in windowQueryGate do not re-open over content
   * that is already on screen.
   */
  requestPolicy: "cache-and-network",
  exchanges: [
    // Ahead of the cache so it sees every result, including cached ones.
    sessionExpiryExchange(),
    lastGoodDataExchange(),
    cacheExchange,
    fetchExchange,
    subscriptionExchange({
      forwardSubscription: (request) => ({
        subscribe: (sink) => ({
          unsubscribe: wsClient.subscribe(
            // urql types `query` as optional; graphql-ws requires it. Every
            // subscription this client forwards has one — the field is
            // optional only because the same request shape serves persisted
            // documents, which this app does not use.
            { ...request, query: request.query ?? "" },
            {
              ...sink,
              // The server ends every live channel on a campaign the reader
              // was removed from, or that was archived, with one final result
              // saying so. Reported before urql sees it, so the desktop can
              // say why it went quiet and send the reader home.
              next: (value) => {
                const ended = accessEndedFrom(value);
                if (ended) {
                  campaignAccessStore.report(ended);
                }
                sink.next(value as Parameters<typeof sink.next>[0]);
              },
              // A subscription refused for its own reasons — the per-user slot
              // cap being the one that actually happens (see
              // MAX_SUBSCRIPTIONS_PER_USER). graphql-ws treats an operation
              // error as terminal and does not retry it, so without this the
              // channel is dead until its component remounts and the only
              // evidence is a window that stopped updating.
              //
              // Reported here rather than at each of the eleven call sites,
              // because this is the single place every subscription's sink
              // passes through. The error still reaches urql exactly as before;
              // this only makes sure somebody noticed.
              error: (error) => {
                connectionStatusStore.onSubscriptionError(error);
                sink.error(error);
              },
            },
          ),
        }),
      }),
    }),
  ],
  fetchOptions: { credentials: "include" },
});

/**
 * The server closed the socket because the session it was opened with ended
 * (4403: a logout elsewhere, a password change, a ban). The reconnect carries
 * whatever cookie the browser holds now, so a *replaced* session (this tab
 * changed the password) resumes on its own — but a revoked one would leave an
 * idle desktop looking live until something happened to query. So ask: if
 * nobody is signed in any more, go to sign in, as an expired query would.
 */
onSessionRevokedClose(() => {
  void urqlClient
    .query(MeDocument, {}, { requestPolicy: "network-only" })
    .toPromise()
    .then((result) => {
      if (!result.error && result.data && result.data.me === null) {
        redirectToSignIn(window.location, resetAndNavigate);
      }
    })
    .catch(() => {
      // Offline or the API is down: the reconnect will find out, and the
      // subscriptions' own UNAUTHENTICATED answer is the second net.
    });
});
