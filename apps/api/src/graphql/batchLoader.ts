/**
 * A per-request, DataLoader-shaped batcher: every `load(key)` issued in the
 * same turn of the event loop is collected and answered by ONE `loadMany`
 * call, and each key is memoized for the life of the loader.
 *
 * RequestCache memoized by key from the start, which removes duplicate
 * lookups but not distinct ones — a list of 300 notes still asked for 300
 * different notes' links one query at a time. This collapses those into one
 * query per batch.
 *
 * Deliberately tiny rather than a dependency: the only behaviour needed is
 * "collect, dispatch once, memoize", and a loader lives on a RequestCache,
 * which is built per request (and per subscription event), so it is never
 * shared between viewers.
 *
 * Dispatch waits for the current microtask queue to drain and then one
 * `process.nextTick` (DataLoader's own schedule): field resolvers for the
 * items of a list often await a shared, already-settled guard before they
 * call `load`, and those continuations all land in the same microtask drain,
 * so they still make one batch.
 */
export class BatchLoader<V> {
  private readonly cache = new Map<string, Promise<V>>();
  private queue: Array<{
    key: string;
    resolve: (value: V) => void;
    reject: (error: unknown) => void;
  }> = [];

  constructor(
    private readonly loadMany: (keys: string[]) => Promise<Map<string, V>>,
    /** The value for a key `loadMany` left out of its answer. */
    private readonly missing: () => V,
    private readonly options: {
      /**
       * Keys per `loadMany` call. Repository batch reads carry their own row
       * cap, so a batch larger than the cap would silently drop rows.
       */
      maxBatchSize?: number;
      /**
       * The read for a batch of one. A lone lookup stays the single-row
       * query it always was (findUnique and friends), rather than an IN list
       * of one.
       */
      loadOne?: (key: string) => Promise<V>;
    } = {},
  ) {}

  load(key: string): Promise<V> {
    const cached = this.cache.get(key);

    if (cached) {
      return cached;
    }

    const promise = new Promise<V>((resolve, reject) => {
      this.queue.push({ key, resolve, reject });

      if (this.queue.length === 1) {
        void Promise.resolve().then(() =>
          process.nextTick(() => this.dispatch()),
        );
      }
    });

    this.cache.set(key, promise);
    return promise;
  }

  /**
   * Forgets one key's memoized value, so the next `load` reads it afresh.
   * For a write earlier in the same request that changed what the key
   * answers (a mutation document runs its root fields one after another,
   * sharing one cache).
   */
  clear(key: string): void {
    this.cache.delete(key);
  }

  private dispatch(): void {
    const queue = this.queue;
    this.queue = [];

    const maxBatchSize = this.options.maxBatchSize ?? 100;

    for (let start = 0; start < queue.length; start += maxBatchSize) {
      const batch = queue.slice(start, start + maxBatchSize);
      const loadOne = this.options.loadOne;

      if (batch.length === 1 && loadOne) {
        const [entry] = batch;
        // Through a promise, so a loader that throws synchronously rejects
        // its own key instead of escaping as an unhandled error.
        Promise.resolve()
          .then(() => loadOne(entry.key))
          .then(entry.resolve, entry.reject);
        continue;
      }

      Promise.resolve()
        .then(() => this.loadMany(batch.map((entry) => entry.key)))
        .then(
          (values) => {
            for (const entry of batch) {
              entry.resolve(
                values.has(entry.key)
                  ? (values.get(entry.key) as V)
                  : this.missing(),
              );
            }
          },
          (error: unknown) => {
            for (const entry of batch) {
              entry.reject(error);
            }
          },
        );
    }
  }
}
