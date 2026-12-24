import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createConnectionStatusStore } from "./connectionStatus";

/** A socket that records what was sent and closed on it. */
function fakeSocket(readyState = 1) {
  return {
    readyState,
    send: vi.fn(),
    close: vi.fn(),
  };
}

function connected(
  store: ReturnType<typeof createConnectionStatusStore>,
  socket = fakeSocket(),
  wasRetry = false,
) {
  store.handlers.connected(socket, {}, wasRetry);

  return socket;
}

describe("createConnectionStatusStore — phases", () => {
  it("starts out connecting", () => {
    expect(createConnectionStatusStore().getSnapshot()).toEqual({
      phase: "connecting",
      resumes: 0,
    });
  });

  it("reports a retrying connection attempt as reconnecting", () => {
    const store = createConnectionStatusStore();
    store.handlers.connecting(true);

    expect(store.getSnapshot().phase).toBe("reconnecting");
  });

  it("goes to reconnecting when the socket closes", () => {
    const store = createConnectionStatusStore();
    connected(store);
    store.handlers.closed();

    expect(store.getSnapshot().phase).toBe("reconnecting");
  });

  it("prefers offline over reconnecting once the browser says so", () => {
    const store = createConnectionStatusStore();
    connected(store);
    store.setOnline(false);
    store.handlers.closed();

    expect(store.getSnapshot().phase).toBe("offline");
  });

  it("returns to connected when the browser comes back online over a socket that stayed open", () => {
    const store = createConnectionStatusStore();
    connected(store);
    store.setOnline(false);
    expect(store.getSnapshot().phase).toBe("offline");

    store.setOnline(true);

    expect(store.getSnapshot()).toEqual({ phase: "connected", resumes: 0 });
  });

  it("waits for a reconnect when the socket did close while offline", () => {
    const store = createConnectionStatusStore();
    connected(store);
    store.setOnline(false);
    store.handlers.closed();

    store.setOnline(true);

    expect(store.getSnapshot().phase).toBe("reconnecting");
  });

  it("notifies subscribers only when something actually changed", () => {
    const store = createConnectionStatusStore();
    const listener = vi.fn();
    store.subscribe(listener);

    connected(store);
    expect(listener).toHaveBeenCalledTimes(1);

    // A second connected with the same outcome is not news — otherwise every
    // keepAlive round trip would re-render every consumer.
    connected(store);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("stops notifying an unsubscribed listener", () => {
    const store = createConnectionStatusStore();
    const listener = vi.fn();
    store.subscribe(listener)();

    connected(store);

    expect(listener).not.toHaveBeenCalled();
  });
});

describe("createConnectionStatusStore — resumes", () => {
  it("does not count the first connection", () => {
    const store = createConnectionStatusStore();
    connected(store, fakeSocket(), false);

    expect(store.getSnapshot().resumes).toBe(0);
  });

  it("counts a connection that came from a retry", () => {
    const store = createConnectionStatusStore();
    connected(store, fakeSocket(), false);
    store.handlers.closed();
    connected(store, fakeSocket(), true);

    expect(store.getSnapshot().resumes).toBe(1);
  });

  it("counts each reconnection separately", () => {
    const store = createConnectionStatusStore();
    connected(store, fakeSocket(), false);

    for (let i = 0; i < 3; i += 1) {
      store.handlers.closed();
      connected(store, fakeSocket(), true);
    }

    // Three, not one: a consumer compares this against what it last acted on,
    // so two reconnections landing in one React batch must not collapse.
    expect(store.getSnapshot().resumes).toBe(3);
  });

  it("does not count a lazy reopen", () => {
    // graphql-ws closes the socket when the last subscription goes away and
    // opens a new one when the next arrives. Nothing was missed in that gap —
    // nobody was listening — so `wasRetry` is false and this is not a resume.
    const store = createConnectionStatusStore();
    connected(store, fakeSocket(), false);
    store.handlers.closed();
    connected(store, fakeSocket(), false);

    expect(store.getSnapshot().resumes).toBe(0);
  });
});

describe("createConnectionStatusStore — settle re-read", () => {
  // An event published between the catch-up re-read and the moment the
  // server re-attached the subscription's listener was in neither; one more
  // re-read shortly after the reconnection closes that window.
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for one more re-read shortly after a reconnection", () => {
    const store = createConnectionStatusStore({ settleRereadMs: 1500 });
    connected(store, fakeSocket(), false);
    store.handlers.closed();
    connected(store, fakeSocket(), true);
    expect(store.getSnapshot().resumes).toBe(1);

    vi.advanceTimersByTime(1500);
    expect(store.getSnapshot().resumes).toBe(2);

    // Once only.
    vi.advanceTimersByTime(60_000);
    expect(store.getSnapshot().resumes).toBe(2);
  });

  it("does not schedule one for the first connection or a lazy reopen", () => {
    const store = createConnectionStatusStore({ settleRereadMs: 1500 });
    connected(store, fakeSocket(), false);
    store.handlers.closed();
    connected(store, fakeSocket(), false);

    vi.advanceTimersByTime(60_000);
    expect(store.getSnapshot().resumes).toBe(0);
  });

  it("drops it when the socket goes away again before it fires", () => {
    const store = createConnectionStatusStore({ settleRereadMs: 1500 });
    connected(store, fakeSocket(), false);
    store.handlers.closed();
    connected(store, fakeSocket(), true);
    store.handlers.closed();

    vi.advanceTimersByTime(60_000);
    expect(store.getSnapshot().resumes).toBe(1);
  });
});

