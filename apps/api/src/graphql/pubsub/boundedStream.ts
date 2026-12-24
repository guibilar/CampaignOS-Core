/**
 * The per-subscriber stream both pub/sub drivers hand out.
 *
 * Each open subscription gets its own queue between the bus and the consumer.
 * The consumer pulls one event at a time and, on the WebSocket path, waits for
 * each frame to be written before pulling the next, so a client that stops
 * reading (a half-open phone socket, a deliberately stalled reader) leaves
 * events piling up here. Unbounded, that is memory without limit; bounded the
 * way graphql-yoga's own pub/sub bounds it, it is worse — its repeater throws
 * an overflow error from inside the publisher's EventTarget dispatch, which
 * Node re-throws as an uncaught exception and the whole API process exits.
 *
 * So the queue is bounded here, and overflowing it is the subscriber's
 * problem, never the publisher's: `push` never throws. Once a subscriber falls
 * more than `maxQueued` events behind, its queue is dropped and its next pull
 * rejects with `SubscriberOverflowError`. The WebSocket transport answers a
 * source that throws by closing that one socket with 1013 "Try Again Later"
 * (see websocket.ts `closeForRetry`), which the browser retries — and a
 * reconnect is already the client's cue to re-read everything it may have
 * missed. One stalled client resyncs; nobody else notices.
 *
 * `return()`/`throw()` settle a parked `next()` at once, which an
 * `async function*` cannot do (its `return()` queues behind the pending
 * await); see subscriptionStream.ts.
 */

/** The error a stream that fell too far behind ends with. */
export class SubscriberOverflowError extends Error {
  constructor(key: string, maxQueued: number) {
    super(
      `Subscriber on "${key}" fell more than ${maxQueued} events behind; ` +
        `ending the stream so the client reconnects and resyncs.`,
    );
    this.name = "SubscriberOverflowError";
  }
}

export interface BoundedStreamOptions<Raw, Item> {
  /** For log lines and the overflow error. */
  key: string;
  maxQueued: number;
  /** Called on the first `next()`, with the function that enqueues events. */
  register: (push: (raw: Raw) => void) => void;
  /** Called once when the stream ends, if `register` ran. */
  unregister: (push: (raw: Raw) => void) => void;
  /**
   * Turns a queued event into what the consumer receives. Returning null
   * drops the event (a row deleted between publish and receive); throwing
   * drops it too and is logged, rather than ending the stream.
   */
  decode: (raw: Raw) => Item | null | Promise<Item | null>;
}

export function createBoundedStream<Raw, Item>(
  options: BoundedStreamOptions<Raw, Item>,
): AsyncIterator<Item> {
  const { key, maxQueued, register, unregister, decode } = options;
  const queue: Raw[] = [];
  let waiting: (() => void) | null = null;
  let started = false;
  let done = false;
  let overflowed = false;
  // Serializes next() calls: pull() owns the single `waiting` slot.
  let tail: Promise<unknown> = Promise.resolve();

  const wake = () => {
    const resolve = waiting;
    waiting = null;
    resolve?.();
  };

  const finish = () => {
    if (done) {
      return;
    }
    done = true;
    queue.length = 0;
    if (started) {
      unregister(push);
    }
    // Unblocks a parked pull() so the consumer sees the iteration end rather
    // than hanging on a promise nobody will settle.
    wake();
  };

  // Never throws: it runs inside the publisher's call stack.
  function push(raw: Raw): void {
    if (done || overflowed) {
      return;
    }

    if (queue.length >= maxQueued) {
      overflowed = true;
      queue.length = 0;
      console.error(
        `[pubsub] slow consumer on "${key}": more than ${maxQueued} events ` +
          `queued; ending its stream so the client reconnects and resyncs.`,
      );
      wake();
      return;
    }

    queue.push(raw);
    wake();
  }

  const pull = async (): Promise<IteratorResult<Item>> => {
    while (!done) {
      if (overflowed) {
        finish();
        throw new SubscriberOverflowError(key, maxQueued);
      }

      if (queue.length === 0) {
        await new Promise<void>((resolve) => {
          waiting = resolve;
        });
        continue;
      }

      let item: Item | null;
      try {
        item = await decode(queue.shift() as Raw);
      } catch (error) {
        console.error(`[pubsub] dropped an undecodable "${key}" event`, error);
        continue;
      }

      if (item !== null && !done) {
        return { done: false, value: item };
      }
    }

    return { done: true, value: undefined };
  };

  return {
    next() {
      if (done) {
        return Promise.resolve({ done: true, value: undefined });
      }

      if (!started) {
        started = true;
        register(push);
      }

      const result = tail.then(pull);
      tail = result.catch(() => undefined);

      return result;
    },
    return() {
      finish();
      return Promise.resolve({ done: true, value: undefined });
    },
    throw(error: unknown) {
      finish();
      return Promise.reject(error);
    },
  };
}

/**
 * Delivers one event to every listener without letting any of them throw
 * into the publisher. A publish runs after its mutation has committed, inside
 * the request that made it; a throw here would fail a write that succeeded
 * (and, in an event-dispatch context, take the process down).
 */
export function deliverToAll<Raw>(
  listeners: Iterable<(raw: Raw) => void>,
  raw: Raw,
  key: string,
): void {
  // Copied first: a listener may unregister itself (or another) mid-loop.
  for (const listener of [...listeners]) {
    try {
      listener(raw);
    } catch (error) {
      console.error(`[pubsub] a listener on "${key}" threw`, error);
    }
  }
}
