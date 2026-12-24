import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { useDiceRoller } from "./useDiceRoller";
import { RollDiceDocument, SessionsDocument } from "../gql/graphql";
import { unlockDiceRollAudio } from "../lib/diceRollSound";
import { resetRollSessionChoices } from "../lib/rollSessionChoice";
import { act } from "@testing-library/react";
import {
  LiveUpdatesContext,
  type LiveUpdatesValue,
} from "../lib/LiveUpdatesContext";

vi.mock("urql", () => ({
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock("../lib/diceRollSound", () => ({
  unlockDiceRollAudio: vi.fn(),
}));

const ROLL_RESULT = {
  data: {
    rollDice: {
      groups: [{ sides: 100, count: 1, sign: 1, results: [42] }],
      total: 42,
    },
  },
};

function setup({
  sessions = [] as { id: string; sessionNumber: number; status: string }[],
  rollDice = vi.fn().mockResolvedValue(ROLL_RESULT),
  error = undefined as { graphQLErrors: unknown[] } | undefined,
  reexecuteSessions = vi.fn(),
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === SessionsDocument) {
      return [
        { data: { sessions }, fetching: false, stale: false },
        reexecuteSessions,
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === RollDiceDocument) {
      return [{ fetching: false, error, stale: false }, rollDice];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);
  return { rollDice, reexecuteSessions };
}

describe("useDiceRoller", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRollSessionChoices();
  });

  // A writer running a private side scene and the main table at once: no
  // guess, since the wrong one files a private roll where everyone reads it.
  it("refuses a writer's roll until they choose between live sessions, then uses the choice", async () => {
    const { rollDice } = setup({
      sessions: [
        { id: "sess-5", sessionNumber: 5, status: "IN_PROGRESS" },
        { id: "sess-6", sessionNumber: 6, status: "IN_PROGRESS" },
      ],
    });
    const { result } = renderHook(() =>
      useDiceRoller("camp-1", { isWriter: true }),
    );

    expect(result.current.needsSessionChoice).toBe(true);
    await expect(
      result.current.roll({ groups: [{ sides: 6, count: 1 }] }),
    ).rejects.toThrow(/choose which one/);
    expect(rollDice).not.toHaveBeenCalled();

    act(() => result.current.chooseSession("sess-5"));
    await result.current.roll({ groups: [{ sides: 6, count: 1 }] });
    expect(rollDice).toHaveBeenCalledWith({
      input: expect.objectContaining({ sessionId: "sess-5" }),
    });
  });

  it("attaches the session that is in progress, preferring the newest when several are", async () => {
    const { rollDice } = setup({
      sessions: [
        { id: "sess-3", sessionNumber: 3, status: "IN_PROGRESS" },
        { id: "sess-7", sessionNumber: 7, status: "IN_PROGRESS" },
        { id: "sess-9", sessionNumber: 9, status: "COMPLETED" },
      ],
    });
    const { result } = renderHook(() => useDiceRoller("camp-1"));

    await result.current.roll({ groups: [{ sides: 100, count: 1 }] });

    expect(rollDice).toHaveBeenCalledWith({
      input: expect.objectContaining({
        campaignId: "camp-1",
        sessionId: "sess-7",
      }),
    });
  });

  it("rolls session-less when no session is in progress", async () => {
    const { rollDice } = setup({
      sessions: [{ id: "sess-1", sessionNumber: 1, status: "COMPLETED" }],
    });
    const { result } = renderHook(() => useDiceRoller("camp-1"));

    await result.current.roll({ groups: [{ sides: 6, count: 3 }] });

    expect(rollDice).toHaveBeenCalledWith({
      input: expect.objectContaining({ sessionId: undefined }),
    });
  });

  // Browsers only honour an audio unlock made inside the triggering
  // gesture's own synchronous call stack, so this cannot move to after the
  // mutation — and a caller must be able to `await roll(...)` straight from
  // its handler and still get the unlock.
  it("unlocks the roll sound before the mutation is sent, not after", async () => {
    const order: string[] = [];
    vi.mocked(unlockDiceRollAudio).mockImplementation(() => {
      order.push("unlock");
    });
    const rollDice = vi.fn().mockImplementation(() => {
      order.push("mutate");
      return Promise.resolve(ROLL_RESULT);
    });
    setup({ rollDice });
    const { result } = renderHook(() => useDiceRoller("camp-1"));

    await result.current.roll({ groups: [{ sides: 20, count: 1 }] });

    expect(order).toEqual(["unlock", "mutate"]);
  });

  it("drops an empty entityId rather than sending one, and normalizes the result's signs", async () => {
    const { rollDice } = setup();
    const { result } = renderHook(() => useDiceRoller("camp-1"));

    const rolled = await result.current.roll({
      groups: [{ sides: 100, count: 1 }],
      entityId: "",
    });

    expect(rollDice).toHaveBeenCalledWith({
      input: expect.objectContaining({ entityId: undefined }),
    });
    expect(rolled).toEqual({
      groups: [{ sides: 100, count: 1, sign: 1, results: [42] }],
      total: 42,
    });
  });

  it("throws a single shared message when the roll fails", async () => {
    const rollDice = vi
      .fn()
      .mockResolvedValue({ data: null, error: undefined });
    setup({ rollDice });
    const { result } = renderHook(() => useDiceRoller("camp-1"));

    await expect(
      result.current.roll({ groups: [{ sides: 6, count: 1 }] }),
    ).rejects.toThrow("Couldn't roll dice.");
  });

  it("re-reads the sessions when one is started, paused or finalized", () => {
    const { reexecuteSessions } = setup();
    let live: LiveUpdatesValue = { seq: 0, changes: [] };
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(LiveUpdatesContext.Provider, { value: live }, children);
    const { rerender } = renderHook(() => useDiceRoller("camp-1"), {
      wrapper,
    });
    expect(reexecuteSessions).not.toHaveBeenCalled();

    live = {
      seq: 1,
      changes: [
        {
          seq: 1,
          resource: "SESSION",
          action: "UPDATED",
          id: "sess-1",
          actorUserId: "st-1",
        },
      ],
    };
    rerender();

    expect(reexecuteSessions).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });
});
