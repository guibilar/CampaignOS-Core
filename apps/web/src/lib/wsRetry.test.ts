import { CloseCode, createClient } from "graphql-ws";
import { describe, expect, it, vi } from "vitest";

import {
  asRetryableClose,
  closeCodeOf,
  createRetryableWebSocket,
  isFatalForGraphqlWs,
  isPermanentClose,
  MAX_RETRY_WAIT_MS,
  RETRYABLE_STAND_IN_CODE,
  retryWaitMs,
} from "./wsRetry";

describe("isFatalForGraphqlWs", () => {
  it("matches the codes graphql-ws's client gives up on", () => {
    for (const code of [
      CloseCode.InternalServerError,
      CloseCode.InternalClientError,
      CloseCode.BadRequest,
      CloseCode.BadResponse,
      CloseCode.Unauthorized,
      CloseCode.SubprotocolNotAcceptable,
      CloseCode.SubscriberAlreadyExists,
      CloseCode.TooManyInitialisationRequests,
      1002,
      1008,
      1011,
    ]) {
      expect(isFatalForGraphqlWs(code), String(code)).toBe(true);
    }
    for (const code of [
      CloseCode.Forbidden,
      CloseCode.ConnectionInitialisationTimeout,
      CloseCode.ConnectionAcknowledgementTimeout,
      1000,
      1001,
      1006,
      1012,
      1013,
      4499,
      RETRYABLE_STAND_IN_CODE,
    ]) {
      expect(isFatalForGraphqlWs(code), String(code)).toBe(false);
    }
  });
});

describe("isPermanentClose", () => {
  it("is true for protocol disagreements, false for server hiccups", () => {
    expect(isPermanentClose(4406)).toBe(true);
    expect(isPermanentClose(4400)).toBe(true);
    expect(isPermanentClose(1002)).toBe(true);
    expect(isPermanentClose(4500)).toBe(false);
    expect(isPermanentClose(1011)).toBe(false);
    expect(isPermanentClose(4429)).toBe(false);
  });
});

describe("asRetryableClose / closeCodeOf", () => {
  it("re-codes a fatal close and keeps the real code alongside", () => {
    const recoded = asRetryableClose({ code: 4500, reason: "boom" });
    expect(recoded).toEqual({
      code: RETRYABLE_STAND_IN_CODE,
      reason: "boom",
      wasClean: undefined,
      originalCode: 4500,
    });
    expect(closeCodeOf(recoded)).toBe(4500);
  });

  it("leaves a retryable close as it is", () => {
    const event = { code: 1006, reason: "" };
    expect(asRetryableClose(event)).toBe(event);
    expect(closeCodeOf(event)).toBe(1006);
    expect(closeCodeOf(new Error("x"))).toBeNull();
  });
});

describe("retryWaitMs", () => {
  it("backs off exponentially and is capped", () => {
    expect(retryWaitMs(0, () => 0)).toBe(1_300);
    expect(retryWaitMs(2, () => 0)).toBe(4_300);
    expect(retryWaitMs(30, () => 0)).toBe(MAX_RETRY_WAIT_MS + 300);
    expect(retryWaitMs(30, () => 0.999)).toBeLessThan(
      MAX_RETRY_WAIT_MS + 1_500,
    );
  });
});

/**
 * A scriptable WebSocket: the test decides when each socket opens, what the
 * server says, and how it closes.
 */
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeSocket[] = [];
  readyState = 0;
  protocol = "graphql-transport-ws";
  private closeListener: ((event: unknown) => void) | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: string[] = [];

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }

  get onclose() {
    return this.closeListener;
  }

  set onclose(handler: ((event: unknown) => void) | null) {
    this.closeListener = handler;
  }

  send(data: string) {
    this.sent.push(data);
    if (JSON.parse(data).type === "connection_init") {
      queueMicrotask(() =>
        this.onmessage?.({ data: JSON.stringify({ type: "connection_ack" }) }),
      );
    }
  }

  close(code = 1000, reason = "") {
    this.serverClose(code, reason);
  }

  serverClose(code: number, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.closeListener?.({ code, reason, wasClean: true });
  }

  addEventListener() {}
  removeEventListener() {}
}

describe("createRetryableWebSocket with graphql-ws's real client", () => {
  async function connectionsAfter(code: number) {
    FakeSocket.instances = [];
    const shouldRetry = vi.fn(() => true);
    const client = createClient({
      url: "ws://test/graphql",
      webSocketImpl: createRetryableWebSocket(
        FakeSocket as unknown as typeof WebSocket,
      ),
      retryAttempts: Infinity,
      shouldRetry,
      retryWait: async () => {},
    });
    const error = vi.fn();
    const dispose = client.subscribe(
      { query: "subscription { x }" },
      { next: () => {}, error, complete: () => {} },
    );
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    await vi.waitFor(() =>
      expect(FakeSocket.instances[0]!.sent.length).toBeGreaterThanOrEqual(2),
    );
    FakeSocket.instances[0]!.serverClose(code, "server said so");
    await new Promise((r) => setTimeout(r, 20));
    const count = FakeSocket.instances.length;
    dispose();
    await client.dispose();
    return { count, shouldRetry, error };
  }

  it("reconnects after a 4500, which graphql-ws alone would treat as fatal", async () => {
    const { count, shouldRetry, error } = await connectionsAfter(4500);
    expect(count).toBe(2);
    expect(shouldRetry).toHaveBeenCalledWith(
      expect.objectContaining({ originalCode: 4500 }),
    );
    expect(error).not.toHaveBeenCalled();
  });

  it("still hands an ordinary close straight through", async () => {
    const { count, shouldRetry } = await connectionsAfter(1006);
    expect(count).toBe(2);
    expect(shouldRetry).toHaveBeenCalledWith(
      expect.objectContaining({ code: 1006 }),
    );
  });
});
