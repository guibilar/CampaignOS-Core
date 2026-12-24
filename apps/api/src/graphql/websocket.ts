import type { Server } from "node:http";
import { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { WebSocketServer } from "ws";
import type { Context, SubscribePayload } from "graphql-ws";
import { useServer, type Extra } from "graphql-ws/use/ws";
import { GraphQLError, type ExecutionArgs } from "graphql";

import { WEB_ORIGIN } from "../config/env";
import { clientIpFrom } from "./clientIp";
import type { GraphQLContext } from "./context";
import { yoga } from "./server";
import { pubSub } from "./pubsub";
import {
  campaignAccessEndedResult,
  listenForRevocations,
  LiveOperationRegistry,
  operationCampaignIds,
} from "./liveOperations";
import {
  isSubscriptionCredentialValid,
  onSubscriptionSessionRevoked,
} from "./subscriptionAuth";
import {
  addSubscriptionCleanup,
  drainSubscriptionCleanups,
} from "./subscriptionLimit";
import { createStreamController, wrapStream } from "./subscriptionStream";

/**
 * Subscriptions over one multiplexed WebSocket, instead of one HTTP stream
 * each.
 *
 * The transport was SSE over the same POST endpoint as queries — simple, and
 * it worked until the campaign desktop grew its tenth channel. A browser will
 * hold at most six connections per origin on HTTP/1.1, and every SSE
 * subscription occupies one for as long as it is open. Past six, the desktop
 * is not merely slower: every *subsequent* request — the query behind a window
 * someone just opened, the re-read a `campaignDataChanged` ping asks for —
 * queues behind streams that never end. Measured against a dev stack with ten
 * subscriptions live, a plain `fetch` from the page never completed at all.
 *
 * HTTP/2 hides this (a deployment behind a TLS terminator multiplexes, and
 * production negotiates h2), which is exactly why it survived: it is invisible
 * where the app is deployed and total where it is developed. One WebSocket
 * carrying every subscription removes the cliff on both — ten connections
 * become one, on any protocol version.
 *
 * The GraphQL half is unchanged. Same schema, same resolvers, same
 * per-subscriber `resolve` checks, same subscription-slot cap; only the pipe
 * differs.
 */

/**
 * envelop's `execute`/`subscribe` for one operation, carried on `rootValue`
 * because that is the only channel graphql-ws leaves open between `onSubscribe`
 * and the calls below. Typed here rather than cast at each use: graphql-ws
 * declares `rootValue` as `unknown`, and this is the one place that knows what
 * was actually put there.
 */
type Enveloped = ReturnType<typeof yoga.getEnveloped>;

interface EnvelopedRoot {
  execute: Enveloped["execute"];
  subscribe: Enveloped["subscribe"];
  /** Lets the server end this operation on its own (see liveOperations.ts). */
  controller: ReturnType<typeof createStreamController<unknown>>;
  /** Closes the socket with TRY_AGAIN_CLOSE_CODE after an unexpected failure. */
  retryLater: (error: unknown) => void;
}

function envelopedRoot(args: { rootValue?: unknown }): EnvelopedRoot {
  return args.rootValue as EnvelopedRoot;
}

/**
 * Per-connection teardowns, keyed by the operation id the client gave.
 *
 * This is the half of the subscription lifetime that only the transport can
 * be sure of: a browser that simply goes away sends no Complete, so nothing
 * inside GraphQL learns that the reader has gone. Before this, every
 * disconnected client kept its subscription slots and its channel
 * subscriptions for the life of the process. See subscriptionLimit.ts and
 * subscriptionStream.ts, which make the teardown reach the pub/sub listener.
 *
 * A WeakMap keyed by the graphql-ws connection context, so a connection that
 * ends without either hook firing is still collectable.
 */
const teardowns = new WeakMap<object, Map<string, Set<() => void>>>();

/** Whether this connection already has teardowns registered against it. */
export function hasTeardowns(connection: object): boolean {
  return teardowns.has(connection);
}

// Connections whose socket already carries the close listener. Separate from
// `teardowns` on purpose: that map forgets a connection whenever its last
// operation completes, so "has teardowns" turns false again while the socket
// is still open and the listener still attached — and the next subscription
// would attach another one.
const closeWatched = new WeakSet<object>();

/** True exactly once per connection: the caller should attach the listener. */
export function claimCloseListener(connection: object): boolean {
  if (closeWatched.has(connection)) {
    return false;
  }

  closeWatched.add(connection);
  return true;
}

// Connections whose socket has closed. An operation registered against one of
// these is torn down on the spot: its teardown would otherwise wait for a
// close that has already happened. graphql-ws keeps running an onSubscribe it
// was in the middle of when the socket closed, so this is reachable whenever
// a page reloads or a network drops while its subscriptions are opening.
const closedConnections = new WeakSet<object>();

/** Records that a connection's socket closed and tears down everything on it. */
export function markConnectionClosed(connection: object): number {
  closedConnections.add(connection);
  return runTeardowns(connection);
}

export function rememberTeardown(
  connection: object,
  id: string,
  cleanups: Set<() => void>,
): void {
  if (closedConnections.has(connection)) {
    drainSubscriptionCleanups(cleanups);
    return;
  }

  let byOperation = teardowns.get(connection);

  if (!byOperation) {
    byOperation = new Map();
    teardowns.set(connection, byOperation);
  }

  // An id reused while its first registration is still live — Subscribe X,
  // Complete X while its onSubscribe is still awaiting, Subscribe X again —
  // used to overwrite the first set, which then never drained, not even on
  // socket close: its subscription slot and pub/sub listener stayed held
  // until an event on a quiet channel happened to fail to send. The earlier
  // registration is finished with by now, so its teardowns run here.
  const previous = byOperation.get(id);
  if (previous && previous !== cleanups) {
    drainSubscriptionCleanups(previous);
  }

  byOperation.set(id, cleanups);
}

/**
 * Runs and forgets the teardowns for one operation, or for every operation on
 * the connection when `id` is omitted.
 *
 * A throwing cleanup must not stop the ones after it: these hand back
 * bounded resources, and a half-completed teardown is the leak this exists to
 * close.
 */
export function runTeardowns(connection: object, id?: string): number {
  const byOperation = teardowns.get(connection);

  if (!byOperation) {
    return 0;
  }

  const entries =
    id === undefined
      ? [...byOperation.entries()]
      : byOperation.has(id)
        ? ([[id, byOperation.get(id)!]] as [string, Set<() => void>][])
        : [];

  let ran = 0;

  for (const [operationId, cleanups] of entries) {
    // Drained rather than iterated, so a cleanup the subscribe resolver adds
    // after this point — it awaits a membership lookup before it takes its
    // slot — runs at once instead of being registered on a set nobody will
    // run again. See addSubscriptionCleanup.
    ran += drainSubscriptionCleanups(cleanups);

    byOperation.delete(operationId);
  }

  if (byOperation.size === 0) {
    teardowns.delete(connection);
  }

  return ran;
}

/**
 * Whether one subscription event is a drop rather than a delivery: no errors,
 * and every root field resolved to null.
 *
 * Every subscription field in the schema is nullable for one reason — its
 * `resolve` returns null to withhold an event from a subscriber who may not
 * see it (a whisper they are not party to, a Storyteller-only message, a
 * hidden timer, a roll in a PRIVATE session they did not attend, a member
 * removed since the stream opened). graphql-js cannot skip an event from
 * inside `resolve`, so without this the transport sent `{ field: null }` for
 * each of those, and the frame itself was the leak: a Storyteller learned
 * exactly when two players whispered, a Player counted the Storyteller's
 * asides — the same oracle the chat feed's refill loop exists to deny, just
 * arriving on the live socket instead of through `hasMore`.
 */
export function isWithheldEvent(result: unknown): boolean {
  if (typeof result !== "object" || result === null) {
    return false;
  }

  const { data, errors } = result as {
    data?: Record<string, unknown> | null;
    errors?: readonly unknown[];
  };

  if (errors && errors.length > 0) {
    return false;
  }

  if (typeof data !== "object" || data === null) {
    return false;
  }

  const values = Object.values(data);

  return values.length > 0 && values.every((value) => value === null);
}

/**
 * Drops withheld events from a subscription's result stream (see
 * isWithheldEvent). Built on wrapStream so the client's Complete — and the
 * socket's close — still reach the pub/sub iterator underneath.
 */
export function dropWithheldEvents<T>(
  result: AsyncIterable<T> | T,
): AsyncIterable<T> | T {
  if (
    typeof result !== "object" ||
    result === null ||
    typeof (result as AsyncIterable<T>)[Symbol.asyncIterator] !== "function"
  ) {
    return result;
  }

  return wrapStream(result as AsyncIterable<T>, {
    select: (event) => (isWithheldEvent(event) ? undefined : event),
  });
}

/** The path subscriptions connect on — the same one queries POST to. */
const GRAPHQL_PATH = "/graphql";

/**
 * How often to ping an idle socket, and how long a client then has to answer.
 *
 * A subscription is idle whenever nothing is happening at the table, which is
 * most of a session, so this is what separates a quiet campaign from a client
 * that closed its laptop. It also bounds how long a departed client keeps its
 * subscription slots: those are freed by the socket's `close` (see below), and
 * a half-open socket produces no close until this fires.
 */
const KEEPALIVE_MS = 12_000;

/**
 * A WebSocket handshake is not subject to CORS. The browser sends it with the
 * page's `Origin` and no preflight, so the `cors` allowlist that guards every
 * other request on this server does not apply here — this check is what stands
 * in for it.
 *
 * The auth cookie is `SameSite=Strict`, so a cross-site handshake would arrive
 * unauthenticated anyway and every resolver behind it would refuse. This is
 * the second lock on that door, and it is the one that closes the connection
 * rather than letting it open and answer null to everything.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  allowed: string = WEB_ORIGIN,
): boolean {
  // A missing Origin is a non-browser client (a CLI, a test harness). Those
  // authenticate with an API token rather than a cookie, and nothing about
  // them is confused-deputy-shaped: there is no ambient credential for a
  // third party to borrow.
  if (origin === undefined) {
    return true;
  }

  return origin === allowed;
}

export function isGraphqlUpgrade(url: string | undefined): boolean {
  if (!url) {
    return false;
  }

  // Compared against the path alone: `/graphql?foo=1` is the same endpoint,
  // and `/graphqlx` is not.
  const path = url.split("?")[0];

  return path === GRAPHQL_PATH;
}

/**
 * Builds the initial context a subscription's `createContext` sees.
 *
 * `createContext` reads the credential off a Fetch `Request` and the client IP
 * off the Node request, so the handshake has to be presented as both. The
 * WHATWG `Request` is a view over the same headers — including the cookie the
 * browser sent with the upgrade — rather than a second source of truth.
 *
 * The `ServerResponse` is real but goes nowhere: `setAuthCookie` and
 * `clearAuthCookie` write to it, and neither is reachable from a subscription
 * (they belong to login, logout and the password flows). A stub that threw
 * would be a sharper statement of that, but it would also turn a future
 * mistake into a dropped connection instead of a header nobody reads.
 */
export function initialContextFor(req: IncomingMessage): {
  req: IncomingMessage;
  res: ServerResponse;
  request: Request;
} {
  const host = req.headers.host ?? "localhost";
  const request = new Request(`http://${host}${req.url ?? GRAPHQL_PATH}`, {
    method: "POST",
    headers: Object.entries(req.headers).flatMap(([name, value]) => {
      if (value === undefined) {
        return [];
      }

      return [[name, Array.isArray(value) ? value.join(", ") : value]] as [
        string,
        string,
      ][];
    }),
  });

  return { req, res: new ServerResponse(req), request };
}

/**
 * Attaches the subscription server to the HTTP server queries already use, so
 * both live on one port and one path.
 *
 * `noServer` rather than handing `ws` the server: the upgrade is intercepted
 * here so the path and origin can be checked before a socket is accepted, and
 * so an upgrade for anything else is refused rather than silently adopted.
 */
/**
 * 1012 "Service Restart": a standard, non-fatal close the browser's
 * graphql-ws client retries (urqlClient's `shouldRetry` retries everything),
 * and its retry wait spreads the reconnects out.
 */
export const RESYNC_CLOSE_CODE = 1012;

/**
 * 4403 "Forbidden" for a subscription whose credential stopped being valid
 * while the socket was open. Chosen because graphql-ws's client retries it —
 * its own comment is "might grant access after retry", which is exactly the
 * case — whereas 4401 "Unauthorized" is in its fatal list and would end live
 * updates on that tab for good. The retry's handshake carries the browser's
 * current cookie, so a replaced session resumes and a revoked one is refused
 * at subscribe.
 */
export const SESSION_REVOKED_CLOSE_CODE = 4403;

/**
 * 1013 "Try Again Later", for a failure on the server that a retry may well
 * not repeat: a database blip while building a subscription's context, a
 * pub/sub payload that failed to re-load.
 *
 * Those used to escape into graphql-ws, which answers a throwing message
 * handler by closing with 4500 "Internal Server Error" — one of the codes its
 * client treats as fatal and never retries, so one transient error ended live
 * updates on that tab until a reload. 1013 is in the client's non-fatal list,
 * so it reconnects with backoff and resubscribes everything.
 */
export const TRY_AGAIN_CLOSE_CODE = 1013;

/** The opaque error an operation gets alongside a TRY_AGAIN close. */
function temporarilyUnavailable(): GraphQLError {
  return new GraphQLError("Live updates are temporarily unavailable.", {
    extensions: { code: "SERVICE_UNAVAILABLE" },
  });
}

/**
 * Closes a socket for a transient server failure. Idempotent: the first
 * failure on a socket closes it; later ones on the same socket find it
 * already closing.
 */
export function closeForRetry(
  socket: {
    readyState: number;
    CLOSING: number;
    close(code: number, reason: string): void;
  },
  error: unknown,
): void {
  if (socket.readyState >= socket.CLOSING) {
    return;
  }
  console.error(
    "[websocket] transient failure on a subscription; asking the client to reconnect",
    error,
  );
  socket.close(TRY_AGAIN_CLOSE_CODE, "Try again later");
}

/** Whether a result is a stream rather than a single ExecutionResult. */
function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
      "function"
  );
}

