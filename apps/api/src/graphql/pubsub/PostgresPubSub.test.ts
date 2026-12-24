import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for pg's Client: enough surface to connect, LISTEN, and then be
// killed out from under the pub/sub the way a Postgres restart or an
// idle-connection reaper would.
const clients: FakeClient[] = [];

class FakeClient extends EventEmitter {
  queries: string[] = [];
  ended = false;

  constructor() {
    super();
    clients.push(this);
  }

  async connect(): Promise<void> {}

  async query(sql: string): Promise<void> {
    this.queries.push(sql);
  }

  async end(): Promise<void> {
    this.ended = true;
  }
}

// pg's Pool, for the publish path: records every NOTIFY body, and can be told
// to fail the next N queries the way an unreachable database would.
const pools: FakePool[] = [];

class FakePool extends EventEmitter {
  bodies: string[] = [];
  failNext = 0;
  ended = false;

  constructor() {
    super();
    pools.push(this);
  }

  async query(_sql: string, params: unknown[]): Promise<void> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error("connection refused");
    }
    this.bodies.push(String(params[1]));
  }

  async end(): Promise<void> {
    this.ended = true;
  }
}

vi.mock("pg", () => ({ Client: FakeClient, Pool: FakePool }));

// campaignDataChanged's codec is a passthrough; this one throws on a payload
// marked `boom`, standing in for a decode that hits a database error.
vi.mock("./channelCodecs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./channelCodecs")>();
  return {
    ...actual,
    CHANNEL_CODECS: {
      ...actual.CHANNEL_CODECS,
      campaignDataChanged: {
        encode: (payload: unknown) => payload,
        decode: async (raw: unknown) => {
          if ((raw as { boom?: boolean }).boom) {
            throw new Error("database hiccup");
          }
          return raw;
        },
      },
    },
  };
});

const { PostgresPubSub, envelopeBodies } = await import("./PostgresPubSub");

// Registration is lazy (first next()), so a test that wants a live subscriber
// has to start iterating.
function start(stream: AsyncIterable<unknown>) {
  const iterator = stream[Symbol.asyncIterator]();
  void iterator.next();
  return iterator;
}

function notify(client: FakeClient, seq: number) {
  client.emit("notification", {
    channel: "campaignos_pubsub",
    payload: JSON.stringify({
      channel: "campaignDataChanged",
      scopeId: "campaign-1",
      payload: { seq },
    }),
  });
}

