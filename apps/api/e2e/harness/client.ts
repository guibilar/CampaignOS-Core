import { createClient, type Client as WsClient } from "graphql-ws";
import WebSocket from "ws";

import type { ApiServer } from "./servers";

export interface GraphQLErrorShape {
  message: string;
  extensions?: { code?: string };
}

export class GraphQLRequestError extends Error {
  constructor(readonly errors: GraphQLErrorShape[]) {
    super(
      errors
        .map((e) => `${e.extensions?.code ?? "?"}: ${e.message}`)
        .join("; "),
    );
  }

  get code(): string | undefined {
    return this.errors[0]?.extensions?.code;
  }
}

/** A timestamped delivery on one subscription. */
export interface Delivery<T> {
  at: number;
  data: T;
}

/**
 * Everything one subscription has delivered, in order, with a consume cursor
 * so a test can say "the next matching event" and "nothing else matching".
 */
export class Stream<T = Record<string, unknown>> {
  readonly deliveries: Delivery<T>[] = [];
  readonly errors: unknown[] = [];
  completed = false;
  private consumed = new Set<number>();
  private wake: (() => void) | null = null;

  constructor(
    readonly label: string,
    private readonly stop: () => void,
  ) {}

  push(data: T): void {
    this.deliveries.push({ at: Date.now(), data });
    this.wake?.();
  }

  fail(error: unknown): void {
    this.errors.push(error);
    this.wake?.();
  }

  /** Marks everything delivered so far as seen. */
  drain(): void {
    this.deliveries.forEach((_, i) => this.consumed.add(i));
  }

  private findUnconsumed(pred: (data: T) => boolean): number {
    return this.deliveries.findIndex(
      (d, i) => !this.consumed.has(i) && pred(d.data),
    );
  }

  /** Resolves with the first unseen delivery matching `pred`, and consumes it. */
  async take(
    pred: (data: T) => boolean = () => true,
    timeoutMs = 2_000,
  ): Promise<Delivery<T>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.findUnconsumed(pred);
      if (index >= 0) {
        this.consumed.add(index);
        return this.deliveries[index]!;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(
          `[${this.label}] no matching delivery within ${timeoutMs}ms. ` +
            `Errors: ${JSON.stringify(this.errors)}. Unseen deliveries: ${JSON.stringify(
              this.deliveries
                .filter((_, i) => !this.consumed.has(i))
                .map((d) => d.data),
            )}`,
        );
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
  }

  /** Waits `ms`, then asserts nothing unseen matches `pred`. */
  async none(pred: (data: T) => boolean = () => true, ms = 600): Promise<void> {
    await new Promise((r) => setTimeout(r, ms));
    const index = this.findUnconsumed(pred);
    if (index >= 0) {
      throw new Error(
        `[${this.label}] unexpected delivery: ${JSON.stringify(this.deliveries[index]!.data)}`,
      );
    }
  }

  count(pred: (data: T) => boolean = () => true): number {
    return this.deliveries.filter((d) => pred(d.data)).length;
  }

  unsubscribe(): void {
    this.stop();
  }
}

export interface CloseRecord {
  at: number;
  code: number;
  reason: string;
}

/**
 * One signed-in user, as a browser tab would be: plain HTTP for queries and
 * mutations, and ONE multiplexed graphql-ws socket per server for every
 * subscription — retried forever, resubscribing on reconnect, exactly like
 * apps/web's urqlClient.
 */
export class TestUser {
  token = "";
  private sockets = new Map<ApiServer, WsClient>();
  readonly closes: CloseRecord[] = [];
  connectedCount = 0;

  constructor(
    readonly label: string,
    readonly email: string,
    readonly password: string,
    readonly id: string,
    public server: ApiServer,
  ) {}

  async login(server: ApiServer = this.server): Promise<string> {
    const result = await gqlAt<{ login: { token: string } }>(
      server,
      null,
      `mutation($input: LoginInput!) { login(input: $input) { token } }`,
      { input: { email: this.email, password: this.password } },
    );
    this.token = result.login.token;
    return this.token;
  }

  gql<T = Record<string, unknown>>(
    query: string,
    variables: Record<string, unknown> = {},
    server: ApiServer = this.server,
  ): Promise<T> {
    return gqlAt<T>(server, this.token, query, variables);
  }