/**
 * Sends every connected client away to reconnect, after the pub/sub reports
 * a gap in what it heard (see PubSub.onResync).
 *
 * The socket stays up through a server-side LISTEN outage, so nothing on the
 * client side ever learned it had missed events — chat stayed a sentence
 * short, timers and dice stale, with no trigger to catch up. A reconnect is
 * already the client's cue for every catch-up it has (connectionStatus counts
 * it, LiveUpdatesContext turns it into a re-read for every window,
 * useReconnectRefetch and chat's gap queries run on it), so closing the
 * sockets reuses all of that rather than inventing a second signal.
 */
export function closeSocketsForResync(
  clients: Iterable<{ close(code: number, reason: string): void }>,
): number {
  let closed = 0;
  for (const client of clients) {
    client.close(RESYNC_CLOSE_CODE, "Live updates resumed; resync");
    closed += 1;
  }
  return closed;
}

/**
 * The largest single WebSocket message accepted. ws's own default is 100 MiB,
 * buffered and JSON-parsed (and its query `parse`d) before any guard runs, on
 * a socket that needs no credential to open — so one unauthenticated client
 * could hand the process 100 MB at a time, sidestepping the 16 MB body cap the
 * HTTP path enforces. A graphql-ws message is a `connection_init` or a
 * `subscribe` naming one subscription document; 64 KiB is far beyond any the
 * app sends. A larger frame closes the socket with 1009 "Message Too Big".
 */
