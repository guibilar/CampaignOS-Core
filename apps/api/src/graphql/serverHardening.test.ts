import { beforeAll, describe, expect, it, vi } from "vitest";
import { NoSchemaIntrospectionCustomRule } from "graphql";
import { connect, type AddressInfo } from "node:net";

type ServerModule = typeof import("./server");

/**
 * server.ts reads NODE_ENV once, at import time (via config/env), so each
 * variant has to be loaded against a reset module registry rather than by
 * flipping the variable on an already-loaded module.
 *
 * Both are loaded once up front instead of per test: importing server.ts
 * pulls in context.ts, which instantiates every repository and service
 * singleton in the API. Paying that inside an individual `it` makes the
 * test flaky under load — it is comfortably fast in isolation and blows
 * past the 5s default when the whole monorepo suite is running.
 */
let production: ServerModule;
let development: ServerModule;

async function loadServerWith(nodeEnv: string): Promise<ServerModule> {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", nodeEnv);

  return import("./server");
}

beforeAll(async () => {
  production = await loadServerWith("production");
  development = await loadServerWith("development");
  vi.unstubAllEnvs();
}, 60_000);

/** What a browser hitting GET /graphql directly would send. */
function graphiqlRequest(): Request {
  return new Request("http://localhost:4000/graphql", {
    method: "GET",
    headers: { accept: "text/html" },
  });
}

/**
 * A query with a typo'd field. `me` is a real Query field, so graphql-js
 * validation rejects `mee` with "Cannot query field ... Did you mean \"me\"?"
 * — the suggestion tail names a real schema field, which is exactly the leak
 * production must strip. (A typo of a meta-field like __typename gets no
 * suggestion, so this deliberately targets a schema-defined field.)
 */
function typoQueryRequest(): Request {
  return new Request("http://localhost:4000/graphql", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ query: "{ mee }" }),
  });
}

interface GraphQLBody {
  errors?: { message: string }[];
}

describe("production hardening", () => {
  it("does not serve the GraphiQL IDE in production", async () => {
    const response = await production.yoga.fetch(graphiqlRequest());
    const body = await response.text();

    expect(body).not.toContain("<!DOCTYPE html>");
    expect(body.toLowerCase()).not.toContain("graphiql");
  });

  it("still serves GraphiQL outside production", async () => {
    const response = await development.yoga.fetch(graphiqlRequest());

    expect(await response.text()).toContain("graphiql");
  });

  it("rejects introspection in production", () => {
    expect(production.validationRules).toContain(
      NoSchemaIntrospectionCustomRule,
    );
  });

  // The rule being in the list is not the same as it working: a real query
  // through the production server must come back refused.
  it("refuses an introspection query sent to the production server", async () => {
    const response = await production.yoga.fetch(
      new Request("http://localhost:4000/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ query: "{ __schema { queryType { name } } }" }),
      }),
    );
    const body = (await response.json()) as GraphQLBody & { data?: unknown };

    expect(body.data ?? null).toBeNull();
    expect(
      (body.errors ?? []).map((error) => error.message).join("\n"),
    ).toMatch(/introspection/i);
  });

  it("leaves introspection enabled outside production", () => {
    expect(development.validationRules).not.toContain(
      NoSchemaIntrospectionCustomRule,
    );
  });

  // Introspection is off in production, but graphql-js still names schema
  // fields one probe at a time via "Did you mean X?" on a typo'd field. That
  // suggestion must not survive into the validation error a caller sees.
  it("strips field-suggestion text from validation errors in production", async () => {
    const response = await production.yoga.fetch(typoQueryRequest());
    const body = (await response.json()) as GraphQLBody;

    expect(body.errors).toBeDefined();
    expect(body.errors?.length).toBeGreaterThan(0);
    const combined = body.errors!.map((error) => error.message).join("\n");

    expect(combined).toContain("Cannot query field");
    expect(combined).not.toContain("Did you mean");
  });

  // The suggestions are a developer convenience, so dev keeps them — the leak
  // only matters where the schema is meant to be opaque.
  it("keeps field-suggestion text in development", async () => {
    const response = await development.yoga.fetch(typoQueryRequest());
    const body = (await response.json()) as GraphQLBody;

    const combined = (body.errors ?? [])
      .map((error) => error.message)
      .join("\n");

    expect(combined).toContain("Did you mean");
  });

  /**
   * A validation rule that throws is worse than one that is wrong: yoga masks
   * the throw, so an ordinary "Cannot query field" comes back as an
   * INTERNAL_SERVER_ERROR and the caller learns nothing about their typo.
   *
   * The cost rule inspects declared field types to price lists, and graphql-js
   * type predicates *throw* — they do not return false — when the schema was
   * built against a second copy of the graphql package, which is exactly what
   * this suite's module resolution used to produce before vitest.config.ts
   * pinned graphql to one build (see queryCost.test.ts). A nested typo exercises the type
   * lookups a leaf-only one never reaches.
   */
  it("reports a nested typo as a validation error, not an internal one", async () => {
    const response = await development.yoga.fetch(
      new Request("http://localhost:4000/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ query: "{ me { nope } }" }),
      }),
    );
    const body = (await response.json()) as GraphQLBody;
    const combined = (body.errors ?? [])
      .map((error) => error.message)
      .join("\n");

    expect(combined).toContain("Cannot query field");
    expect(combined).not.toContain("Unexpected error");
  });

  // The depth cap is not a production-only control: an unbounded query is
  // just as capable of exhausting a dev database.
  it("applies the depth limit in every environment", () => {
    for (const { validationRules } of [production, development]) {
      expect(validationRules.some((rule) => rule.name === "MaxDepthRule")).toBe(
        true,
      );
    }
  });
});

