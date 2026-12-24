import { describe, expect, it, vi } from "vitest";

import { createShutdown, SHUTDOWN_CLOSE_CODE } from "./shutdown";

function deps() {
  let onClosed: (() => void) | undefined;
  const socket = { close: vi.fn() };
  const order: string[] = [];
  const exit = vi.fn();
  return {
    socket,
    order,
    exit,
    finishHttp: () => onClosed?.(),
    value: {
      server: {
        close: vi.fn((cb?: (err?: Error) => void) => {
          onClosed = () => cb?.();
          return undefined as never;
        }),
        closeIdleConnections: vi.fn(),
      },
      sockets: () => [socket],
      closePubSub: vi.fn(async () => {
        order.push("pubsub");
      }),
      disconnectDatabase: vi.fn(async () => {
        order.push("db");
      }),
      exit,
      timeoutMs: 10_000,
      log: () => {},
    },
  };
}

describe("createShutdown", () => {
  it("closes sockets with a retryable code, drains HTTP, then pub/sub and the database", async () => {
    const d = deps();
    const shutdown = createShutdown(d.value);

    shutdown("SIGTERM");
    expect(d.socket.close).toHaveBeenCalledWith(
      SHUTDOWN_CLOSE_CODE,
      expect.any(String),
    );
    expect(d.value.server.closeIdleConnections).toHaveBeenCalled();
    expect(d.value.closePubSub).not.toHaveBeenCalled();

    d.finishHttp();
    await vi.waitFor(() => expect(d.exit).toHaveBeenCalledWith(0));
    expect(d.order).toEqual(["pubsub", "db"]);
  });

  it("exits anyway when draining outlives the timeout", () => {
    vi.useFakeTimers();
    try {
      const d = deps();
      createShutdown({ ...d.value, timeoutMs: 1_000 })("SIGTERM");

      vi.advanceTimersByTime(1_000);
      expect(d.exit).toHaveBeenCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a second signal", () => {
    const d = deps();
    const shutdown = createShutdown(d.value);

    shutdown("SIGTERM");
    shutdown("SIGINT");
    expect(d.value.server.close).toHaveBeenCalledTimes(1);
  });
});

describe("createShutdown socket grace", () => {
  it("terminates a socket that never answers the close frame, so the drain completes", () => {
    vi.useFakeTimers();
    try {
      const d = deps();
      const stuck = { close: vi.fn(), terminate: vi.fn(), readyState: 2 };
      const closed = { close: vi.fn(), terminate: vi.fn(), readyState: 3 };
      createShutdown({
        ...d.value,
        sockets: () => [stuck, closed],
        socketGraceMs: 500,
      })("SIGTERM");

      expect(stuck.terminate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(stuck.terminate).toHaveBeenCalled();
      expect(closed.terminate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