export const MAX_WS_PAYLOAD_BYTES = 64 * 1024;

/**
 * Open WebSocket connections allowed per client address (rate-limit key, so
 * an IPv6 /64 counts as one). A campaign tab holds one socket; this leaves
 * room for many tabs and several people behind one NAT while bounding how many
 * sockets — each with its own buffers and keepalive timer — a single source
 * can pin open.
 */
export const MAX_WS_CONNECTIONS_PER_IP = 50;

/** Counts open connections per key; release is idempotent per acquisition. */
export class ConnectionCounter {
  private readonly open = new Map<string, number>();

  constructor(private readonly limit: number) {}

  /** Returns a release function, or null when `key` is at its limit. */
  tryAcquire(key: string): (() => void) | null {
    const current = this.open.get(key) ?? 0;
    if (current >= this.limit) {
      return null;
    }
    this.open.set(key, current + 1);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.open.get(key) ?? 1) - 1;
      if (remaining <= 0) {
        this.open.delete(key);
      } else {
        this.open.set(key, remaining);
      }
    };
  }

  count(key: string): number {
    return this.open.get(key) ?? 0;
  }
}

/**
 * Subscribe frames allowed per socket: a burst of SUBSCRIBE_BURST, refilled at
 * SUBSCRIBE_REFILL_PER_SECOND. A campaign desktop opens about a dozen
 * subscriptions at once and re-opens them on reconnect (a new socket, so a
 * fresh bucket); nothing legitimate sends a steady stream of subscribes on one
 * socket. The burst sits above the per-user slot cap (60), so a client opening
 * its whole allowance at once meets the clearer slot-cap refusal first. Without a cap, each frame — up to MAX_WS_PAYLOAD_BYTES — bought a
 * parse and a validation, across MAX_WS_CONNECTIONS_PER_IP sockets per
 * address.
 */