describe("createConnectionStatusStore — liveness", () => {
  beforeEach(() => {
    vi.useFakeTimers();

    return () => vi.useRealTimers();
  });

  it("closes a socket that never pongs", () => {
    const store = createConnectionStatusStore({ pongWaitMs: 5_000 });
    const socket = connected(store);

    // `received: false` is graphql-ws saying *we* sent the ping.
    store.handlers.ping(false);
    vi.advanceTimersByTime(5_000);

    // The close is the entire point: the client only retries on a close, so
    // without it a half-open socket stays "connected" and silently deaf.
    expect(socket.close).toHaveBeenCalledWith(4408, "Request Timeout");
  });

  it("leaves a socket alone once the pong arrives", () => {
    const store = createConnectionStatusStore({ pongWaitMs: 5_000 });
    const socket = connected(store);

    store.handlers.ping(false);
    store.handlers.pong(true);
    vi.advanceTimersByTime(60_000);

    expect(socket.close).not.toHaveBeenCalled();
  });

  it("ignores a ping the server sent us", () => {
    const store = createConnectionStatusStore({ pongWaitMs: 5_000 });
    const socket = connected(store);

    // `received: true` — the server pinged us, so we owe it a pong, not the
    // other way round. Arming a timeout here would close a healthy socket.
    store.handlers.ping(true);
    vi.advanceTimersByTime(60_000);

    expect(socket.close).not.toHaveBeenCalled();
  });

  it("does not close a socket that already closed", () => {
    const store = createConnectionStatusStore({ pongWaitMs: 5_000 });
    const socket = connected(store, fakeSocket(3 /* CLOSED */));

    store.handlers.ping(false);
    vi.advanceTimersByTime(5_000);

    expect(socket.close).not.toHaveBeenCalled();
  });

  it("probes an open socket and closes it if nothing answers", () => {
    const store = createConnectionStatusStore({ pongWaitMs: 5_000 });
    const socket = connected(store);

    store.probe();

    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: "ping" }));

    vi.advanceTimersByTime(5_000);
    expect(socket.close).toHaveBeenCalledWith(4408, "Request Timeout");
  });

  it("probing a closed socket does nothing", () => {
    const store = createConnectionStatusStore();
    const socket = connected(store, fakeSocket(3 /* CLOSED */));

    store.probe();

    expect(socket.send).not.toHaveBeenCalled();
  });

  it("does not stack timers across repeated probes", () => {
    const store = createConnectionStatusStore({ pongWaitMs: 5_000 });
    const socket = connected(store);

    store.probe();
    store.probe();
    store.handlers.pong(true);
    vi.advanceTimersByTime(60_000);

    // One outstanding probe at a time, so a single pong vouches for the socket.
    // A leaked second timer would close a connection that had already answered.
    expect(socket.close).not.toHaveBeenCalled();
  });
});

