import { afterEach, describe, expect, it } from "vitest";
import { MAX_SUBSCRIPTIONS_PER_USER } from "../config/env";
import {
  acquireSubscriptionSlot,
  addSubscriptionCleanup,
  drainSubscriptionCleanups,
  openSubscriptionCount,
  release,
  tryAcquire,
} from "./subscriptionLimit";

/**
 * A stand-in for the slice of GraphQLContext the wrapper registers its
 * teardown on. A fresh one per call, like the real thing: one context per
 * operation, so one set per subscription.
 */
function lifetime() {
  return { subscriptionCleanups: new Set<() => void>() };
}

// The counter is process-wide module state, so each test drains whatever it
// acquired back to zero to stay independent of the others.
afterEach(() => {
  for (const userId of ["user-1", "user-2"]) {
    while (openSubscriptionCount(userId) > 0) {
      release(userId);
    }
  }
});

/**
 * A hand-rolled async iterable that yields the given values and records
 * whether its `return()` (early teardown) was ever invoked — lets a test
 * assert the wrapper delegates teardown through to the source, not just to
 * its own counter.
 */
function trackedSource<T>(values: T[]): {
  source: AsyncIterable<T>;
  returned: () => boolean;
} {
  let returnedCalled = false;

  const source: AsyncIterable<T> = {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      let i = 0;
      return {
        next(): Promise<IteratorResult<T>> {
          if (i < values.length) {
            return Promise.resolve({ value: values[i++], done: false });
          }
          return Promise.resolve({ value: undefined, done: true });
        },
        return(): Promise<IteratorResult<T>> {
          returnedCalled = true;
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };

  return { source, returned: () => returnedCalled };
}

describe("subscriptionLimit counter", () => {
  it("acquires up to the cap, then refuses", () => {
    for (let i = 0; i < MAX_SUBSCRIPTIONS_PER_USER; i++) {
      expect(tryAcquire("user-1")).toBe(true);
    }

    expect(openSubscriptionCount("user-1")).toBe(MAX_SUBSCRIPTIONS_PER_USER);
    // One past the cap is refused, and refusing reserves nothing.
    expect(tryAcquire("user-1")).toBe(false);
    expect(openSubscriptionCount("user-1")).toBe(MAX_SUBSCRIPTIONS_PER_USER);
  });

  it("releasing a slot lets the next acquire succeed again", () => {
    for (let i = 0; i < MAX_SUBSCRIPTIONS_PER_USER; i++) {
      tryAcquire("user-1");
    }
    expect(tryAcquire("user-1")).toBe(false);

    release("user-1");
    expect(openSubscriptionCount("user-1")).toBe(
      MAX_SUBSCRIPTIONS_PER_USER - 1,
    );
    expect(tryAcquire("user-1")).toBe(true);
  });

  it("keeps per-user counts independent", () => {
    for (let i = 0; i < MAX_SUBSCRIPTIONS_PER_USER; i++) {
      tryAcquire("user-1");
    }

    // user-1 at cap must not affect a different user.
    expect(tryAcquire("user-1")).toBe(false);
    expect(tryAcquire("user-2")).toBe(true);
  });

  it("release never underflows below zero", () => {
    release("user-1");
    release("user-1");
    expect(openSubscriptionCount("user-1")).toBe(0);
    // Still fully usable afterwards.
    expect(tryAcquire("user-1")).toBe(true);
    expect(openSubscriptionCount("user-1")).toBe(1);
  });
});

describe("acquireSubscriptionSlot wrapper", () => {
  it("throws TOO_MANY_REQUESTS at the cap without wrapping anything", () => {
    for (let i = 0; i < MAX_SUBSCRIPTIONS_PER_USER; i++) {
      tryAcquire("user-1");
    }

    const { source } = trackedSource([1, 2, 3]);
    let thrown: unknown;
    try {
      acquireSubscriptionSlot(lifetime(), "user-1", source);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ extensions: { code: "TOO_MANY_REQUESTS" } });
    // A rejected acquire must not have consumed an extra slot.
    expect(openSubscriptionCount("user-1")).toBe(MAX_SUBSCRIPTIONS_PER_USER);
  });

  it("acquires a slot when it wraps and holds it while iterating", async () => {
    const { source } = trackedSource([1, 2]);
    const wrapped = acquireSubscriptionSlot(lifetime(), "user-1", source);

    // Slot is taken eagerly, before the first pull.
    expect(openSubscriptionCount("user-1")).toBe(1);

    const first = await wrapped.next();
    expect(first).toEqual({ value: 1, done: false });
    // Still held mid-stream.
    expect(openSubscriptionCount("user-1")).toBe(1);
  });

  it("releases the slot on normal completion", async () => {
    const { source } = trackedSource([1, 2]);
    const wrapped = acquireSubscriptionSlot(lifetime(), "user-1", source);

    const received: number[] = [];
    for await (const value of wrapped) {
      received.push(value);
    }

    expect(received).toEqual([1, 2]);
    // Drained to done -> the stream's end released the slot.
    expect(openSubscriptionCount("user-1")).toBe(0);
  });

  it("releases the slot on early .return() (client disconnect / break)", async () => {
    const { source, returned } = trackedSource([1, 2, 3, 4, 5]);
    const wrapped = acquireSubscriptionSlot(lifetime(), "user-1", source);

    // Break out after the first value — this is what a for-await `break`
    // (and, in production, yoga tearing the stream down on SSE disconnect)
    // does: it calls the iterator's `.return()`.
    for await (const value of wrapped) {
      expect(value).toBe(1);
      break;
    }

    // `.return()` freed the slot, and the teardown was delegated through to
    // the underlying source too.
    expect(openSubscriptionCount("user-1")).toBe(0);
    expect(returned()).toBe(true);
  });

  it("releases the slot when the source throws mid-stream", async () => {
    async function* throwing(): AsyncGenerator<number> {
      yield 1;
      throw new Error("boom");
    }

    const wrapped = acquireSubscriptionSlot(lifetime(), "user-1", throwing());

    await expect(
      (async () => {
        for await (const value of wrapped) {
          void value; // consume until it throws
        }
      })(),
    ).rejects.toThrow("boom");

    expect(openSubscriptionCount("user-1")).toBe(0);
  });

  it("releases the slot on an explicit iterator .return() before completion", async () => {
    const { source } = trackedSource([1, 2, 3]);
    const wrapped = acquireSubscriptionSlot(lifetime(), "user-1", source);

    await wrapped.next();
    expect(openSubscriptionCount("user-1")).toBe(1);

    // graphql-yoga calls this directly on disconnect rather than going
    // through a for-await loop.
    await wrapped.return(undefined as never);
    expect(openSubscriptionCount("user-1")).toBe(0);
  });
});

/**
 * The case that actually leaked, and the reason the teardown is registered
 * where it is.
 *
 * A subscription spends its life parked on `await source.next()`, waiting for
 * an event on a channel that may be quiet for hours. An async generator
 * suspended on an `await` cannot be resumed by `.return()` — the completion
 * queues behind an await that never settles — so nothing inside GraphQL can
 * make its `finally` run. Only the transport learns the reader has gone.
 */
describe("acquireSubscriptionSlot teardown", () => {
  // Never yields, never settles: the shape of a live subscription on a quiet
  // channel.
  const quietChannel = {
    [Symbol.asyncIterator]: () => ({
      next: () => new Promise<IteratorResult<unknown>>(() => {}),
    }),
  };

  it("gives the slot back while the generator is still parked", async () => {
    const context = lifetime();
    const wrapped = acquireSubscriptionSlot(context, "user-1", quietChannel);

    // Park it, exactly where a real subscription waits.
    void wrapped.next();
    await Promise.resolve();
    expect(openSubscriptionCount("user-1")).toBe(1);

    // The reader disconnects. This is the transport speaking.
    for (const cleanup of context.subscriptionCleanups) {
      cleanup();
    }

    expect(openSubscriptionCount("user-1")).toBe(0);
  });

  it("registers the teardown before the stream is ever read", () => {
    // A connection can die between subscribing and the first event; the slot
    // has to come back from that too.
    const context = lifetime();
    acquireSubscriptionSlot(context, "user-1", quietChannel);

    expect(context.subscriptionCleanups.size).toBe(1);

    for (const cleanup of context.subscriptionCleanups) {
      cleanup();
    }

    expect(openSubscriptionCount("user-1")).toBe(0);
  });

  it("hands back exactly one slot when both paths fire", async () => {
    // A clean unsubscribe ends the stream AND runs the transport's
    // cleanup. Releasing twice would return a slot this subscription never
    // held — and the counter is per user, so that is somebody else's.
    tryAcquire("user-1");
    expect(openSubscriptionCount("user-1")).toBe(1);

    const context = lifetime();
    const wrapped = acquireSubscriptionSlot(
      context,
      "user-1",
      (async function* () {
        yield 1;
      })(),
    );
    expect(openSubscriptionCount("user-1")).toBe(2);

    for await (const _ of wrapped) {
      void _;
    }
    for (const cleanup of context.subscriptionCleanups) {
      cleanup();
    }

    // The pre-existing slot is untouched.
    expect(openSubscriptionCount("user-1")).toBe(1);
  });
});

/**
 * A source parked on a quiet channel whose `return()` settles the pending
 * `next()` — the contract both pub/sub drivers' iterators keep. Records the
 * return so a test can tell the teardown reached the listener, not just the
 * slot counter.
 */
function parkedSource() {
  let returned = false;
  let settle: ((result: IteratorResult<number>) => void) | null = null;

  const source: AsyncIterable<number> = {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<number>>((resolve) => {
          settle = resolve;
        }),
      return: () => {
        returned = true;
        settle?.({ done: true, value: undefined });
        return Promise.resolve({ done: true, value: undefined });
      },
    }),
  };

  return { source, returned: () => returned };
}

