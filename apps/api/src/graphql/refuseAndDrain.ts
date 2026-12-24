import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * How long a refused request may keep sending before the connection is cut
 * anyway. The discard is free — nothing is buffered — so this only bounds how
 * long a slow or stalled sender can hold the socket.
 */
export const REFUSAL_LINGER_MS = 10_000;

interface Refusal {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Bytes of the unread request to discard before giving up on the peer. */
  maxDiscardBytes: number;
  /** Runs once the response has been ended, however the drain finished. */
  onSettled?: () => void;
}

/**
 * Answers a request whose body is being refused, in a way the client can
 * actually read.
 *
 * The answer is written at once, but the response is not *ended* until the
 * client has stopped sending. Ending it straight away does not work: with
 * `Connection: close` Node closes the socket as soon as the response
 * flushes, and closing a socket that still has unread request bytes resets
 * the connection. A reset makes the client's stack throw away what it had
 * not read yet — the refusal — so the caller saw ECONNRESET/EPIPE where a
 * 413 was sent. That is timing-dependent on Linux and routine on Windows.
 *
 * So: write the full answer (with a Content-Length, so the client knows it
 * has all of it), discard what is left of the request, and end the response —
 * which closes the socket — once the request has ended, the peer has gone,
 * the discard budget is spent, or REFUSAL_LINGER_MS has passed.
 */
export function refuseAndDrain(
  req: IncomingMessage,
  res: ServerResponse,
  refusal: Refusal,
): void {
  if (!res.headersSent && !res.writableEnded) {
    res.writeHead(refusal.status, {
      ...refusal.headers,
      "Content-Length": String(Buffer.byteLength(refusal.body)),
      Connection: "close",
    });
    res.write(refusal.body);
  }

  let settled = false;
  const settle = (cutOff: boolean): void => {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(timer);

    if (!res.writableEnded) {
      res.end();
    }
    if (cutOff) {
      // The peer is still sending past its budget; stop reading it.
      req.destroy();
    }
    refusal.onSettled?.();
  };

  const timer = setTimeout(() => settle(true), REFUSAL_LINGER_MS);
  timer.unref();

  let discarded = 0;
  req.on("data", (chunk: Buffer) => {
    discarded += chunk.length;
    if (discarded > refusal.maxDiscardBytes) {
      settle(true);
    }
  });
  req.on("end", () => settle(false));
  req.on("close", () => settle(false));
  req.on("error", () => settle(false));
  req.resume();

  if (req.readableEnded || req.destroyed) {
    settle(false);
  }
}