describe("PostgresPubSub listener connection", () => {
  beforeEach(() => {
    clients.length = 0;
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("re-LISTENs on its own when the connection drops under a subscriber", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    start(pubSub.subscribe("campaignDataChanged", "campaign-1"));
    await vi.advanceTimersByTimeAsync(0);
    expect(clients).toHaveLength(1);

    clients[0].emit("error", new Error("terminating connection"));
    expect(clients[0].ended).toBe(true);

    // No publish, no new subscribe: the reconnect must not wait for one.
    await vi.advanceTimersByTimeAsync(1000);

    expect(clients).toHaveLength(2);
    expect(clients[1].queries.some((sql) => sql.startsWith("LISTEN"))).toBe(
      true,
    );

    await pubSub.close();
  });

  it("does not let a stale client's late end event clobber its replacement", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    start(pubSub.subscribe("campaignDataChanged", "campaign-1"));
    await vi.advanceTimersByTimeAsync(0);

    clients[0].emit("error", new Error("boom"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(clients).toHaveLength(2);

    clients[0].emit("end");
    await vi.advanceTimersByTimeAsync(60_000);

    expect(clients).toHaveLength(2);
    expect(clients[1].ended).toBe(false);

    await pubSub.close();
  });

  it("stops retrying once closed", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    start(pubSub.subscribe("campaignDataChanged", "campaign-1"));
    await vi.advanceTimersByTimeAsync(0);

    await pubSub.close();
    clients[0].emit("error", new Error("after close"));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(clients).toHaveLength(1);
  });

  it("does not register a listener or connect for a stream that is never iterated", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    pubSub.subscribe("campaignDataChanged", "campaign-1");
    await vi.advanceTimersByTimeAsync(5000);

    expect(clients).toHaveLength(0);

    await pubSub.close();
  });

  it("removes its listener when the iterator is returned", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    const iterator = start(
      pubSub.subscribe("campaignDataChanged", "campaign-1"),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(
      (pubSub as unknown as { listeners: Map<string, unknown> }).listeners.size,
    ).toBe(1);

    await iterator.return?.();

    expect(
      (pubSub as unknown as { listeners: Map<string, unknown> }).listeners.size,
    ).toBe(0);

    await pubSub.close();
  });

  it("ends a slow consumer's stream once it falls too far behind, so it resyncs", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    const stream = pubSub.subscribe("campaignDataChanged", "campaign-1");
    const iterator = stream[Symbol.asyncIterator]();
    const first = iterator.next();
    await vi.advanceTimersByTimeAsync(0);

    // Resolves the pending next(); everything after queues because the
    // consumer is not pulling.
    notify(clients[0], 0);
    await first;
    for (let seq = 1; seq <= 1500; seq++) {
      // Never throws into the listener connection's dispatch.
      expect(() => notify(clients[0], seq)).not.toThrow();
    }

    // The next pull ends the stream with an overflow error — the transport's
    // cue to close the socket retryably — instead of silently skipping events.
    await expect(iterator.next()).rejects.toMatchObject({
      name: "SubscriberOverflowError",
    });
    await expect(iterator.next()).resolves.toEqual({
      done: true,
      value: undefined,
    });

    await pubSub.close();
  });

  it("drops a notification that is valid JSON but no envelope, without throwing", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    start(pubSub.subscribe("campaignDataChanged", "campaign-1"));
    await vi.advanceTimersByTimeAsync(0);

    for (const payload of ["null", "42", '"text"', "{}"]) {
      expect(() =>
        clients[0].emit("notification", {
          channel: "campaignos_pubsub",
          payload,
        }),
      ).not.toThrow();
    }

    await pubSub.close();
  });

  it("drops an event it cannot decode and keeps the stream open", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    const stream = pubSub.subscribe("campaignDataChanged", "campaign-1");
    const iterator = stream[Symbol.asyncIterator]();
    const first = iterator.next();
    await vi.advanceTimersByTimeAsync(0);

    clients[0].emit("notification", {
      channel: "campaignos_pubsub",
      payload: JSON.stringify({
        channel: "campaignDataChanged",
        scopeId: "campaign-1",
        payload: { boom: true },
      }),
    });
    notify(clients[0], 7);

    await expect(first).resolves.toEqual({ done: false, value: { seq: 7 } });

    await pubSub.close();
  });

  it("ends a connect that was still in flight when closed", async () => {
    let releaseConnect: () => void = () => {};
    const connect = vi
      .spyOn(FakeClient.prototype, "connect")
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseConnect = resolve;
          }),
      );
    const pubSub = new PostgresPubSub("postgres://unused");
    start(pubSub.subscribe("campaignDataChanged", "campaign-1"));
    await vi.advanceTimersByTimeAsync(0);

    await pubSub.close();
    releaseConnect();
    await vi.advanceTimersByTimeAsync(0);

    expect(clients[0].ended).toBe(true);
    connect.mockRestore();
  });

  // There is no replay: a LISTEN that came back after a drop means some
  // publishes were never heard here, and the clients must be told to catch up.
  it("signals a resync when the listener recovers after a drop, not on the first connect", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    const resync = vi.fn();
    pubSub.onResync(resync);
    start(pubSub.subscribe("campaignDataChanged", "campaign-1"));
    await vi.advanceTimersByTimeAsync(0);
    expect(resync).not.toHaveBeenCalled();

    clients[0].emit("error", new Error("terminating connection"));
    await vi.advanceTimersByTimeAsync(1000);

    expect(clients).toHaveLength(2);
    expect(resync).toHaveBeenCalledTimes(1);

    await pubSub.close();
  });

  it("signals a resync once a listener that never connected finally does", async () => {
    vi.spyOn(FakeClient.prototype, "connect").mockRejectedValueOnce(
      new Error("connection refused"),
    );
    const pubSub = new PostgresPubSub("postgres://unused");
    const resync = vi.fn();
    pubSub.onResync(resync);
    start(pubSub.subscribe("campaignDataChanged", "campaign-1"));
    await vi.advanceTimersByTimeAsync(0);
    expect(resync).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);

    expect(resync).toHaveBeenCalledTimes(1);

    await pubSub.close();
  });

  it("publishes over its own pool, without opening the LISTEN connection", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    pools.length = 0;

    pubSub.publish("campaignDataChanged", "campaign-1", { seq: 1 } as never);
    await vi.advanceTimersByTimeAsync(0);

    expect(clients).toHaveLength(0);
    expect(pools).toHaveLength(1);
    expect(JSON.parse(pools[0].bodies[0])).toMatchObject({
      channel: "campaignDataChanged",
      scopeId: "campaign-1",
    });

    await pubSub.close();
    expect(pools[0].ended).toBe(true);
  });

  it("announces a resync to every instance once a dropped publish recovers", async () => {
    // The publishing instance's listener may be fine; it is the *other*
    // instances' clients that missed the event this one could not send.
    const pubSub = new PostgresPubSub("postgres://unused");
    pools.length = 0;
    pubSub.publish("campaignDataChanged", "campaign-1", { seq: 1 } as never);
    await vi.advanceTimersByTimeAsync(0);
    pools[0].failNext = 1;

    pubSub.publish("campaignDataChanged", "campaign-1", { seq: 2 } as never);
    await vi.advanceTimersByTimeAsync(0);
    pubSub.publish("campaignDataChanged", "campaign-1", { seq: 3 } as never);
    await vi.advanceTimersByTimeAsync(0);

    const channels = pools[0].bodies.map(
      (body) => (JSON.parse(body) as { channel: string }).channel,
    );
    expect(channels).toEqual([
      "campaignDataChanged",
      "campaignDataChanged",
      "__resync__",
    ]);

    await pubSub.close();
  });

  it("runs its resync listeners when another instance announces a resync", async () => {
    const pubSub = new PostgresPubSub("postgres://unused");
    const resync = vi.fn();
    pubSub.onResync(resync);
    start(pubSub.subscribe("campaignDataChanged", "campaign-1"));
    await vi.advanceTimersByTimeAsync(0);

    clients[0].emit("notification", {
      channel: "campaignos_pubsub",
      payload: JSON.stringify({
        channel: "__resync__",
        scopeId: "*",
        payload: null,
      }),
    });

    expect(resync).toHaveBeenCalledTimes(1);

    await pubSub.close();
  });
});

describe("envelopeBodies", () => {
  it("splits an oversize push across envelopes so each recipient appears once", () => {
    const targetUserIds = Array.from(
      { length: 400 },
      (_, i) => `user-${i.toString().padStart(4, "0")}-${"x".repeat(20)}`,
    );
    const bodies = envelopeBodies({
      channel: "forceSyncViewport",
      scopeId: "c1",
      payload: { mapId: "m", targetUserIds },
    });

    expect(bodies).not.toBeNull();
    expect(bodies!.length).toBeGreaterThan(1);
    const seen = bodies!.flatMap(
      (body) =>
        (JSON.parse(body) as { payload: { targetUserIds: string[] } }).payload
          .targetUserIds,
    );
    expect(seen.sort()).toEqual([...targetUserIds].sort());
    for (const body of bodies!) {
      expect(Buffer.byteLength(body, "utf8")).toBeLessThanOrEqual(7500);
    }
  });

  it("returns null for an oversize payload with no recipient list to split", () => {
    expect(
      envelopeBodies({
        channel: "campaignDataChanged",
        scopeId: "c1",
        payload: { blob: "x".repeat(9000) },
      }),
    ).toBeNull();
  });
});