  /** Resolves with the error a request fails with; throws if it succeeds. */
  async gqlError(
    query: string,
    variables: Record<string, unknown> = {},
    server: ApiServer = this.server,
  ): Promise<GraphQLRequestError> {
    try {
      await this.gql(query, variables, server);
    } catch (error) {
      if (error instanceof GraphQLRequestError) {
        return error;
      }
      throw error;
    }
    throw new Error(`[${this.label}] expected request to fail: ${query}`);
  }

  socket(server: ApiServer = this.server): WsClient {
    let client = this.sockets.get(server);
    if (client) {
      return client;
    }

    // Read at connect time rather than captured, so a reconnect after a
    // re-login presents the new token, as a browser's cookie would.
    const currentToken = () => this.token;
    class AuthedWebSocket extends WebSocket {
      constructor(url: string, protocols?: string | string[]) {
        super(url, protocols, {
          headers: { authorization: `Bearer ${currentToken()}` },
        });
      }
    }

    client = createClient({
      url: server.wsUrl,
      webSocketImpl: AuthedWebSocket,
      lazy: false,
      retryAttempts: Infinity,
      shouldRetry: () => true,
      retryWait: async () => {
        await new Promise((r) => setTimeout(r, 250));
      },
      on: {
        connected: () => {
          this.connectedCount += 1;
        },
        closed: (event) => {
          const e = event as { code?: number; reason?: string };
          this.closes.push({
            at: Date.now(),
            code: e.code ?? 0,
            reason: e.reason ?? "",
          });
        },
      },
    });
    this.sockets.set(server, client);
    return client;
  }

  subscribe<T = Record<string, unknown>>(
    label: string,
    query: string,
    variables: Record<string, unknown>,
    server: ApiServer = this.server,
  ): Stream<T> {
    const client = this.socket(server);
    let dispose: () => void = () => {};
    const stream = new Stream<T>(`${this.label}/${label}`, () => dispose());
    dispose = client.subscribe<T>(
      { query, variables },
      {
        next: (value) => {
          if (value.errors) {
            stream.fail(value.errors);
            return;
          }
          stream.push(value.data as T);
        },
        error: (error) => stream.fail(error),
        complete: () => {
          stream.completed = true;
        },
      },
    );
    return stream;
  }

  /** Closes this user's sockets (all servers); the next subscribe reopens. */
  async disconnect(server?: ApiServer): Promise<void> {
    for (const [s, client] of [...this.sockets.entries()]) {
      if (server && s !== server) continue;
      await client.dispose();
      this.sockets.delete(s);
    }
  }
}

export async function gqlAt<T>(
  server: ApiServer,
  token: string | null,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch(server.httpUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as {
    data?: T;
    errors?: GraphQLErrorShape[];
  };
  if (body.errors?.length) {
    throw new GraphQLRequestError(body.errors);
  }
  return body.data as T;
}

/** GraphQL multipart upload of one file (the spec apps/web uses). */
export async function uploadAt<T>(
  server: ApiServer,
  token: string,
  query: string,
  variables: Record<string, unknown>,
  fileVariable: string,
  file: { name: string; type: string; bytes: Uint8Array<ArrayBuffer> },
): Promise<T> {
  const form = new FormData();
  form.append(
    "operations",
    JSON.stringify({
      query,
      variables: { ...variables, [fileVariable]: null },
    }),
  );
  form.append("map", JSON.stringify({ "0": [`variables.${fileVariable}`] }));
  form.append("0", new Blob([file.bytes], { type: file.type }), file.name);
  const response = await fetch(server.httpUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      // Yoga refuses multipart without a CSRF-ish header from browsers; a
      // bearer token already proves this is not a cross-site form post.
      "apollo-require-preflight": "true",
    },
    body: form,
  });
  const body = (await response.json()) as {
    data?: T;
    errors?: GraphQLErrorShape[];
  };
  if (body.errors?.length) {
    throw new GraphQLRequestError(body.errors);
  }
  return body.data as T;
}

/** Lets the server register freshly opened subscriptions before publishing. */
export function settle(ms = 500): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** A 1x1 PNG. */
export const PNG_1X1 = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);