describe("createConnectionStatusStore — refused subscriptions", () => {
  it("reports the slot-cap refusal as degraded", () => {
    const store = createConnectionStatusStore();
    connected(store);

    store.onSubscriptionError({
      graphQLErrors: [{ extensions: { code: "TOO_MANY_REQUESTS" } }],
    });

    // Not "reconnecting": nothing is going to reconnect. The socket is fine and
    // one channel on it is refused until this view is rebuilt.
    expect(store.getSnapshot().phase).toBe("degraded");
  });

  it("ignores an ordinary subscription error", () => {
    const store = createConnectionStatusStore();
    connected(store);

    store.onSubscriptionError({
      graphQLErrors: [{ extensions: { code: "FORBIDDEN" } }],
    });

    expect(store.getSnapshot().phase).toBe("connected");
  });

  it("survives an error of an unexpected shape", () => {
    const store = createConnectionStatusStore();
    connected(store);

    expect(() => store.onSubscriptionError("boom")).not.toThrow();
    expect(() => store.onSubscriptionError(null)).not.toThrow();
    expect(store.getSnapshot().phase).toBe("connected");
  });

  it("clears degraded on the next connection", () => {
    const store = createConnectionStatusStore();
    connected(store);
    store.onSubscriptionError({
      graphQLErrors: [{ extensions: { code: "TOO_MANY_REQUESTS" } }],
    });

    // A fresh connection re-acquires its slots, so a refusal from the previous
    // one says nothing about this one.
    store.handlers.closed();
    connected(store, fakeSocket(), true);

    expect(store.getSnapshot().phase).toBe("connected");
  });
});

describe("createConnectionStatusStore — giving up", () => {
  const close = (code: number) => ({ code, reason: "" });

  it("says live updates stopped after a run of failed reconnections, and recovers if one succeeds", () => {
    const store = createConnectionStatusStore({ stoppedAfterFailures: 3 });
    connected(store);

    store.handlers.closed(close(1006));
    store.handlers.connecting(true);
    store.handlers.closed(close(1006));
    expect(store.getSnapshot().phase).toBe("reconnecting");

    store.handlers.connecting(true);
    store.handlers.closed(close(1006));
    expect(store.getSnapshot().phase).toBe("stopped");
    // Still trying in the background, and saying so would be the old lie.
    store.handlers.connecting(true);
    expect(store.getSnapshot().phase).toBe("stopped");
    expect(store.shouldRetry(close(1006))).toBe(true);

    connected(store, fakeSocket(), true);
    expect(store.getSnapshot().phase).toBe("connected");
  });

  it("keeps retrying a transient fatal-looking close (4500) forever", () => {
    const store = createConnectionStatusStore({ stoppedAfterFailures: 100 });
    for (let i = 0; i < 20; i += 1) {
      store.handlers.closed({ code: 4000, reason: "", originalCode: 4500 });
      expect(store.shouldRetry({ code: 4000, originalCode: 4500 })).toBe(true);
    }
  });

  it("gives up on a close a retry cannot fix after a few tries", () => {
    const store = createConnectionStatusStore({ stoppedAfterFailures: 100 });
    const permanent = { code: 4000, reason: "", originalCode: 4406 };

    store.handlers.closed(permanent);
    expect(store.shouldRetry(permanent)).toBe(true);
    store.handlers.closed(permanent);
    expect(store.shouldRetry(permanent)).toBe(true);
    store.handlers.closed(permanent);
    expect(store.shouldRetry(permanent)).toBe(false);
    expect(store.getSnapshot().phase).toBe("stopped");
  });

  it("does not count a connection that dropped straight after its ack as a recovery", () => {
    let clock = 0;
    const store = createConnectionStatusStore({
      stableConnectionMs: 10_000,
      now: () => clock,
    });

    connected(store);
    clock += 100;
    store.handlers.closed(close(1011));
    connected(store, fakeSocket(), true);
    clock += 100;
    store.handlers.closed(close(1011));
    expect(store.consecutiveFailures()).toBe(2);

    connected(store, fakeSocket(), true);
    clock += 60_000;
    store.handlers.closed(close(1006));
    expect(store.consecutiveFailures()).toBe(1);
  });

  it("does not count the client's own clean close as a failure", () => {
    const store = createConnectionStatusStore();
    connected(store);
    store.handlers.closed(close(1000));
    expect(store.consecutiveFailures()).toBe(0);
  });

  it("reports a revoked-session close (4403) so the app can check the session", () => {
    const onSessionRevoked = vi.fn();
    const store = createConnectionStatusStore({ onSessionRevoked });
    connected(store);

    store.handlers.closed(close(1006));
    expect(onSessionRevoked).not.toHaveBeenCalled();

    store.handlers.closed(close(4403));
    expect(onSessionRevoked).toHaveBeenCalledTimes(1);
  });

  it("comes back online into stopped, not reconnecting, once it has given up", () => {
    const store = createConnectionStatusStore({ stoppedAfterFailures: 1 });
    store.handlers.closed(close(1006));
    store.setOnline(false);
    store.setOnline(true);
    expect(store.getSnapshot().phase).toBe("stopped");
  });
});
