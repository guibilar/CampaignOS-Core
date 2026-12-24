import { describe, expect, it, vi } from "vitest";
import { BatchLoader } from "./batchLoader";

describe("BatchLoader", () => {
  it("answers keys requested in the same turn with one loadMany", async () => {
    const loadMany = vi.fn(
      async (keys: string[]) => new Map(keys.map((key) => [key, key.length])),
    );
    const loader = new BatchLoader<number>(loadMany, () => -1);

    await expect(
      Promise.all([loader.load("a"), loader.load("bb"), loader.load("ccc")]),
    ).resolves.toEqual([1, 2, 3]);
    expect(loadMany).toHaveBeenCalledTimes(1);
    expect(loadMany).toHaveBeenCalledWith(["a", "bb", "ccc"]);
  });

  it("still batches keys asked for after a shared await", async () => {
    const loadMany = vi.fn<(keys: string[]) => Promise<Map<string, number>>>(
      async () => new Map(),
    );
    const loader = new BatchLoader<number>(loadMany, () => 0);
    const guard = Promise.resolve();

    await Promise.all(
      ["a", "b", "c"].map(async (key) => {
        await guard;
        return loader.load(key);
      }),
    );

    expect(loadMany).toHaveBeenCalledTimes(1);
  });

  it("memoizes a key across batches", async () => {
    const loadMany = vi.fn<(keys: string[]) => Promise<Map<string, number>>>(
      async () => new Map(),
    );
    const loader = new BatchLoader<number>(loadMany, () => 0);

    await loader.load("a");
    await loader.load("a");
    await Promise.all([loader.load("a"), loader.load("b")]);

    expect(loadMany).toHaveBeenNthCalledWith(1, ["a"]);
    expect(loadMany).toHaveBeenNthCalledWith(2, ["b"]);
  });

  it("answers missing keys with the fallback", async () => {
    const loader = new BatchLoader<string | null>(
      async () => new Map([["a", "found"]]),
      () => null,
    );

    await expect(
      Promise.all([loader.load("a"), loader.load("b")]),
    ).resolves.toEqual(["found", null]);
  });

  it("splits a batch at maxBatchSize", async () => {
    const loadMany = vi.fn<(keys: string[]) => Promise<Map<string, number>>>(
      async () => new Map(),
    );
    const loader = new BatchLoader<number>(loadMany, () => 0, {
      maxBatchSize: 2,
    });

    await Promise.all(["a", "b", "c", "d", "e"].map((key) => loader.load(key)));

    expect(loadMany.mock.calls.map(([keys]) => keys)).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["e"],
    ]);
  });

  it("uses loadOne for a batch of one", async () => {
    const loadMany = vi.fn();
    const loadOne = vi.fn(async () => 7);
    const loader = new BatchLoader<number>(loadMany, () => 0, { loadOne });

    await expect(loader.load("a")).resolves.toBe(7);
    expect(loadOne).toHaveBeenCalledWith("a");
    expect(loadMany).not.toHaveBeenCalled();
  });

  it("rejects every key of a batch whose read fails, even synchronously", async () => {
    const loader = new BatchLoader<number>(
      () => {
        throw new Error("boom");
      },
      () => 0,
    );

    const results = await Promise.allSettled([
      loader.load("a"),
      loader.load("b"),
    ]);

    expect(results.map((result) => result.status)).toEqual([
      "rejected",
      "rejected",
    ]);
  });
});
