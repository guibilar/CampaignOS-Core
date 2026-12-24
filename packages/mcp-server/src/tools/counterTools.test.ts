import { describe, expect, it, vi } from "vitest";

import {
  ADVANCE_COUNTER,
  GET_COUNTER,
  REGRESS_COUNTER,
  SET_COUNTER_PROGRESS,
} from "../client/operations";
import { advanceCounter } from "./writeTools";
import type { ToolContext } from "./types";

/**
 * A context whose client answers each document from a lookup, and records
 * what it was asked for.
 */
function contextFor(responses: Record<string, unknown>) {
  const request = vi.fn(async (document: string) => {
    const match = Object.entries(responses).find(
      ([key]) => key === document.trim(),
    );

    return match ? match[1] : {};
  });

  return {
    context: {
      client: { request },
      allowedRoots: [],
    } as unknown as ToolContext,
    request,
  };
}

function counter(filled: number, stepCount: number) {
  return { id: "k1", filled, stepCount };
}

describe("advance_counter", () => {
  it("uses the atomic advance mutation for a single step forward", async () => {
    const { context, request } = contextFor({
      [ADVANCE_COUNTER.trim()]: { advanceCounter: counter(2, 6) },
    });

    const result = await advanceCounter.handler({ id: "k1" }, context);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].trim()).toBe(ADVANCE_COUNTER.trim());
    expect(result.data).toEqual(counter(2, 6));
  });

  it("uses the atomic regress mutation for a single step back", async () => {
    const { context, request } = contextFor({
      [REGRESS_COUNTER.trim()]: { regressCounter: counter(1, 6) },
    });

    const result = await advanceCounter.handler({ id: "k1", by: -1 }, context);

    expect(request.mock.calls[0][0].trim()).toBe(REGRESS_COUNTER.trim());
    expect(result.data).toEqual(counter(1, 6));
  });

  it("sets progress absolutely when given `to`", async () => {
    const { context, request } = contextFor({
      [SET_COUNTER_PROGRESS.trim()]: { setCounterProgress: counter(4, 6) },
    });

    await advanceCounter.handler({ id: "k1", to: 4 }, context);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1]).toEqual({ id: "k1", filled: 4 });
  });

  it("reads current progress to resolve a multi-step move", async () => {
    const { context, request } = contextFor({
      [GET_COUNTER.trim()]: { counter: counter(1, 6) },
      [SET_COUNTER_PROGRESS.trim()]: { setCounterProgress: counter(4, 6) },
    });

    await advanceCounter.handler({ id: "k1", by: 3 }, context);

    expect(request.mock.calls[0][0].trim()).toBe(GET_COUNTER.trim());
    expect(request.mock.calls[1][1]).toEqual({ id: "k1", filled: 4 });
  });

  it("clamps a multi-step move to the end instead of erroring", async () => {
    // setCounterProgress validates its argument where advance/regress clamp
    // silently. Without clamping here, "advance by 3" on a clock with two
    // steps left would fail rather than completing it — a difference the
    // model cannot see from the tool description.
    const { context, request } = contextFor({
      [GET_COUNTER.trim()]: { counter: counter(4, 6) },
      [SET_COUNTER_PROGRESS.trim()]: { setCounterProgress: counter(6, 6) },
    });

    await advanceCounter.handler({ id: "k1", by: 5 }, context);

    expect(request.mock.calls[1][1]).toEqual({ id: "k1", filled: 6 });
  });

  it("clamps a multi-step move back at zero", async () => {
    const { context, request } = contextFor({
      [GET_COUNTER.trim()]: { counter: counter(2, 6) },
      [SET_COUNTER_PROGRESS.trim()]: { setCounterProgress: counter(0, 6) },
    });

    await advanceCounter.handler({ id: "k1", by: -9 }, context);

    expect(request.mock.calls[1][1]).toEqual({ id: "k1", filled: 0 });
  });

  it("refuses `by` and `to` together rather than picking one", async () => {
    const { context } = contextFor({});

    await expect(
      advanceCounter.handler({ id: "k1", by: 1, to: 3 }, context),
    ).rejects.toThrow(/either `by` or `to`/);
  });

  it("refuses a no-op `by: 0`", async () => {
    const { context } = contextFor({});

    await expect(
      advanceCounter.handler({ id: "k1", by: 0 }, context),
    ).rejects.toThrow(/would not move the counter/);
  });

  it("reports a missing counter rather than sending a nonsense set", async () => {
    const { context, request } = contextFor({
      [GET_COUNTER.trim()]: { counter: null },
    });

    // Thrown rather than returned as a payload that merely contains the word
    // "error": server.ts turns this into a result the host sees as an error,
    // which a `{ data: { error } }` shape did not.
    await expect(
      advanceCounter.handler({ id: "gone", by: 3 }, context),
    ).rejects.toThrow("No such counter, or you cannot see it.");

    expect(request).toHaveBeenCalledTimes(1);
  });
});