/**
 * WEB_ORIGIN is an allowlist of exactly one, and the API sends
 * Access-Control-Allow-Credentials — so an Access-Control-Allow-Origin that
 * ever echoes the caller is the whole vulnerability, not a cosmetic slip.
 * vitest.setup.ts sets WEB_ORIGIN to http://localhost:5173.
 */
describe("CORS", () => {
  const ALLOWED = "http://localhost:5173";
  const ATTACKER = "https://evil.example";

  function preflight(origin: string): Request {
    return new Request("http://localhost:4000/graphql", {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
      },
    });
  }

  it("allows the configured origin with credentials", async () => {
    const response = await production.yoga.fetch(preflight(ALLOWED));

    expect(response.headers.get("access-control-allow-origin")).toBe(ALLOWED);
    expect(response.headers.get("access-control-allow-credentials")).toBe(
      "true",
    );
  });

  it("never reflects an origin it was not configured with", async () => {
    const response = await production.yoga.fetch(preflight(ATTACKER));

    expect(response.headers.get("access-control-allow-origin")).not.toBe(
      ATTACKER,
    );
  });
});

describe("cross-origin browser requests", () => {
  // Over a real socket because the check runs in requestListener, before
  // yoga — yoga.fetch would skip it.
  async function postWith(headers: string): Promise<number> {
    const { server } = production;

    await new Promise<void>((ready) => server.listen(0, ready));
    const { port } = server.address() as AddressInfo;
    const body = JSON.stringify({ query: "{ __typename }" });

    try {
      return await new Promise<number>((resolve, reject) => {
        const socket = connect(port, "127.0.0.1", () => {
          socket.write(
            "POST /graphql HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Content-Type: application/json\r\n" +
              headers +
              `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n` +
              body,
          );
        });
        let received = "";
        socket.setTimeout(5000, () => {
          socket.destroy();
          reject(new Error("timed out waiting for a status line"));
        });
        socket.on("data", (chunk) => {
          received += chunk.toString();
          const statusLine = received.match(/^HTTP\/1\.\d (\d{3})/);
          if (statusLine) {
            socket.destroy();
            resolve(Number(statusLine[1]));
          }
        });
        socket.on("error", reject);
      });
    } finally {
      await new Promise<void>((closed) => server.close(() => closed()));
    }
  }

  it("refuses a POST from a sibling subdomain carrying the cookie", async () => {
    expect(
      await postWith(
        "Origin: https://blog.localhost\r\nSec-Fetch-Site: same-site\r\nCookie: __Host-token=x\r\n",
      ),
    ).toBe(403);
  });

  it("lets the app's own origin through", async () => {
    expect(await postWith("Origin: http://localhost:5173\r\n")).toBe(200);
  });

  it("lets a non-browser client through", async () => {
    expect(await postWith("")).toBe(200);
  });
});

