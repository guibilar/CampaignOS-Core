/**
 * Hand-written async iterators for subscription pipelines.
 *
 * Why not `async function*`: a subscription spends its life parked on
 * `await source.next()`, waiting for an event on a channel that may be quiet
 * for hours, and an async generator suspended on an `await` cannot be resumed
 * by `.return()` — the completion queues behind an await that never settles.
 * So a generator wrapper's `return()` never reaches the pub/sub iterator
 * underneath, and the listener it holds stays on its channel until the next
 * event happens to arrive (for a force-open channel filtered to one user,
 * possibly never). The iterators here forward `return()`/`throw()` to the
 * source straight away, so ending the outer stream ends the inner one too —
 * both pub/sub drivers' iterators settle a parked `next()` when returned.
 */
export interface SubscriptionStream<T> extends AsyncIterableIterator<T> {
  return(value?: unknown): Promise<IteratorResult<T>>;
  throw(error?: unknown): Promise<IteratorResult<T>>;
}

const DONE: IteratorResult<never> = { done: true, value: undefined };

/**
 * Wraps `source` so that `onEnd` runs exactly once, however the stream ends:
 * the source finishing or throwing, or the reader calling `return()`/`throw()`.
 * `select` maps each item, and an `undefined` result skips it.
 */
export function wrapStream<T, U = T>(
  source: AsyncIterable<T>,
  options: {
    select?: (item: T) => U | undefined;
    onEnd?: () => void;
  } = {},
): SubscriptionStream<U> {
  const select = options.select ?? ((item: T) => item as unknown as U);
  let iterator: AsyncIterator<T> | null = null;
  let finished = false;

  const sourceIterator = (): AsyncIterator<T> => {
    iterator ??= source[Symbol.asyncIterator]();
    return iterator;
  };

  const finish = (): void => {
    if (finished) {
      return;
    }

    finished = true;
    options.onEnd?.();
  };

  const stream: SubscriptionStream<U> = {
    async next(): Promise<IteratorResult<U>> {
      while (!finished) {
        let result: IteratorResult<T>;
        try {
          result = await sourceIterator().next();
        } catch (error) {
          finish();
          throw error;
        }

        if (result.done) {
          finish();
          return DONE;
        }

        // Ended while that pull was in flight: the item belongs to nobody.
        if (finished) {
          return DONE;
        }

        const selected = select(result.value);

        if (selected !== undefined) {
          return { done: false, value: selected };
        }
      }

      return DONE;
    },
    async return(): Promise<IteratorResult<U>> {
      const wasFinished = finished;
      finish();

      // An iterator that was never pulled has nothing to return, and creating
      // one now would only register a listener to tear straight back down.
      if (!wasFinished && iterator?.return) {
        await iterator.return();
      }

      return DONE;
    },
    async throw(error?: unknown): Promise<IteratorResult<U>> {
      const wasFinished = finished;
      finish();

      if (!wasFinished && iterator?.return) {
        await iterator.return();
      }

      throw error;
    },
    [Symbol.asyncIterator]() {
      return stream;
    },
  };

  return stream;
}

/**
 * Narrows a campaign-scoped push channel to the payloads addressed to one
 * user. The pub/sub channels scope by campaign only, so per-subscriber
 * targeting happens here; broadcasting campaign-wide and filtering
 * client-side would hand every member what the Storyteller aimed at one.
 */
export function targetedStream<
  T extends { targetUserIds: readonly string[] },
  U,
>(
  source: AsyncIterable<T>,
  userId: string,
  pick: (payload: T) => U,
): SubscriptionStream<U> {
  return wrapStream(source, {
    select: (payload) =>
      payload.targetUserIds.includes(userId) ? pick(payload) : undefined,
  });
}

/**
 * A handle the transport keeps on one operation's result stream, so the server
 * can end it — or park it — without the client asking.
 *
 * - `end(final)` delivers `final` as the stream's last item and then
 *   completes it, returning the source so its pub/sub listener and slot go
 *   back. Used when a member is removed or a campaign archived: the client
 *   gets a reason, not a silent completion (see liveOperations.ts).
 * - A *throw* from the source (a pub/sub decode failure, a database blip
 *   while re-loading a payload) no longer reaches graphql-ws, which would
 *   send an operation Error — terminal on the client, so the channel stayed
 *   dead until its component remounted. Instead `onSourceError` runs (the
 *   transport closes the socket with a retryable code, so the client
 *   reconnects and resubscribes everything) and the stream parks until the
 *   socket's close returns it. It must not complete: a Complete is also
 *   terminal on the client, and would leave that one channel unsubscribed
 *   after the reconnect.
 *
 * `end` before `wrap` is remembered, so an operation ended while its
 * subscribe resolver was still running ends on its first pull.
 */
export interface StreamController<T> {
  wrap(source: AsyncIterable<T>): SubscriptionStream<T>;
  end(final: T): void;
}

export function createStreamController<T>(
  options: { onSourceError?: (error: unknown) => void } = {},
): StreamController<T> {
  let final: { value: T } | null = null;
  let finalDelivered = false;
  let returned = false;
  // Settles whatever pull is parked, when ended or returned.
  let wake: (() => void) | null = null;

  const interrupt = (): Promise<"interrupted"> =>
    new Promise((resolve) => {
      wake = () => resolve("interrupted");
    });

  return {
    end(value) {
      if (final || returned) return;
      final = { value };
      wake?.();
    },
    wrap(source) {
      let iterator: AsyncIterator<T> | null = null;
      const sourceIterator = () => {
        iterator ??= source[Symbol.asyncIterator]();
        return iterator;
      };
      const releaseSource = () => {
        const it = iterator;
        iterator = null;
        if (it?.return) {
          void Promise.resolve(it.return()).catch(() => {});
        }
      };

      const settleEnded = (): IteratorResult<T> => {
        if (final && !finalDelivered && !returned) {
          finalDelivered = true;
          releaseSource();
          return { done: false, value: final.value };
        }
        releaseSource();
        return DONE;
      };

      const stream: SubscriptionStream<T> = {
        async next() {
          if (final || returned) return settleEnded();

          const pending = interrupt();
          let outcome: IteratorResult<T> | "interrupted";
          try {
            outcome = await Promise.race([sourceIterator().next(), pending]);
          } catch (error) {
            if (returned || final) return settleEnded();
            options.onSourceError?.(error);
            // Parked until the transport returns the stream (socket closed)
            // or ends it.
            await pending;
            return settleEnded();
          } finally {
            wake = null;
          }

          if (outcome === "interrupted") return settleEnded();
          if (outcome.done) {
            iterator = null;
            return DONE;
          }
          return outcome;
        },
        async return() {
          returned = true;
          wake?.();
          releaseSource();
          return DONE;
        },
        async throw(error?: unknown) {
          returned = true;
          wake?.();
          releaseSource();
          throw error;
        },
        [Symbol.asyncIterator]() {
          return stream;
        },
      };

      return stream;
    },
  };
}
