import { describe, expect, it, vi } from "vitest";
import { createServer, IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { Socket } from "node:net";
import { CloseCode } from "graphql-ws";
import { addSubscriptionCleanup } from "./subscriptionLimit";

import {
  initialContextFor,
  isAllowedOrigin,
  isGraphqlUpgrade,
  claimCloseListener,
  closeSocketsForResync,
  RESYNC_CLOSE_CODE,
  SESSION_REVOKED_CLOSE_CODE,
  hasTeardowns,
  markConnectionClosed,
  rememberTeardown,
  runTeardowns,
  attachSubscriptionServer,
  ConnectionCounter,
  MAX_WS_PAYLOAD_BYTES,
  isWithheldEvent,
  dropWithheldEvents,
  closeForRetry,
  TRY_AGAIN_CLOSE_CODE,
  TokenBucket,
  allowSubscribe,
} from "./websocket";
import { yoga } from "./server";

function upgradeRequest(
  url: string,
  headers: Record<string, string> = {},
): IncomingMessage {
  const req = new IncomingMessage(new Socket());
  req.url = url;
  req.headers = { host: "api.example", ...headers };

  return req;
}

/**
 * A WebSocket handshake is not subject to CORS — no preflight, and the
 * browser sends it with the page's Origin regardless of what the server
 * allows. The `cors` allowlist that guards every other request on this
 * server therefore does not apply, and this check is what stands in for it.
 */
describe("isAllowedOrigin", () => {
  const ALLOWED = "https://app.example";

  it("accepts the configured web origin", () => {
    expect(isAllowedOrigin(ALLOWED, ALLOWED)).toBe(true);
  });

  it("refuses any other site", () => {
    expect(isAllowedOrigin("https://evil.example", ALLOWED)).toBe(false);
  });

  it("refuses a site that merely starts with the allowed one", () => {
    // The failure mode a `startsWith` check would have: a domain somebody
    // else can register.
    expect(isAllowedOrigin("https://app.example.evil.test", ALLOWED)).toBe(
      false,
    );
  });

  it("refuses the same host on another scheme or port", () => {
    expect(isAllowedOrigin("http://app.example", ALLOWED)).toBe(false);
    expect(isAllowedOrigin("https://app.example:8443", ALLOWED)).toBe(false);
  });

  it("allows a request with no Origin at all", () => {
    // A non-browser client — a CLI, a test harness — which authenticates with
    // an API token rather than an ambient cookie. There is no confused deputy
    // to be had: nothing is borrowing a credential it was not given.
    expect(isAllowedOrigin(undefined, ALLOWED)).toBe(true);
  });
});

describe("isGraphqlUpgrade", () => {
  it("accepts the GraphQL endpoint", () => {
    expect(isGraphqlUpgrade("/graphql")).toBe(true);
  });

  it("accepts it with a query string", () => {
    expect(isGraphqlUpgrade("/graphql?operation=chat")).toBe(true);
  });

  it("refuses a path that merely starts the same way", () => {
    expect(isGraphqlUpgrade("/graphqlx")).toBe(false);
    expect(isGraphqlUpgrade("/graphql/../uploads")).toBe(false);
  });

  it("refuses anything else, including a missing url", () => {
    expect(isGraphqlUpgrade("/mcp")).toBe(false);
    expect(isGraphqlUpgrade(undefined)).toBe(false);
  });
});

/**
 * `createContext` reads the credential off a Fetch Request and the client IP
 * off the Node request. A handshake has to be presented as both, from one set
 * of headers — if the cookie failed to cross that boundary every subscription
 * would open unauthenticated and answer null forever, which looks exactly
 * like a server that never publishes.
 */
describe("initialContextFor", () => {
  it("carries the handshake's cookie onto the Request", () => {
    const { request } = initialContextFor(
      upgradeRequest("/graphql", { cookie: "token=abc123" }),
    );

    expect(request.headers.get("cookie")).toBe("token=abc123");
  });

  it("carries an Authorization header for a token client", () => {
    const { request } = initialContextFor(
      upgradeRequest("/graphql", { authorization: "Bearer sometoken" }),
    );

    expect(request.headers.get("authorization")).toBe("Bearer sometoken");
  });

  it("keeps the Node request, which is where the client IP comes from", () => {
    const req = upgradeRequest("/graphql");

    expect(initialContextFor(req).req).toBe(req);
  });

  it("builds a usable URL from the Host header", () => {
    const { request } = initialContextFor(
      upgradeRequest("/graphql?x=1", { host: "api.example" }),
    );

    expect(request.url).toBe("http://api.example/graphql?x=1");
  });

  it("survives a repeated header without dropping it", () => {
    const req = upgradeRequest("/graphql");
    req.headers = { ...req.headers, "x-forwarded-for": ["1.1.1.1", "2.2.2.2"] };

    expect(initialContextFor(req).request.headers.get("x-forwarded-for")).toBe(
      "1.1.1.1, 2.2.2.2",
    );
  });

  it("provides a response object for the cookie setters that never run", () => {
    // setAuthCookie/clearAuthCookie belong to login and logout; nothing
    // reachable from a subscription calls them. The object exists so a future
    // mistake writes a header nobody reads rather than dropping the socket.
    const { res } = initialContextFor(upgradeRequest("/graphql"));

    expect(() => res.setHeader("Set-Cookie", "token=x")).not.toThrow();
  });
});

/**
 * The transport half of a subscription's lifetime. Nothing inside GraphQL
 * observes a reader disconnecting — see subscriptionLimit.ts — so these hooks
 * are what actually frees a dropped connection's subscriptions.
 */
describe("runTeardowns", () => {
  function connectionWith(ids: string[]) {
    const connection = {};
    const ran: string[] = [];

    for (const id of ids) {
      // Registered exactly as onSubscribe registers a real one.
      rememberTeardown(
        connection,
        id,
        new Set<() => void>([() => ran.push(id)]),
      );
    }

    return { connection, ran };
  }

  it("runs one operation's teardowns and leaves the rest alone", () => {
    const { connection, ran } = connectionWith(["a", "b"]);

    runTeardowns(connection, "a");

    expect(ran).toEqual(["a"]);
  });

  it("runs everything on the connection when no operation is named", () => {
    // The dropped-socket case: a closed tab takes every subscription with it.
    const { connection, ran } = connectionWith(["a", "b", "c"]);

    runTeardowns(connection);

    expect(ran).toEqual(["a", "b", "c"]);
  });

  it("never runs the same teardown twice", () => {
    const { connection, ran } = connectionWith(["a"]);

    runTeardowns(connection, "a");
    runTeardowns(connection, "a");
    runTeardowns(connection);

    expect(ran).toEqual(["a"]);
  });

  it("keeps going when one teardown throws", () => {
    // These hand back bounded resources. A half-completed teardown is the
    // leak this exists to close.
    const connection = {};
    const ran: string[] = [];
    rememberTeardown(
      connection,
      "a",
      new Set<() => void>([
        () => {
          throw new Error("cleanup blew up");
        },
        () => ran.push("second"),
      ]),
    );

    expect(() => runTeardowns(connection)).not.toThrow();
    expect(ran).toEqual(["second"]);
  });

  it("drains an earlier registration when an operation id is reused", () => {
    const connection = {};
    const ran: string[] = [];
    rememberTeardown(connection, "x", new Set([() => ran.push("first")]));
    rememberTeardown(connection, "x", new Set([() => ran.push("second")]));

    expect(ran).toEqual(["first"]);
    runTeardowns(connection);
    expect(ran).toEqual(["first", "second"]);
  });

  it("is a no-op for a connection it has never seen", () => {
    expect(runTeardowns({})).toBe(0);
  });

  /**
   * The socket's close listener is attached on the first registration for a
   * connection, so this answering wrongly would either attach one listener per
   * subscription or none at all.
   */
  it("claims the close listener once per connection, even after its operations drain", () => {
    const connection = {};

    expect(claimCloseListener(connection)).toBe(true);

    rememberTeardown(connection, "a", new Set<() => void>([() => {}]));
    runTeardowns(connection, "a");

    // The socket is still open with its listener attached; a new subscription
    // on it must not add a second one.
    expect(claimCloseListener(connection)).toBe(false);
    expect(claimCloseListener({})).toBe(true);
  });

  it("reports whether a connection is already tracked", () => {
    const connection = {};

    expect(hasTeardowns(connection)).toBe(false);

    rememberTeardown(connection, "a", new Set<() => void>([() => {}]));
    expect(hasTeardowns(connection)).toBe(true);

    runTeardowns(connection);
    // Forgotten once drained, so a reconnect on a fresh connection object
    // starts clean.
    expect(hasTeardowns(connection)).toBe(false);
  });
});

describe("operations on a connection that already closed", () => {
  it("are torn down the moment they register", () => {
    // graphql-ws finishes an onSubscribe it was in the middle of when the
    // socket closed; its teardown would otherwise wait for a close that is
    // already over.
    const connection = {};
    markConnectionClosed(connection);

    let ran = 0;
    rememberTeardown(connection, "late", new Set([() => (ran += 1)]));

    expect(ran).toBe(1);
    expect(hasTeardowns(connection)).toBe(false);
  });

  it("run a cleanup the resolver adds after the close drained its set", () => {
    // The slot-leak race: the set is registered, the socket closes while the
    // subscribe resolver awaits its membership check, and the resolver then
    // takes a slot and adds its release to the already-drained set.
    const connection = {};
    const cleanups = new Set<() => void>();
    rememberTeardown(connection, "op", cleanups);

    markConnectionClosed(connection);

    let released = 0;
    addSubscriptionCleanup(cleanups, () => (released += 1));

    expect(released).toBe(1);
  });
});

describe("closeSocketsForResync", () => {
  // The browser's graphql-ws client retries a non-fatal close, and its
  // reconnect is what triggers every catch-up the client has.
  it("closes every client with the retryable resync code", () => {
    const clients = [{ close: vi.fn() }, { close: vi.fn() }];

    expect(closeSocketsForResync(clients)).toBe(2);
    for (const client of clients) {
      expect(client.close).toHaveBeenCalledWith(
        RESYNC_CLOSE_CODE,
        expect.any(String),
      );
    }
    expect(RESYNC_CLOSE_CODE).toBe(1012);
  });
});

describe("SESSION_REVOKED_CLOSE_CODE", () => {
  // The socket is closed so the client reconnects with its current cookie. A
  // code graphql-ws's client treats as fatal (4401 Unauthorized is on that
  // list) would instead end live updates on that tab for good.
  it("is the Forbidden close graphql-ws's client retries, not the fatal Unauthorized", () => {
    expect(SESSION_REVOKED_CLOSE_CODE).toBe(CloseCode.Forbidden);
    expect(SESSION_REVOKED_CLOSE_CODE).not.toBe(CloseCode.Unauthorized);
  });
});

describe("ConnectionCounter", () => {
  it("refuses past the limit and frees a slot on release", () => {
    const counter = new ConnectionCounter(2);
    const a = counter.tryAcquire("1.2.3.4");
    const b = counter.tryAcquire("1.2.3.4");

    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(counter.tryAcquire("1.2.3.4")).toBeNull();
    expect(counter.tryAcquire("5.6.7.8")).not.toBeNull();

    a!();
    a!();
    expect(counter.count("1.2.3.4")).toBe(1);
    expect(counter.tryAcquire("1.2.3.4")).not.toBeNull();
  });
});

describe("attachSubscriptionServer limits", () => {
  async function listen(counter = new ConnectionCounter(50)) {
    const server = createServer();
    const wsServer = attachSubscriptionServer(server, counter);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const url = `ws://127.0.0.1:${port}/graphql`;
    const close = () =>
      new Promise<void>((resolve) => {
        for (const client of wsServer.clients) client.terminate();
        wsServer.close();
        server.close(() => resolve());
      });

    return { url, close, counter };
  }

  function open(url: string): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, "graphql-transport-ws");
      socket.once("open", () => resolve(socket));
      socket.once("error", reject);
    });
  }

  it("closes a socket that sends a message over the payload cap, before parsing it", async () => {
    const { url, close } = await listen();
    try {
      const socket = await open(url);
      const closed = new Promise<number>((resolve) =>
        socket.once("close", (code) => resolve(code)),
      );

      socket.send("x".repeat(MAX_WS_PAYLOAD_BYTES + 1));

      expect(await closed).toBe(1009);
    } finally {
      await close();
    }
  });

  /** Opens a socket, completes the graphql-ws handshake, resolves when acked. */
  async function handshake(url: string): Promise<WebSocket> {
    const socket = await open(url);
    await new Promise<void>((resolve) => {
      socket.on("message", (raw) => {
        if (JSON.parse(String(raw)).type === "connection_ack") resolve();
      });
      socket.send(JSON.stringify({ type: "connection_init" }));
    });
    return socket;
  }

  it("answers a query that does not parse on that operation, without closing the socket", async () => {
    const { url, close } = await listen();
    try {
      const socket = await handshake(url);
      const closes: number[] = [];
      socket.on("close", (code) => closes.push(code));
      const reply = new Promise<{ type: string; id: string }>((resolve) => {
        socket.on("message", (raw) => {
          const message = JSON.parse(String(raw));
          if (message.id === "bad") resolve(message);
        });
      });

      socket.send(
        JSON.stringify({
          id: "bad",
          type: "subscribe",
          payload: { query: "subscription {" },
        }),
      );

      expect((await reply).type).toBe("error");
      await new Promise((r) => setTimeout(r, 50));
      // Not graphql-ws's 4500, which its client treats as fatal forever.
      expect(closes).toEqual([]);
      expect(socket.readyState).toBe(WebSocket.OPEN);
      socket.close();
    } finally {
      await close();
    }
  });

  it("closes with the retryable 1013 when building an operation fails unexpectedly", async () => {
    const real = yoga.getEnveloped.bind(yoga);
    const spy = vi.spyOn(yoga, "getEnveloped").mockImplementation(((
      ...args: Parameters<typeof real>
    ) => ({
      ...real(...args),
      contextFactory: async () => {
        throw new Error("connection pool exhausted");
      },
    })) as typeof real);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { url, close } = await listen();
    try {
      const socket = await handshake(url);
      const closed = new Promise<number>((resolve) =>
        socket.once("close", (code) => resolve(code)),
      );
      socket.send(
        JSON.stringify({
          id: "1",
          type: "subscribe",
          payload: {
            query: `subscription { campaignChatMessage(campaignId: "c") { id } }`,
          },
        }),
      );
      expect(await closed).toBe(TRY_AGAIN_CLOSE_CODE);
    } finally {
      spy.mockRestore();
      error.mockRestore();
      await close();
    }
  });

  it("refuses a connection past the per-address cap and frees it on close", async () => {
    const { url, close, counter } = await listen(new ConnectionCounter(1));
    try {
      const first = await open(url);

      await expect(open(url)).rejects.toThrow(/429/);

      const closed = new Promise<void>((resolve) =>
        first.once("close", () => resolve()),
      );
      first.close();
      await closed;
      await vi.waitFor(() => expect(counter.count("127.0.0.1")).toBe(0));

      const again = await open(url);
      again.close();
    } finally {
      await close();
    }
  });
});