describe("request body cap", () => {
  // Driven over a real socket rather than through fetch for two reasons:
  // what matters is that the request is refused at the transport, before
  // graphql-yoga parses the body into memory; and undici recomputes
  // Content-Length from the body it actually sends, which is precisely the
  // header this needs to control. The body is deliberately never sent — a
  // request turned away on its declared length alone is the behaviour that
  // keeps a huge upload from ever being buffered.
  async function post(contentLength: number): Promise<number> {
    const { server } = production;

    await new Promise<void>((ready) => server.listen(0, ready));
    const { port } = server.address() as AddressInfo;

    try {
      return await new Promise<number>((resolve, reject) => {
        const socket = connect(port, "127.0.0.1", () => {
          socket.write(
            "POST /graphql HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Content-Type: application/json\r\n" +
              `Content-Length: ${contentLength}\r\n\r\n`,
          );
        });

        let received = "";
        socket.setTimeout(5000, () => {
          socket.destroy();
          reject(new Error("timed out waiting for a status line"));
        });
        socket.on("data", (chunk) => {
          received += chunk.toString();
          const statusLine = received.match(/^HTTP\/1\.\d (\d{3})/);

          if (statusLine) {
            socket.destroy();
            resolve(Number(statusLine[1]));
          }
        });
        socket.on("error", reject);
      });
    } finally {
      await new Promise<void>((closed) => server.close(() => closed()));
    }
  }

  // A chunked body carries no Content-Length, so the declared-length check
  // never sees it. These stream the body on the wire and let the transport
  // count it, which is the only place a chunked upload can be stopped before
  // graphql-yoga buffers the whole thing into memory. `bytes` is how much
  // filler we are willing to push; an over-cap run is cut off partway through
  // with a 413, so the full amount is only ever sent for an under-cap body.
  async function postChunked(bytes: number): Promise<number> {
    const { server } = production;

    await new Promise<void>((ready) => server.listen(0, ready));
    const { port } = server.address() as AddressInfo;

    try {
      return await new Promise<number>((resolve, reject) => {
        let settled = false;
        const settle = (fn: () => void): void => {
          if (!settled) {
            settled = true;
            fn();
          }
        };

        const chunk = Buffer.alloc(256 * 1024, 0x20); // a chunk of spaces
        const frame = chunk.length.toString(16) + "\r\n";
        let sent = 0;

        const socket = connect(port, "127.0.0.1", () => {
          socket.write(
            "POST /graphql HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Content-Type: application/json\r\n" +
              "Transfer-Encoding: chunked\r\n\r\n",
          );
          pump();
        });

        function pump(): void {
          while (sent < bytes && !socket.destroyed && !settled) {
            socket.write(frame);
            const ok = socket.write(chunk);
            socket.write("\r\n");
            sent += chunk.length;

            if (!ok) {
              socket.once("drain", pump);
              return;
            }
          }

          if (!settled && !socket.destroyed) {
            // Terminating zero-length chunk — only reached by an under-cap
            // body, since an over-cap one is destroyed before it gets here.
            socket.write("0\r\n\r\n");
          }
        }

        let received = "";
        socket.setTimeout(5000, () => {
          socket.destroy();
          settle(() =>
            reject(new Error("timed out waiting for a status line")),
          );
        });
        socket.on("data", (buf) => {
          received += buf.toString();
          const statusLine = received.match(/^HTTP\/1\.\d (\d{3})/);

          if (statusLine) {
            settle(() => {
              socket.destroy();
              resolve(Number(statusLine[1]));
            });
          }
        });
        // This client destroys its own socket on the status line, so an error
        // after that is expected — it is only a failure if it beats the status.
        socket.on("error", () => {
          settle(() =>
            reject(new Error("socket errored before a status line")),
          );
        });
      });
    } finally {
      await new Promise<void>((closed) => server.close(() => closed()));
    }
  }

  // Sized off MAX_REQUEST_BYTES rather than a literal. These used to be
  // hardcoded megabyte figures, which quietly stopped testing anything the
  // moment the cap moved for audio uploads: 8MB was over a 6MB cap and is
  // under a 16MB one, so the "too large" case started asserting that an
  // ordinary body is rejected.
  // A function, not a const: `production` is assigned in beforeAll, so the
  // describe body runs before it exists.
  const overCap = () => production.MAX_REQUEST_BYTES + 1024 * 1024;

  it("rejects a body larger than the cap with 413", async () => {
    expect(await post(overCap())).toBe(413);
  });

  it("lets an ordinary request through", async () => {
    expect(await post(0)).not.toBe(413);
  });

  // A query or a file-less mutation never legitimately needs the upload
  // ceiling, so JSON bodies get a much smaller one.
  it("rejects a JSON body over the non-upload cap with 413", async () => {
    expect(production.MAX_JSON_REQUEST_BYTES).toBeLessThan(
      production.MAX_REQUEST_BYTES,
    );
    expect(await post(production.MAX_JSON_REQUEST_BYTES + 1)).toBe(413);
  });

  // KAN-233: a chunked body has no Content-Length for the fast-path check to
  // read, so before the fix it streamed straight past the cap into yoga.
  it("rejects a chunked body larger than the cap with 413", async () => {
    expect(await postChunked(overCap())).toBe(413);
  });

  it("lets an ordinary chunked body through", async () => {
    expect(await postChunked(1024)).not.toBe(413);
  });

  // The refusal has to be readable, not just sent. Closing the socket while
  // the client is still writing resets the connection, and a reset makes the
  // client discard the 413 it had not read yet — it saw EPIPE/ECONNRESET
  // instead. This client never reads until it has finished sending, which is
  // what an ordinary HTTP client uploading a body does.
  it("keeps the 413 readable for a client that is still sending", async () => {
    const { server } = production;

    await new Promise<void>((ready) => server.listen(0, ready));
    const { port } = server.address() as AddressInfo;

    try {
      const outcome = await new Promise<string>((resolve) => {
        const bytes = production.MAX_JSON_REQUEST_BYTES + 4 * 1024 * 1024;
        const chunk = Buffer.alloc(64 * 1024, 0x20);
        const frame = chunk.length.toString(16) + "\r\n";
        let sent = 0;
        let received = "";
        let failure = "";

        const socket = connect(port, "127.0.0.1", () => {
          socket.write(
            "POST /graphql HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Content-Type: application/json\r\n" +
              "Transfer-Encoding: chunked\r\n\r\n",
          );

          // Paced, so the server has answered long before the body is done.
          const pump = (): void => {
            if (socket.destroyed) {
              return;
            }
            if (sent >= bytes) {
              socket.write("0\r\n\r\n");
              return;
            }
            socket.write(frame);
            socket.write(chunk);
            socket.write("\r\n");
            sent += chunk.length;
            setTimeout(pump, 1);
          };
          pump();
        });

        socket.on("data", (buf) => {
          received += buf.toString();
        });
        socket.on("error", (error: NodeJS.ErrnoException) => {
          failure = `${error.code} after ${sent} bytes`;
        });
        socket.on("close", () => {
          resolve(failure || received.slice(0, 12));
        });
      });

      expect(outcome).toBe("HTTP/1.1 413");
    } finally {
      await new Promise<void>((closed) => server.close(() => closed()));
    }
  }, 20_000);
});