export const SUBSCRIBE_BURST = 120;
export const SUBSCRIBE_REFILL_PER_SECOND = 20;

/** A token bucket; `take()` reports whether one more frame is allowed. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  take(): boolean {
    const now = this.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.last) / 1000) * this.refillPerSecond,
    );
    this.last = now;
    if (this.tokens < 1) {
      return false;
    }
    this.tokens -= 1;
    return true;
  }
}

const subscribeBuckets = new WeakMap<object, TokenBucket>();

/** Whether this connection may open one more operation right now. */
export function allowSubscribe(connection: object): boolean {
  let bucket = subscribeBuckets.get(connection);
  if (!bucket) {
    bucket = new TokenBucket(SUBSCRIBE_BURST, SUBSCRIBE_REFILL_PER_SECOND);
    subscribeBuckets.set(connection, bucket);
  }
  return bucket.take();
}

/**
 * The error a rate-limited subscribe gets. An operation error rather than a
 * close: graphql-ws treats 4429 as fatal, and closing would also end the
 * socket's other, well-behaved operations.
 */
function tooManySubscribes(): GraphQLError {
  return new GraphQLError("Too many subscriptions opened too quickly.", {
    extensions: { code: "RATE_LIMITED" },
  });
}

/** The graphql-ws `onSubscribe` hook's arguments, as used here. */
type SubscribeHookArgs = [
  Context<Record<string, unknown> | undefined, Extra>,
  string,
  SubscribePayload,
];

