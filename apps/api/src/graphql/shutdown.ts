import type { Server } from "node:http";

/**
 * What graceful shutdown needs from the process, passed in so the sequence is
 * testable without real sockets, a database or `process.exit`.
 */
export interface ShutdownDeps {
  server: Pick<Server, "close" | "closeIdleConnections">;
  /** The subscription sockets still open when the signal arrives. */
  sockets: () => Iterable<ShutdownSocket>;
  closePubSub: () => Promise<void>;
  disconnectDatabase: () => Promise<void>;
  exit: (code: number) => void;
  /** How long in-flight requests get before the process exits regardless. */
  timeoutMs: number;
  log?: (message: string) => void;
  /**
   * How long a socket gets to answer the close frame before it is
   * terminated. Defaults to SOCKET_CLOSE_GRACE_MS.
   */
  socketGraceMs?: number;
}

export interface ShutdownSocket {
  close(code: number, reason: string): void;
  /** ws's hard close; present on every real socket. */
  terminate?(): void;
  readyState?: number;
}

/**
 * How long an open WebSocket gets to complete the closing handshake.
 *
 * `close()` waits for the peer's close frame — up to 30s in ws — and
 * `server.close()` waits for upgraded sockets too, so one half-open client (a
 * laptop lid closed mid-session) held the drain until the forced timeout, which
 * then exited without closing the pub/sub or Prisma. A healthy browser answers
 * in milliseconds; whatever is still open after this is terminated.
 */
export const SOCKET_CLOSE_GRACE_MS = 1_500;

/** ws's readyState for a socket that has finished closing. */
const WS_CLOSED = 3;

/**
 * 1012 "Service Restart": graphql-ws treats it as retryable, so each browser
 * reconnects — to the replacement instance — and runs the catch-up it already
 * runs after any reconnect, instead of seeing 1006 and an abrupt drop.
 */
export const SHUTDOWN_CLOSE_CODE = 1012;

/**
 * Builds the SIGTERM/SIGINT handler. `docker stop` (forwarded by dumb-init)
 * used to kill the process mid-request: a mutation half done, an upload
 * written to disk with no row behind it, the LISTEN client and Prisma's pool
 * left for Postgres to time out, every WebSocket dropped with 1006.
 *
 * Order: stop accepting connections, tell subscribers to reconnect, let
 * in-flight HTTP requests finish, then close pub/sub and the database. A
 * timer bounds the whole thing so a stuck request cannot hold a deploy.
 * Calling it twice is harmless — a second signal does not restart the
 * sequence.
 */
export function createShutdown(deps: ShutdownDeps): (signal: string) => void {
  let started = false;
  const log = deps.log ?? ((message: string) => console.log(message));

  return (signal: string) => {
    if (started) {
      return;
    }
    started = true;
    log(`[shutdown] ${signal} received; draining.`);

    const forced = setTimeout(() => {
      log("[shutdown] drain timed out; exiting.");
      deps.exit(1);
    }, deps.timeoutMs);
    forced.unref?.();

    const httpClosed = new Promise<void>((resolve) => {
      deps.server.close(() => resolve());
    });

    const sockets = [...deps.sockets()];
    for (const socket of sockets) {
      socket.close(SHUTDOWN_CLOSE_CODE, "Server shutting down");
    }
    const grace = setTimeout(() => {
      for (const socket of sockets) {
        if (socket.readyState !== WS_CLOSED) {
          socket.terminate?.();
        }
      }
    }, deps.socketGraceMs ?? SOCKET_CLOSE_GRACE_MS);
    grace.unref?.();
    // Keep-alive connections with no request in flight would otherwise hold
    // server.close() open until their idle timeout.
    deps.server.closeIdleConnections();

    void (async () => {
      let code = 0;
      try {
        await httpClosed;
        await deps.closePubSub();
        await deps.disconnectDatabase();
      } catch (error) {
        log(`[shutdown] error while draining: ${String(error)}`);
        code = 1;
      }
      clearTimeout(forced);
      clearTimeout(grace);
      deps.exit(code);
    })();
  };
}