/**
 * graphql-js's OverlappingFieldsCanBeMerged rule is quadratic in repeated
 * same-named fields. Before the cost rule ran in a pass of its own, a 60KB
 * body of `me{id}` held the event loop for ~8s per request, unauthenticated.
 */
describe("validation cost", () => {
  function graphqlPost(query: string): Request {
    return new Request("http://localhost:4000/graphql", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ query }),
    });
  }

  it("refuses a 60KB repeated-field query quickly", async () => {
    const query = `{ ${"me{id} ".repeat(9_000)}}`;
    expect(query.length).toBeGreaterThan(60_000);

    const started = performance.now();
    const response = await production.yoga.fetch(graphqlPost(query));
    const elapsed = performance.now() - started;
    const body = (await response.json()) as GraphQLBody;

    expect(body.errors?.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(2_000);
  });

  it("refuses a repeated-field query that stays under the token cap quickly", async () => {
    // ~4 tokens per field: under MAX_QUERY_TOKENS, so this one reaches
    // validation, where the cost rule has to stop it on its own.
    const query = `{ ${"me{id} ".repeat(1_200)}}`;

    const started = performance.now();
    const response = await production.yoga.fetch(graphqlPost(query));
    const elapsed = performance.now() - started;
    const body = (await response.json()) as GraphQLBody;

    expect(body.errors?.map((e) => e.message).join("\n")).toMatch(
      /exceeds the maximum/,
    );
    expect(elapsed).toBeLessThan(2_000);
  });
});

