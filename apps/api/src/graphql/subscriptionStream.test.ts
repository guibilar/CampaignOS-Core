import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";

import {
  createStreamController,
  targetedStream,
  wrapStream,
} from "./subscriptionStream";

interface Push {
  targetUserIds: string[];
  value: number;
}

function memoryChannel() {
  const eventTarget = new EventTarget();
  const removed = vi.spyOn(eventTarget, "removeEventListener");
  const added = vi.spyOn(eventTarget, "addEventListener");
  const pubSub = createPubSub<{ push: [string, Push] }>({ eventTarget });

  return {
    source: pubSub.subscribe("push", "campaign-1") as AsyncIterable<Push>,
    publish: (payload: Push) => pubSub.publish("push", "campaign-1", payload),
    added,
    removed,
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("targetedStream", () => {
  it("passes only payloads addressed to the subscriber", async () => {
    const channel = memoryChannel();
    const stream = targetedStream(channel.source, "user-1", (p) => p.value);

    const next = stream.next();
    await tick();
    channel.publish({ targetUserIds: ["user-2"], value: 1 });
    channel.publish({ targetUserIds: ["user-1"], value: 2 });

    await expect(next).resolves.toEqual({ done: false, value: 2 });
    await stream.return();
  });

  it("removes the channel listener when returned while waiting", async () => {
    // A force-open channel narrowed to one user can stay quiet for good — a
    // Storyteller is never in "all players". A generator wrapper parked here
    // could not be returned, and the listener outlived the reader.
    const channel = memoryChannel();
    const stream = targetedStream(channel.source, "user-1", (p) => p.value);

    const pending = stream.next();
    await tick();
    expect(channel.added).toHaveBeenCalled();
    expect(channel.removed).not.toHaveBeenCalled();

    await stream.return();
    await tick();

    expect(channel.removed).toHaveBeenCalled();
    await expect(pending).resolves.toEqual({ done: true, value: undefined });
  });

  it("is finished after return: later pushes are not delivered", async () => {
    const channel = memoryChannel();
    const stream = targetedStream(channel.source, "user-1", (p) => p.value);

    await stream.return();
    channel.publish({ targetUserIds: ["user-1"], value: 3 });

    await expect(stream.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });
  });
});

describe("wrapStream", () => {
  it("runs onEnd exactly once however the stream ends", async () => {
    const onEnd = vi.fn();
    const stream = wrapStream(
      (async function* () {
        yield 1;
      })(),
      { onEnd },
    );

    for await (const value of stream) {
      void value;
    }
    await stream.return();
    await stream.throw(new Error("late")).catch(() => {});

    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("does not open the source when returned before the first pull", async () => {
    const iterate = vi.fn();
    const source: AsyncIterable<number> = {
      [Symbol.asyncIterator]: () => {
        iterate();
        return { next: () => new Promise(() => {}) };
      },
    };

    const stream = wrapStream(source);
    await stream.return();

    expect(iterate).not.toHaveBeenCalled();
  });

  it("ends and rethrows when the source throws", async () => {
    const onEnd = vi.fn();
    const stream = wrapStream(
      (async function* () {
        yield 1;
        throw new Error("boom");
      })(),
      { onEnd },
    );

    await stream.next();
    await expect(stream.next()).rejects.toThrow("boom");
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe("createStreamController", () => {
  /** A source that yields what is pushed and records whether it was returned. */
  function manualSource<T>() {
    const queue: T[] = [];
    let wake: (() => void) | null = null;
    let failure: unknown = null;
    const state = { returned: false };
    const iterator: AsyncIterator<T> = {
      async next() {
        while (queue.length === 0 && !state.returned && failure === null) {
          await new Promise<void>((r) => (wake = r));
        }
        if (failure !== null) {
          const error = failure;
          failure = null;
          throw error;
        }
        if (state.returned) return { done: true, value: undefined };
        return { done: false, value: queue.shift()! };
      },
      async return() {
        state.returned = true;
        wake?.();
        return { done: true, value: undefined };
      },
    };
    return {
      source: { [Symbol.asyncIterator]: () => iterator },
      push(value: T) {
        queue.push(value);
        wake?.();
      },
      fail(error: unknown) {
        failure = error;
        wake?.();
      },
      state,
    };
  }

  it("passes items through untouched", async () => {
    const { source, push } = manualSource<number>();
    const stream = createStreamController<number>().wrap(source);
    push(1);
    expect(await stream.next()).toEqual({ done: false, value: 1 });
  });

  it("end() delivers the final item to a parked pull, completes, and returns the source", async () => {
    const { source, state } = manualSource<string>();
    const controller = createStreamController<string>();
    const stream = controller.wrap(source);

    const pending = stream.next();
    await tick();
    controller.end("bye");

    expect(await pending).toEqual({ done: false, value: "bye" });
    expect(await stream.next()).toEqual({ done: true, value: undefined });
    await tick();
    expect(state.returned).toBe(true);
  });

  it("an end() that lands before the stream exists ends it on the first pull", async () => {
    const { source } = manualSource<string>();
    const controller = createStreamController<string>();
    controller.end("early");
    const stream = controller.wrap(source);
    expect(await stream.next()).toEqual({ done: false, value: "early" });
    expect((await stream.next()).done).toBe(true);
  });

  it("a source that throws reports it and parks instead of erroring or completing", async () => {
    const { source, fail } = manualSource<number>();
    const onSourceError = vi.fn();
    const stream = createStreamController<number>({ onSourceError }).wrap(
      source,
    );

    let settled = false;
    const pending = stream.next().then((r) => {
      settled = true;
      return r;
    });
    await tick();
    fail(new Error("decode failed"));
    await tick();
    await tick();

    expect(onSourceError).toHaveBeenCalledWith(new Error("decode failed"));
    // Neither an error (terminal on the client) nor a completion (also
    // terminal) — the transport is closing the socket and will return this.
    expect(settled).toBe(false);

    await stream.return();
    expect(await pending).toEqual({ done: true, value: undefined });
  });

  it("return() ends a parked pull and returns the source; a later end() is a no-op", async () => {
    const { source, state } = manualSource<number>();
    const controller = createStreamController<number>();
    const stream = controller.wrap(source);
    const pending = stream.next();
    await tick();
    await stream.return();
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(state.returned).toBe(true);
    controller.end(5);
    expect((await stream.next()).done).toBe(true);
  });
});