/**
 * Builds one operation's execution arguments and registers its lifetime:
 * teardowns, the session-revoked close, and its entry in `liveOperations`.
 */
async function prepareOperation(
  ctx: SubscribeHookArgs[0],
  id: SubscribeHookArgs[1],
  params: SubscribeHookArgs[2],
  retryLater: (error: unknown) => void,
): Promise<ExecutionArgs | readonly GraphQLError[]> {
  const req = ctx.extra.request;
  const { schema, execute, subscribe, contextFactory, parse, validate } =
    yoga.getEnveloped({
      ...initialContextFor(req),
      params,
    });

  // Parsed and validated before the context is built: a subscribe frame that
  // fails validation used to pay for createContext's user lookup first, so a
  // stream of invalid frames was a stream of database reads.
  const document = parse(params.query);
  const errors = validate(schema, document);

  if (errors.length > 0) {
    return errors;
  }

  const contextValue = (await contextFactory()) as GraphQLContext;

  // The handle the server uses to end this operation on its own: a member
  // removed or a campaign archived (liveOperations.ts), or a source that threw
  // (retryLater, then parked until the socket's close returns it).
  const controller = createStreamController<unknown>({
    onSourceError: retryLater,
  });
  const rootValue: EnvelopedRoot = {
    execute,
    subscribe,
    controller,
    retryLater,
  };

  const args: ExecutionArgs = {
    schema,
    operationName: params.operationName,
    document,
    variableValues: params.variables,
    contextValue,
    rootValue,
  };

  // Registered before execution, so a connection that drops between the
  // subscribe and the first event still gives its slot back.
  // Keyed on `ctx.extra` — the { socket, request } pair graphql-ws
  // creates once per connection — rather than on the hook's own `ctx`,
  // which is not the same object from one hook to the next.
  const connection = ctx.extra;

  // The close listener is the load-bearing part, and it is attached to
  // the socket rather than taken from a graphql-ws hook because it is
  // the only signal that reliably arrives: `onClose` did not fire at all
  // for a browser that simply went away, which is precisely the case
  // this has to survive. Attached once per connection, on the first
  // subscription to register against it.
  if (claimCloseListener(connection)) {
    ctx.extra.socket.once("close", () => {
      markConnectionClosed(connection);
    });
  }

  // The socket can have closed during the awaits above, before the
  // listener was attached — and then its "close" has already fired.
  if (ctx.extra.socket.readyState >= ctx.extra.socket.CLOSING) {
    markConnectionClosed(connection);
  }

  rememberTeardown(connection, id, contextValue.subscriptionCleanups);

  // A credential that died mid-stream (a password change elsewhere, a
  // ban, an expired session) closes the socket rather than leaving it
  // open and answering nothing — see subscriptionAuth.
  const closeRevoked = () => {
    ctx.extra.socket.close(
      SESSION_REVOKED_CLOSE_CODE,
      "Session changed; reconnect",
    );
  };
  onSubscriptionSessionRevoked(contextValue, closeRevoked);

  const userId = contextValue.currentUserId;
  if (userId) {
    const unregister = liveOperations.add({
      userId,
      campaignIds: operationCampaignIds(
        args.document,
        params.operationName,
        params.variables,
      ),
      connection,
      credentialValid: () => isSubscriptionCredentialValid(contextValue),
      isMember: async (campaignId) =>
        (await contextValue.campaignMemberService.getMembership(
          campaignId,
          userId,
        )) !== null,
      closeForRevokedSession: closeRevoked,
      end: (campaignId, reason) => {
        controller.end(campaignAccessEndedResult(campaignId, reason));
      },
    });
    // Drained with the operation's other teardowns — or at once, if the
    // socket already closed.
    addSubscriptionCleanup(contextValue.subscriptionCleanups, unregister);
  }

  return args;
}

