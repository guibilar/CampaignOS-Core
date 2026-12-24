/**
 * Which subscription-socket closes are worth retrying, and how fast.
 *
 * graphql-ws's client decides some of this for us before `shouldRetry` is ever
 * asked: a close with 4500, 4400, 4401, 4406, 4409, 4429, 4004, 4005 or most
 * 1xxx codes is thrown straight past it, and the client never reconnects again
 * — the tray sat on "Reconnecting…" until someone reloaded. Several of those
 * are not permanent at all: 4500 is any unexpected server error (a database
 * blip), 4409/4429 a protocol race on a flaky network, 1011 an upstream proxy
 * hiccup. So the socket below hides the fatal codes from the client's own
 * check, and the decision moves here, where it can tell the transient ones
 * from the genuinely permanent ones — and stop hammering on the latter.
 */

/**
 * The 1xxx codes graphql-ws does *not* treat as fatal; every other code in
 * 1000–1999 it does. Mirrors `isFatalInternalCloseCode` in graphql-ws.
 */
const NON_FATAL_1XXX = new Set([1000, 1001, 1005, 1006, 1012, 1013, 1014]);

/** The 4xxx codes graphql-ws's client throws past `shouldRetry`. */
const FATAL_4XXX = new Set([4500, 4005, 4400, 4004, 4401, 4406, 4409, 4429]);

export function isFatalForGraphqlWs(code: number): boolean {
  if (code >= 1000 && code <= 1999) {
    return !NON_FATAL_1XXX.has(code);
  }
  return FATAL_4XXX.has(code);
}

/**
 * Closes a retry cannot fix: the two ends disagree about the protocol itself
 * (a stale tab against a redeployed server, a proxy mangling frames), or the
 * client keeps sending something the server refuses. Retried a few times —
 * a deploy can resolve a mismatch — and then given up on.
 */
const PERMANENT = new Set([
  1002, // protocol error
  1003, // unsupported data
  1007, // invalid frame payload
  1009, // message too big — this client sent it, and will again
  1010, // mandatory extension
  4004, // bad response — we could not parse the server
  4400, // bad request — the server could not parse us
  4406, // subprotocol not acceptable
]);

export function isPermanentClose(code: number): boolean {
  return PERMANENT.has(code);
}

/** How many tries a permanent-looking close gets before live updates stop. */
export const PERMANENT_RETRY_LIMIT = 3;

/**
 * The code a fatal close is re-presented to graphql-ws under: any private-use
 * code its client does not recognise, so the close reaches `shouldRetry`. The
 * real code travels alongside as `originalCode`.
 */
export const RETRYABLE_STAND_IN_CODE = 4000;

export interface CloseLike {
  code: number;
  reason: string;
  wasClean?: boolean;
  /** Set when the close was re-coded; the code the server actually sent. */
  originalCode?: number;
}

/** The code a close actually carried, whether or not it was re-coded. */
export function closeCodeOf(event: unknown): number | null {
  if (typeof event !== "object" || event === null || !("code" in event)) {
    return null;
  }
  const { code, originalCode } = event as CloseLike;
  return typeof originalCode === "number"
    ? originalCode
    : typeof code === "number"
      ? code
      : null;
}

/** A close event graphql-ws's client will hand to `shouldRetry`. */
export function asRetryableClose(event: CloseLike): CloseLike {
  if (!isFatalForGraphqlWs(event.code)) {
    return event;
  }
  return {
    code: RETRYABLE_STAND_IN_CODE,
    reason: event.reason,
    wasClean: event.wasClean,
    originalCode: event.code,
  };
}

function findAccessor(
  prototype: object | null,
  name: string,
): PropertyDescriptor | undefined {
  for (let p = prototype; p; p = Object.getPrototypeOf(p)) {
    const descriptor = Object.getOwnPropertyDescriptor(p, name);
    if (descriptor) return descriptor;
  }
  return undefined;
}

type WebSocketConstructor = new (
  url: string | URL,
  protocols?: string | string[],
) => WebSocket;

/**
 * A WebSocket whose `onclose` handler sees fatal codes re-coded as retryable.
 * Only `onclose` is wrapped, because that is the one handler graphql-ws's
 * client reads a close code from.
 */
export function createRetryableWebSocket<T extends WebSocketConstructor>(
  Base: T,
): T {
  // A subclass, so graphql-ws's `isWebSocket` check (the static readyState
  // constants) and `instanceof` both still hold.
  class RetryableWebSocket extends (Base as WebSocketConstructor) {}

  // The accessor is defined on the prototype rather than declared in the
  // class: the DOM typings declare `onclose` as a data property, which a class
  // may not override with an accessor.
  const handlers = new WeakMap<object, ((event: CloseEvent) => void) | null>();
  const inherited = findAccessor(Base.prototype, "onclose");

  Object.defineProperty(RetryableWebSocket.prototype, "onclose", {
    configurable: true,
    get(this: WebSocket) {
      return handlers.get(this) ?? null;
    },
    set(this: WebSocket, handler: ((event: CloseEvent) => void) | null) {
      handlers.set(this, handler);
      inherited?.set?.call(
        this,
        handler
          ? (event: CloseEvent) =>
              handler(asRetryableClose(event) as unknown as CloseEvent)
          : null,
      );
    },
  });

  return RetryableWebSocket as unknown as T;
}

/** Longest wait between two reconnection attempts. */
export const MAX_RETRY_WAIT_MS = 15_000;

/**
 * Exponential backoff with jitter, capped. graphql-ws's default is uncapped
 * (2^n seconds), which after a long outage left a tab waiting many minutes
 * for its next try even though the server had long since come back. The
 * jitter spreads a whole table's reconnections after a restart.
 */
export function retryWaitMs(
  retries: number,
  // Jitter, not a dice roll: the restriction on Math.random is about rolls
  // bypassing the shared log, which a reconnect delay has nothing to do with.
  // eslint-disable-next-line no-restricted-properties
  random: () => number = Math.random,
): number {
  const base = Math.min(2 ** retries * 1_000, MAX_RETRY_WAIT_MS);
  return base + Math.floor(300 + random() * 1_200);
}
