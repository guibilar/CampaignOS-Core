import { GraphQLError } from "graphql";

import { MAX_SUBSCRIPTIONS_PER_USER } from "../config/env";
import { wrapStream, type SubscriptionStream } from "./subscriptionStream";

/**
 * Per-user cap on concurrent open GraphQL subscriptions.
 *
 * A subscription is a single long-lived request: its context, its pub/sub
 * listener and its connection slot all live for as long as the client stays
 * connected (see graphql/subscriptionAuth.ts on the connect-time snapshot).
 * The per-request rate limits (graphql/rateLimit.ts) throttle how *fast* a
 * client can open things; none of them bounds how *many* streams stay open,
 * so one account could open thousands and exhaust connection slots / memory.
 * This module bounds that: `tryAcquire` before a stream starts, `release`
 * when it ends — including the teardown path graphql-yoga triggers when a
 * client disconnects, which is the whole correctness challenge here.
 *
 * Process-wide and in-memory. Nothing here is persisted — a process restart
 * drops every open connection anyway, which zeroes the true count.
 *
 * With PUBSUB_DRIVER=postgres and several API instances behind a load
 * balancer this counter becomes per instance, so a user can hold
 * MAX_SUBSCRIPTIONS_PER_USER streams *on each*. Accepted rather than moved to
 * shared storage: the cap is a self-DoS guard (its whole blast radius is the
 * same user's own further subscriptions — see acquireSubscriptionSlot), not a
 * security boundary, and N x 60 open streams per account is still bounded.
 * Sharing it would put a database round trip on every stream open and close
 * to tighten a number that was already a round guess.
 */

// Live count of open subscriptions per userId. An entry is deleted when it
// drops to zero so the map doesn't grow without bound as users come and go.
const openCounts = new Map<string, number>();

/**
 * Reserve one subscription slot for `userId`. Returns false (reserving
 * nothing) when the user is already at the cap. A true result MUST be paired
 * with exactly one later `release(userId)`.
 */
export function tryAcquire(userId: string): boolean {
  const current = openCounts.get(userId) ?? 0;

  if (current >= MAX_SUBSCRIPTIONS_PER_USER) {
    return false;
  }

  openCounts.set(userId, current + 1);
  return true;
}

/**
 * Free one previously-acquired slot for `userId`. Idempotent-safe against
 * underflow: never drops below zero, and deletes the key at zero.
 */
export function release(userId: string): void {
  const current = openCounts.get(userId) ?? 0;

  if (current <= 1) {
    openCounts.delete(userId);
    return;
  }

  openCounts.set(userId, current - 1);
}

/** Current open-subscription count for a user. Exposed for tests. */
export function openSubscriptionCount(userId: string): number {
  return openCounts.get(userId) ?? 0;
}

/**
 * Teardown sets the transport has already run. A cleanup added to one of
 * these afterwards runs immediately instead of waiting for a teardown that
 * already happened — see `addSubscriptionCleanup`.
 */
const drainedCleanups = new WeakSet<Set<() => void>>();

/**
 * Runs every cleanup in `cleanups` and marks the set drained, so anything
 * registered on it later runs at once. A throwing cleanup must not stop the
 * ones after it: these hand back bounded resources. Returns how many ran.
 */
export function drainSubscriptionCleanups(cleanups: Set<() => void>): number {
  drainedCleanups.add(cleanups);

  let ran = 0;
  for (const cleanup of [...cleanups]) {
    cleanups.delete(cleanup);
    try {
      cleanup();
      ran += 1;
    } catch {
      // Nothing to report to: the reader this belonged to is already gone.
    }
  }

  return ran;
}

/**
 * Adds a teardown for the transport to run when the operation ends — or runs
 * it now, if the transport already ended it.
 *
 * The second case is a real race, not a defensive one. The transport
 * registers this set before the subscribe resolver runs, and the resolver
 * awaits a membership lookup before it takes a slot. A socket that closes
 * during that await drains the set while it is still empty; the slot taken a
 * moment later used to be registered on a set nobody would ever drain again,
 * and leaked until the process restarted.
 */
export function addSubscriptionCleanup(
  cleanups: Set<() => void>,
  cleanup: () => void,
): void {
  if (drainedCleanups.has(cleanups)) {
    cleanup();
    return;
  }

  cleanups.add(cleanup);
}

/**
 * Acquire a slot for `userId` and return `source` wrapped so the slot is
 * released exactly once when the stream ends — on normal completion, on
 * error, on the reader's `return()`, or when the transport tears the
 * operation down.
 *
 * The slot is acquired eagerly here (before the stream is returned, and
 * before it is pulled) so that hitting the cap rejects the `subscribe()`
 * call synchronously with a clear TOO_MANY_REQUESTS error, instead of
 * handing back a stream that silently never yields.
 */
export interface SubscriptionLifetime {
  /**
   * Teardowns the transport runs when it ends this operation — the client
   * unsubscribing, or the connection going away.
   *
   * The reader's own `return()` does reach the wrapper below (it is a
   * hand-written iterator, not a generator, precisely so that it can), but
   * the transport is the only layer that is sure to learn the reader has
   * gone: a browser that simply disappears sends no Complete. So both paths
   * end the stream, and whichever comes first wins. See graphql/websocket.ts.
   */
  subscriptionCleanups: Set<() => void>;
}

export function acquireSubscriptionSlot<T>(
  context: SubscriptionLifetime,
  userId: string,
  source: AsyncIterable<T>,
): SubscriptionStream<T> {
  if (!tryAcquire(userId)) {
    // TOO_MANY_REQUESTS rather than a generic error so a client can tell
    // "you already have too many streams open, close one" apart from a bad
    // input. No retryAfterMs: the fix is closing an existing subscription,
    // not waiting a fixed interval, so RateLimitError (which requires one)
    // is the wrong shape — a direct GraphQLError with the same code is not.
    throw new GraphQLError(
      `Too many concurrent subscriptions (max ${MAX_SUBSCRIPTIONS_PER_USER}). ` +
        `Close an existing subscription before opening another.`,
      { extensions: { code: "TOO_MANY_REQUESTS" } },
    );
  }

  // Ending the stream releases the slot exactly once, whichever path ends
  // it: the source finishing, the reader's return(), or the transport's
  // cleanup. Releasing twice would hand back a slot this subscription never
  // held — and the counter is per user, so that is somebody else's slot.
  const stream = wrapStream(source, { onEnd: () => release(userId) });

  // The transport's cleanup returns the stream, which also returns the
  // pub/sub iterator underneath — so a reader that walks away takes its
  // channel listener with it, not just its slot. (A generator wrapper could
  // not do that: parked on an `await`, its return() never reached the
  // source, and a quiet channel kept the dead listener — and its per-event
  // membership lookup — until the next event, or forever.)
  //
  // Registered before the stream is ever pulled, so a connection that dies
  // between here and the first `next()` still gives the slot back; and run
  // at once if the transport already tore this operation down.
  addSubscriptionCleanup(context.subscriptionCleanups, () => {
    void stream.return().catch(() => {});
  });

  return stream;
}