/**
 * Every live operation on this instance, indexed for immediate revocation —
 * see liveOperations.ts. Exported for tests.
 */
export const liveOperations = new LiveOperationRegistry();

export function attachSubscriptionServer(
  server: Server,
  connections: ConnectionCounter = new ConnectionCounter(
    MAX_WS_CONNECTIONS_PER_IP,
  ),
): WebSocketServer {
  const wsServer = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  const stopResync = pubSub.onResync(() => {
    const closed = closeSocketsForResync(wsServer.clients);
    if (closed > 0) {
      console.warn(
        `[pubsub] listener recovered after a gap; asked ${closed} client(s) to reconnect and resync.`,
      );
    }
  });
  wsServer.on("close", stopResync);

  // Revocations published by any instance (logout elsewhere, a ban, a member
  // removed, a campaign archived) act on this instance's sockets at once.
  const stopRevocations = listenForRevocations(pubSub, liveOperations);
  wsServer.on("close", stopRevocations);

  server.on("upgrade", (req: IncomingMessage, socket: Socket, head: Buffer) => {
    if (!isGraphqlUpgrade(req.url)) {
      socket.destroy();

      return;
    }

    const origin = req.headers.origin;

    const originValue = Array.isArray(origin) ? origin[0] : origin;

    if (!isAllowedOrigin(originValue)) {
      // Say which origin was refused and which one is configured.
      //
      // Without this the failure is invisible in the only way that matters:
      // queries keep working (they are CORS-checked separately and the browser
      // sends them happily), while every subscription is refused — so the app
      // looks alive and simply never updates, which is indistinguishable from
      // the server not publishing. The usual cause is mundane and costs an
      // afternoon to find: opening http://127.0.0.1:5173 when WEB_ORIGIN says
      // http://localhost:5173, or the other way round. They are the same
      // machine and not the same origin.
      console.warn(
        `Refused a subscription handshake from origin ${
          originValue ?? "<none>"
        }; WEB_ORIGIN is ${WEB_ORIGIN}. Queries are unaffected, so this looks ` +
          `like live updates silently not working. Open the app on the exact ` +
          `origin WEB_ORIGIN names.`,
      );

      // Refused before the handshake completes, so the client sees a failed
      // connection rather than an open one that answers nothing.
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();

      return;
    }

    const release = connections.tryAcquire(clientIpFrom(req));
    if (!release) {
      socket.write("HTTP/1.1 429 Too Many Requests\r\n\r\n");
      socket.destroy();

      return;
    }
    // The raw socket closes on every path out — a refused handshake (which
    // never reaches the callback below) as well as a WebSocket that later
    // closes — so the slot is released exactly there.
    socket.once("close", release);

    wsServer.handleUpgrade(req, socket, head, (ws) => {
      wsServer.emit("connection", ws, req);
    });
  });

  useServer(
    {
      // Every operation is executed through yoga's own envelop instance, which
      // is what keeps this path honest: the schema, the plugins, the error
      // masking, the validation rules and `createContext` are the same objects
      // serving queries over HTTP. A second, hand-assembled execution here is
      // how a WebSocket transport quietly ends up with a different security
      // posture from the endpoint beside it.
      //
      // Both are wrapped so an unexpected throw becomes a retryable close
      // (TRY_AGAIN_CLOSE_CODE) instead of reaching graphql-ws, which would
      // close with its fatal 4500.
      execute: async (args) => {
        const root = envelopedRoot(args);
        try {
          return await root.execute(args as ExecutionArgs);
        } catch (error) {
          root.retryLater(error);
          return { errors: [temporarilyUnavailable()] };
        }
      },
      subscribe: async (args) => {
        const root = envelopedRoot(args);
        let result: Awaited<ReturnType<Enveloped["subscribe"]>>;
        try {
          result = await root.subscribe(args as ExecutionArgs);
        } catch (error) {
          root.retryLater(error);
          return { errors: [temporarilyUnavailable()] };
        }
        const filtered = dropWithheldEvents(result);
        return (
          isAsyncIterable(filtered) ? root.controller.wrap(filtered) : filtered
        ) as Awaited<ReturnType<Enveloped["subscribe"]>>;
      },
      onSubscribe: async (ctx, id, params) => {
        const socket = ctx.extra.socket;
        const retryLater = (error: unknown) => closeForRetry(socket, error);

        if (!allowSubscribe(ctx.extra)) {
          return [tooManySubscribes()];
        }

        try {
          return await prepareOperation(ctx, id, params, retryLater);
        } catch (error) {
          // A query that does not parse is the client's mistake, and answered
          // as one — on that operation only.
          if (error instanceof GraphQLError) {
            return [error];
          }
          // Anything else (createContext's database reads, most likely) is
          // ours and probably transient: close retryably, so the client
          // reconnects and resubscribes, rather than letting graphql-ws close
          // with its fatal 4500. The operation error below is never sent —
          // the socket is already closing.
          retryLater(error);
          return [temporarilyUnavailable()];
        }
      },

      // A clean unsubscribe, while the connection stays up — one window
      // closed, say. The socket's close listener covers the rest. graphql-ws
      // also calls the stream's return(), which now reaches the pub/sub
      // iterator directly (see subscriptionStream.ts); this is the second,
      // idempotent path for the case where its loop is still waiting.
      onComplete: (ctx, id) => {
        runTeardowns(ctx.extra, id);
      },
    },
    wsServer,
    // Ping every connected socket this often, and terminate one that does not
    // pong. Spelled out rather than left to graphql-ws's identical default,
    // because the asymmetry it creates is worth stating: these are WebSocket
    // *control frames*, answered by the browser's network stack without the page
    // ever running a line of JavaScript. So this proves a client is alive to the
    // server — which is what reclaims its subscription slots — and proves
    // nothing to the client about the server. The page needs a ping of its own;
    // see `keepAlive` in apps/web/src/lib/urqlClient.ts.
    KEEPALIVE_MS,
  );

  return wsServer;
}