describe("isWithheldEvent", () => {
  it("is true for an event whose every root field resolved to null", () => {
    expect(isWithheldEvent({ data: { campaignChatMessage: null } })).toBe(true);
  });

  it("is false for a delivered row", () => {
    expect(
      isWithheldEvent({ data: { campaignChatMessage: { id: "m1" } } }),
    ).toBe(false);
  });

  it("is false for an error, which the client must see", () => {
    expect(
      isWithheldEvent({
        data: { campaignChatMessage: null },
        errors: [{ message: "boom" }],
      }),
    ).toBe(false);
  });

  it("is false for anything without a data object", () => {
    expect(isWithheldEvent({ data: null })).toBe(false);
    expect(isWithheldEvent({ data: {} })).toBe(false);
    expect(isWithheldEvent(null)).toBe(false);
  });
});

describe("dropWithheldEvents", () => {
  async function* events() {
    yield { data: { campaignChatMessage: { id: "visible-1" } } };
    // A whisper this subscriber is not party to: resolve returned null.
    yield { data: { campaignChatMessage: null } };
    yield { data: { campaignChatMessage: { id: "visible-2" } } };
  }

  it("removes withheld frames so the socket carries nothing for them", async () => {
    const stream = dropWithheldEvents(events()) as AsyncIterable<unknown>;
    const seen: unknown[] = [];
    for await (const event of stream) {
      seen.push(event);
    }
    expect(seen).toEqual([
      { data: { campaignChatMessage: { id: "visible-1" } } },
      { data: { campaignChatMessage: { id: "visible-2" } } },
    ]);
  });

  it("passes a single (non-stream) result through untouched", () => {
    const result = { errors: [{ message: "refused" }] };
    expect(dropWithheldEvents(result)).toBe(result);
  });

  it("forwards return() to the source, so unsubscribing still tears down", async () => {
    let returned = false;
    const source: AsyncIterableIterator<unknown> = {
      next: () => new Promise(() => {}),
      return: async () => {
        returned = true;
        return { done: true, value: undefined };
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
    const stream = dropWithheldEvents(source) as AsyncIterableIterator<unknown>;
    void stream.next();
    await stream.return?.();
    expect(returned).toBe(true);
  });
});

describe("closeForRetry", () => {
  it("closes an open socket with 1013, a code graphql-ws's client retries", () => {
    const socket = { readyState: 1, CLOSING: 2, close: vi.fn() };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    closeForRetry(socket, new Error("x"));
    closeForRetry({ ...socket, readyState: 2 }, new Error("y"));
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(socket.close).toHaveBeenCalledWith(1013, "Try again later");
    error.mockRestore();
  });

  it("is not one of the codes graphql-ws's client gives up on", () => {
    expect(Object.values(CloseCode)).not.toContain(TRY_AGAIN_CLOSE_CODE);
  });
});

describe("TokenBucket", () => {
  it("allows a burst, then refills over time", () => {
    let now = 0;
    const bucket = new TokenBucket(3, 1, () => now);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([
      true,
      true,
      true,
    ]);
    expect(bucket.take()).toBe(false);
    now = 1000;
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });
});

describe("allowSubscribe", () => {
  it("caps subscribes per connection without affecting another", () => {
    const a = {};
    const b = {};
    let allowed = 0;
    for (let i = 0; i < 300; i++) {
      if (allowSubscribe(a)) allowed += 1;
    }
    expect(allowed).toBeLessThan(140);
    expect(allowSubscribe(b)).toBe(true);
  });
});
