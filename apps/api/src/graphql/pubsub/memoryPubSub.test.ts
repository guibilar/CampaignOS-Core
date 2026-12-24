import { describe, expect, it, vi } from "vitest";

import { createMemoryPubSub } from "../pubsub";
import { createBoundedStream, deliverToAll } from "./boundedStream";

function iterate<T>(iterable: AsyncIterable<T>): AsyncIterator<T> {
  return iterable[Symbol.asyncIterator]();
}

const ping = (n: number) =>
  ({ resource: "ENTITY", action: "UPDATED", id: String(n) }) as never;

describe("memory pub/sub", () => {
  it("delivers a published event to a subscriber on the same scope only", async () => {
    const pubSub = createMemoryPubSub();
    const mine = iterate(pubSub.subscribe("campaignDataChanged", "c1"));
    const theirs = iterate(pubSub.subscribe("campaignDataChanged", "c2"));
    const next = mine.next();
    const other = theirs.next();

    pubSub.publish("campaignDataChanged", "c1", ping(1));

    await expect(next).resolves.toEqual({ done: false, value: ping(1) });
    const raced = await Promise.race([
      other,
      new Promise((resolve) => setTimeout(() => resolve("quiet"), 10)),
    ]);
    expect(raced).toBe("quiet");
    await theirs.return?.();
    await mine.return?.();
  });

  // The crash this driver replaced: graphql-yoga's repeater threw on the
  // 1025th pending push, from inside EventTarget dispatch, and Node exited.
  it("never throws from publish when a subscriber stops pulling, and ends that stream", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const pubSub = createMemoryPubSub(1000);
    const stalled = iterate(pubSub.subscribe("campaignDataChanged", "c1"));
    const healthy = iterate(pubSub.subscribe("campaignDataChanged", "c1"));

    // Both register on their first pull; the stalled one never pulls again.
    const firstStalled = stalled.next();
    const received: unknown[] = [];
    let pending = healthy.next();

    for (let n = 0; n < 2000; n++) {
      expect(() =>
        pubSub.publish("campaignDataChanged", "c1", ping(n)),
      ).not.toThrow();
      received.push((await pending).value);
      pending = healthy.next();
    }

    await expect(firstStalled).resolves.toMatchObject({ done: false });
    await expect(stalled.next()).rejects.toMatchObject({
      name: "SubscriberOverflowError",
    });
    // The healthy subscriber was unaffected.
    expect(received).toHaveLength(2000);

    await healthy.return?.();
    errors.mockRestore();
  });

  it("settles a parked next() when the stream is returned", async () => {
    const pubSub = createMemoryPubSub();
    const iterator = iterate(pubSub.subscribe("campaignDataChanged", "c1"));
    const parked = iterator.next();

    await iterator.return?.();

    await expect(parked).resolves.toEqual({ done: true, value: undefined });
  });
});

describe("deliverToAll", () => {
  it("keeps delivering when one listener throws", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: number[] = [];
    deliverToAll<number>(
      [
        () => {
          throw new Error("boom");
        },
        (n) => seen.push(n),
      ],
      7,
      "k",
    );
    expect(seen).toEqual([7]);
    errors.mockRestore();
  });
});

describe("createBoundedStream", () => {
  it("drops an event whose decode throws, without ending the stream", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let push: ((raw: number) => void) | null = null;
    const stream = createBoundedStream<number, number>({
      key: "k",
      maxQueued: 10,
      register: (p) => {
        push = p;
      },
      unregister: () => {},
      decode: (raw) => {
        if (raw === 1) throw new Error("bad");
        return raw;
      },
    });
    const next = stream.next();
    push!(1);
    push!(2);
    await expect(next).resolves.toEqual({ done: false, value: 2 });
    errors.mockRestore();
  });
});