describe("transport", () => {
  // Over SSE a subscription's slot was only released by the generator's
  // `finally`, which a quiet channel never reaches — abandoned streams used up
  // a user's allowance. Subscriptions belong to the WebSocket path.
  it("refuses a subscription sent over HTTP", async () => {
    const response = await development.yoga.fetch(
      new Request("http://localhost:4000/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify({
          query:
            'subscription { campaignTimerChanged(campaignId: "c1") { kind } }',
        }),
      }),
    );
    const text = await response.text();

    expect(text).toContain("WebSocket transport only");
  });

  it("does not refuse a query", async () => {
    const response = await development.yoga.fetch(
      new Request("http://localhost:4000/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ query: "{ me { nope } }" }),
      }),
    );
    const text = await response.text();

    // Reaches validation, as any query does; only subscriptions stop early.
    expect(text).toContain("Cannot query field");
    expect(text).not.toContain("WebSocket transport only");
  });
});

describe("validation-cost documents", () => {
  async function postQuery(query: string): Promise<{
    ms: number;
    messages: string[];
  }> {
    const started = performance.now();
    const response = await production.yoga.fetch(
      new Request("http://localhost:4000/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ query }),
      }),
    );
    const body = (await response.json()) as GraphQLBody;
    return {
      ms: performance.now() - started,
      messages: (body.errors ?? []).map((error) => error.message),
    };
  }

  it("refuses an unused fragment before the quadratic standard rules run", async () => {
    const spam = Array.from({ length: 1200 }, () => "me{id}").join(" ");
    const { ms, messages } = await postQuery(
      `query{me{id}} fragment F on Query{ ${spam} }`,
    );
    expect(messages.join("\n")).toContain('Fragment "F" is never used');
    expect(ms).toBeLessThan(200);
  });

  it("prices __typename spam instead of exempting it", async () => {
    const spam = Array.from({ length: 4000 }, () => "__typename").join(" ");
    const { ms, messages } = await postQuery(`{ ${spam} }`);
    expect(messages.join("\n")).toMatch(/exceeds the maximum/);
    expect(ms).toBeLessThan(200);
  });

  it("refuses a second searchCampaign in one document", async () => {
    const { messages } = await postQuery(
      `{ a: searchCampaign(campaignId:"c", query:"x") { totalCount } b: searchCampaign(campaignId:"c", query:"y") { totalCount } }`,
    );
    expect(messages.join("\n")).toContain("`searchCampaign` at most 1");
  });
});

describe("multipart field limits", () => {
  it("refuses an oversize operations field with 413 before parsing it", async () => {
    const form = new FormData();
    form.set(
      "operations",
      JSON.stringify({
        query: "{ me { id } }",
        variables: { pad: "x".repeat(2_200_000) },
      }),
    );
    form.set("map", "{}");
    const response = await production.yoga.fetch(
      new Request("http://localhost:4000/graphql", {
        method: "POST",
        headers: {
          accept: "application/json",
          "graphql-require-preflight": "1",
        },
        body: form,
      }),
    );
    expect(response.status).toBe(413);
  });

  it("still parses an ordinary multipart operation", async () => {
    const form = new FormData();
    // A typo, so the request stops at validation (yoga.fetch carries no
    // socket for createContext) — reaching validation proves the parse.
    form.set("operations", JSON.stringify({ query: "{ nope }" }));
    form.set("map", "{}");
    const response = await development.yoga.fetch(
      new Request("http://localhost:4000/graphql", {
        method: "POST",
        headers: {
          accept: "application/json",
          "graphql-require-preflight": "1",
        },
        body: form,
      }),
    );
    const body = (await response.json()) as GraphQLBody;
    expect(
      (body.errors ?? []).map((error) => error.message).join("\n"),
    ).toContain("Cannot query field");
  });
});