describe("acquireSubscriptionSlot reaches the source on teardown", () => {
  it("returns the pub/sub iterator while a next() is still parked", async () => {
    const { source, returned } = parkedSource();
    const context = lifetime();
    const wrapped = acquireSubscriptionSlot(context, "user-1", source);

    const pending = wrapped.next();
    await Promise.resolve();

    // The transport's cleanup, exactly as a dropped socket runs it.
    drainSubscriptionCleanups(context.subscriptionCleanups);

    expect(openSubscriptionCount("user-1")).toBe(0);
    expect(returned()).toBe(true);
    await expect(pending).resolves.toEqual({ done: true, value: undefined });
  });

  it("the reader's own return() reaches the source too", async () => {
    // graphql-ws answers a Complete with return(). A generator wrapper queued
    // that behind its parked await, so the listener outlived the reader.
    const { source, returned } = parkedSource();
    const wrapped = acquireSubscriptionSlot(lifetime(), "user-1", source);

    const pending = wrapped.next();
    await Promise.resolve();
    await wrapped.return();

    expect(returned()).toBe(true);
    expect(openSubscriptionCount("user-1")).toBe(0);
    await expect(pending).resolves.toEqual({ done: true, value: undefined });
  });
});

describe("a slot taken after the connection already closed", () => {
  it("is released at once instead of leaking", () => {
    // The race: the transport registers the set, the socket closes during the
    // resolver's membership lookup (draining the still-empty set), and only
    // then does the resolver take its slot.
    const context = lifetime();
    drainSubscriptionCleanups(context.subscriptionCleanups);

    const { source, returned } = parkedSource();
    acquireSubscriptionSlot(context, "user-1", source);

    expect(openSubscriptionCount("user-1")).toBe(0);
    // Never pulled, so there is no listener to return — and none is created.
    expect(returned()).toBe(false);
  });

  it("runs any cleanup added to a drained set immediately", () => {
    const cleanups = new Set<() => void>();
    drainSubscriptionCleanups(cleanups);

    let ran = 0;
    addSubscriptionCleanup(cleanups, () => {
      ran += 1;
    });

    expect(ran).toBe(1);
    expect(cleanups.size).toBe(0);
  });

  it("queues a cleanup on a live set until it is drained", () => {
    const cleanups = new Set<() => void>();
    let ran = 0;
    addSubscriptionCleanup(cleanups, () => {
      ran += 1;
    });

    expect(ran).toBe(0);
    drainSubscriptionCleanups(cleanups);
    drainSubscriptionCleanups(cleanups);
    expect(ran).toBe(1);
  });
});
