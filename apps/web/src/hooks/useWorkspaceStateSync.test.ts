import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import {
  useWorkspaceSaveRejection,
  useWorkspaceStateSync,
} from "./useWorkspaceStateSync";
import {
  markLocalWorkspaceWrite,
  readLocalWorkspaceWrite,
} from "../lib/workspaceClock";
import {
  MyWorkspaceStateDocument,
  SaveWorkspaceStateDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
});

function setupUrql({
  myWorkspaceState = null as {
    layout: string;
    recentEntityIds: string;
    theme?: string | null;
    preferences?: string | null;
  } | null,
  fetching = false,
  error = undefined as unknown,
} = {}) {
  const saveWorkspaceState = vi.fn().mockResolvedValue({ data: {} });

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MyWorkspaceStateDocument) {
      return [
        { data: { myWorkspaceState }, fetching, error, stale: false },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((doc: unknown) => {
    if (doc === SaveWorkspaceStateDocument) {
      return [{ fetching: false, stale: false }, saveWorkspaceState];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { saveWorkspaceState };
}

function makeTarget(
  overrides: Partial<Parameters<typeof useWorkspaceStateSync>[1]> = {},
) {
  return {
    layout: { npcs: { x: 1, y: 2, width: 3, height: 4, hidden: false, z: 1 } },
    recentIds: ["e-1"],
    theme: null,
    presets: {},
    preferences: { explorer: { viewMode: {}, sort: "name-asc" } },
    hydrateFromServer: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useWorkspaceStateSync", () => {
  it("hydrates from a saved server state on load", () => {
    setupUrql({
      myWorkspaceState: {
        layout: JSON.stringify({
          npcs: { x: 9, y: 9, width: 9, height: 9, hidden: false, z: 1 },
        }),
        recentEntityIds: JSON.stringify(["server-1"]),
      },
    });
    const target = makeTarget();

    renderHook(() => useWorkspaceStateSync("camp-1", target));

    expect(target.hydrateFromServer).toHaveBeenCalledWith(
      { npcs: { x: 9, y: 9, width: 9, height: 9, hidden: false, z: 1 } },
      ["server-1"],
      null,
      null,
      null,
    );
  });

  it("hydrates a saved personal theme override on load", () => {
    setupUrql({
      myWorkspaceState: {
        layout: JSON.stringify({}),
        recentEntityIds: JSON.stringify([]),
        theme: JSON.stringify({ presetKey: "midnight" }),
      },
    });
    const target = makeTarget();

    renderHook(() => useWorkspaceStateSync("camp-1", target));

    expect(target.hydrateFromServer).toHaveBeenCalledWith(
      {},
      [],
      { presetKey: "midnight" },
      null,
      null,
    );
  });

  it("hydrates saved UI preferences on load", () => {
    setupUrql({
      myWorkspaceState: {
        layout: JSON.stringify({}),
        recentEntityIds: JSON.stringify([]),
        preferences: JSON.stringify({
          explorer: { viewMode: { fine: "large" }, sort: "updated-desc" },
        }),
      },
    });
    const target = makeTarget();

    renderHook(() => useWorkspaceStateSync("camp-1", target));

    expect(target.hydrateFromServer).toHaveBeenCalledWith({}, [], null, null, {
      explorer: { viewMode: { fine: "large" }, sort: "updated-desc" },
    });
  });

  it("does not hydrate when the user has never saved a workspace state", () => {
    setupUrql({ myWorkspaceState: null });
    const target = makeTarget();

    renderHook(() => useWorkspaceStateSync("camp-1", target));

    expect(target.hydrateFromServer).not.toHaveBeenCalled();
  });

  it("does not hydrate while the query is still fetching", () => {
    setupUrql({ fetching: true, myWorkspaceState: null });
    const target = makeTarget();

    renderHook(() => useWorkspaceStateSync("camp-1", target));

    expect(target.hydrateFromServer).not.toHaveBeenCalled();
  });

  it("fails open on a query error — no hydration, no throw", () => {
    setupUrql({ error: new Error("network down") });
    const target = makeTarget();

    expect(() =>
      renderHook(() => useWorkspaceStateSync("camp-1", target)),
    ).not.toThrow();
    expect(target.hydrateFromServer).not.toHaveBeenCalled();
  });

  it("holds saves back after a failed load, so presets on the server are not wiped", () => {
    const { saveWorkspaceState } = setupUrql({
      error: new Error("network down"),
    });
    const target = makeTarget();

    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: target } },
    );
    rerender({
      t: makeTarget({
        layout: {
          npcs: { x: 9, y: 9, width: 3, height: 4, hidden: false, z: 1 },
        },
      }),
    });
    act(() => {
      vi.advanceTimersByTime(1500);
    });

    expect(saveWorkspaceState).not.toHaveBeenCalled();
  });

  it("retries a failed load and resumes saving once it succeeds", () => {
    const reexecute = vi.fn();
    let state: {
      data: { myWorkspaceState: null } | undefined;
      error: unknown;
    } = { data: undefined, error: new Error("network down") };
    const saveWorkspaceState = vi.fn().mockResolvedValue({ data: {} });
    vi.mocked(useQuery).mockImplementation((() => [
      { ...state, fetching: false, stale: false },
      reexecute,
    ]) as never);
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false, stale: false },
      saveWorkspaceState,
    ]) as never);

    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: makeTarget() } },
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });

    state = { data: { myWorkspaceState: null }, error: undefined };
    rerender({ t: makeTarget() });
    rerender({
      t: makeTarget({
        layout: {
          npcs: { x: 9, y: 9, width: 3, height: 4, hidden: false, z: 1 },
        },
      }),
    });
    act(() => {
      vi.advanceTimersByTime(1500);
    });

    expect(saveWorkspaceState).toHaveBeenCalledTimes(1);
  });

  it("fails open on a malformed server payload — no hydration, no throw", () => {
    setupUrql({
      myWorkspaceState: { layout: "{not json", recentEntityIds: "[]" },
    });
    const target = makeTarget();

    expect(() =>
      renderHook(() => useWorkspaceStateSync("camp-1", target)),
    ).not.toThrow();
    expect(target.hydrateFromServer).not.toHaveBeenCalled();
  });

  it("debounce-saves local changes back to the server after load has settled", () => {
    const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
    const target = makeTarget();

    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: target } },
    );

    expect(saveWorkspaceState).not.toHaveBeenCalled();

    const changed = makeTarget({
      layout: {
        npcs: { x: 50, y: 60, width: 3, height: 4, hidden: false, z: 1 },
      },
    });
    rerender({ t: changed });

    act(() => {
      vi.advanceTimersByTime(1500);
    });

    expect(saveWorkspaceState).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        // First save ever: lastSyncedLayoutRef starts empty, so the patch
        // is the full current layout — there's nothing yet to diff against.
        layout: JSON.stringify(changed.layout),
        removedWindowIds: [],
        recentEntityIds: JSON.stringify(changed.recentIds),
        theme: null,
        presets: "{}",
        preferences: JSON.stringify(target.preferences),
      },
    });
  });

  it("only patches the windows that changed since the last successful save", async () => {
    const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
    const target = makeTarget({
      layout: {
        npcs: { x: 1, y: 2, width: 3, height: 4, hidden: false, z: 1 },
        notes: { x: 5, y: 6, width: 7, height: 8, hidden: true, z: 1 },
      },
    });

    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: target } },
    );

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(saveWorkspaceState).toHaveBeenCalledTimes(1);

    // Only `npcs` changes this time — `notes` keeps the exact same object
    // reference, the way every real layout mutator leaves untouched entries.
    const movedNpcs = {
      ...target.layout,
      npcs: { x: 99, y: 2, width: 3, height: 4, hidden: false, z: 2 },
    };
    rerender({ t: makeTarget({ layout: movedNpcs }) });

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    expect(saveWorkspaceState).toHaveBeenLastCalledWith({
      input: {
        campaignId: "camp-1",
        layout: JSON.stringify({ npcs: movedNpcs.npcs }),
        removedWindowIds: [],
        // The blobs the server already holds are left out, not resent.
      },
    });
  });

  it("keeps the diff baseline at the newest request when responses arrive out of order", async () => {
    const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
    const resolvers: Array<(value: { data: object }) => void> = [];
    saveWorkspaceState.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const win = (x: number) => ({
      x,
      y: 0,
      width: 1,
      height: 1,
      hidden: false,
      z: 1,
    });
    const a = win(1);
    const b = win(2);
    const c = win(3);

    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: makeTarget({ layout: { a } }) } },
    );
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    rerender({ t: makeTarget({ layout: { a, b } }) });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(resolvers).toHaveLength(2);

    // The newer save is acknowledged first; the older one straggles in after.
    await act(async () => {
      resolvers[1]({ data: {} });
      await Promise.resolve();
    });
    await act(async () => {
      resolvers[0]({ data: {} });
      await Promise.resolve();
    });

    rerender({ t: makeTarget({ layout: { a, b, c } }) });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    const lastInput = saveWorkspaceState.mock.calls.at(-1)![0].input;
    expect(Object.keys(JSON.parse(lastInput.layout))).toEqual(["c"]);
  });

  it("names a closed dynamic window in removedWindowIds instead of resending it", async () => {
    const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
    const initialLayout = {
      npcs: { x: 1, y: 2, width: 3, height: 4, hidden: false, z: 1 },
      "entity:abc": { x: 5, y: 6, width: 7, height: 8, hidden: false, z: 2 },
    };
    const target = makeTarget({ layout: initialLayout });

    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: target } },
    );

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    const remainingLayout = Object.fromEntries(
      Object.entries(initialLayout).filter(([key]) => key !== "entity:abc"),
    );
    rerender({ t: makeTarget({ layout: remainingLayout }) });

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    expect(saveWorkspaceState).toHaveBeenLastCalledWith({
      input: {
        campaignId: "camp-1",
        layout: JSON.stringify({}),
        removedWindowIds: ["entity:abc"],
      },
    });
  });

  it("retries the same diff after a failed save instead of losing it", async () => {
    const saveWorkspaceState = vi
      .fn()
      .mockResolvedValueOnce({ error: new Error("network down") })
      .mockResolvedValue({ data: {} });
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) =>
      args.query === MyWorkspaceStateDocument
        ? [
            { data: { myWorkspaceState: null }, fetching: false, stale: false },
            vi.fn(),
          ]
        : (() => {
            throw new Error("Unexpected query in test");
          })()) as never);
    vi.mocked(useMutation).mockImplementation(((doc: unknown) =>
      doc === SaveWorkspaceStateDocument
        ? [{ fetching: false, stale: false }, saveWorkspaceState]
        : (() => {
            throw new Error("Unexpected mutation in test");
          })()) as never);

    const target = makeTarget();
    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: target } },
    );

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(saveWorkspaceState).toHaveBeenCalledTimes(1);

    // Nothing in the layout changes, but the effect needs a fresh object to
    // re-fire — same values, new reference, mirroring how a real re-render
    // would look if some unrelated state also changed.
    rerender({ t: makeTarget() });

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    // The first save never advanced lastSyncedLayoutRef, so the retry still
    // carries the original full patch rather than an empty one.
    expect(saveWorkspaceState).toHaveBeenLastCalledWith({
      input: {
        campaignId: "camp-1",
        layout: JSON.stringify(target.layout),
        removedWindowIds: [],
        recentEntityIds: JSON.stringify(target.recentIds),
        theme: null,
        presets: "{}",
        preferences: JSON.stringify(target.preferences),
      },
    });
  });

  it("does not save before the initial load has settled", () => {
    const { saveWorkspaceState } = setupUrql({
      fetching: true,
      myWorkspaceState: null,
    });
    const target = makeTarget();

    renderHook(() => useWorkspaceStateSync("camp-1", target));

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(saveWorkspaceState).not.toHaveBeenCalled();
  });

  it("debounces rapid successive changes into a single save", () => {
    const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
    const target = makeTarget();

    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: target } },
    );

    for (let i = 0; i < 5; i += 1) {
      rerender({
        t: makeTarget({
          layout: {
            npcs: { x: i, y: i, width: 3, height: 4, hidden: false, z: 1 },
          },
        }),
      });
      act(() => {
        vi.advanceTimersByTime(500);
      });
    }

    expect(saveWorkspaceState).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1500);
    });

    expect(saveWorkspaceState).toHaveBeenCalledTimes(1);
  });

  describe("against a stored server row", () => {
    const serverLayout = {
      npcs: { x: 1, y: 2, width: 3, height: 4, hidden: false, z: 1 },
      "entity-form:new": {
        x: 5,
        y: 6,
        width: 7,
        height: 8,
        hidden: false,
        z: 2,
      },
    };

    function serverRow(updatedAt: string) {
      return {
        layout: JSON.stringify(serverLayout),
        recentEntityIds: "[]",
        updatedAt,
      } as never;
    }

    beforeEach(() => {
      localStorage.clear();
    });

    it("names a window the server holds but this client dropped, on the first save", async () => {
      const { saveWorkspaceState } = setupUrql({
        myWorkspaceState: serverRow("2020-01-01T00:00:00.000Z"),
      });
      // The form window was pruned locally on mount.
      const { rerender } = renderHook(
        ({ t }) => useWorkspaceStateSync("camp-1", t),
        {
          initialProps: {
            t: makeTarget({ layout: { npcs: serverLayout.npcs } }),
          },
        },
      );

      rerender({
        t: makeTarget({
          layout: { npcs: { ...serverLayout.npcs, x: 50 } },
        }),
      });
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });

      const input = saveWorkspaceState.mock.calls.at(-1)![0].input;
      expect(input.removedWindowIds).toEqual(["entity-form:new"]);
      expect(Object.keys(JSON.parse(input.layout))).toEqual(["npcs"]);
    });

    it("pushes the local copy up when it really is newer than the server's", async () => {
      markLocalWorkspaceWrite("camp-1", "layout");
      const { saveWorkspaceState } = setupUrql({
        myWorkspaceState: serverRow("2020-01-01T00:00:00.000Z"),
      });
      const target = makeTarget({ layout: { npcs: serverLayout.npcs } });

      renderHook(() => useWorkspaceStateSync("camp-1", target));

      // The layout is left alone; the other fields still come from the server.
      expect(target.hydrateFromServer).toHaveBeenCalledWith(
        undefined,
        [],
        null,
        null,
        null,
      );
      expect(saveWorkspaceState).toHaveBeenCalledTimes(1);
      expect(
        saveWorkspaceState.mock.calls[0][0].input.removedWindowIds,
      ).toEqual(["entity-form:new"]);
    });
  });

  it("marks the unload flush keepalive so the browser does not cancel it", () => {
    const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
    const { rerender } = renderHook(
      ({ t }) => useWorkspaceStateSync("camp-1", t),
      { initialProps: { t: makeTarget() } },
    );
    rerender({
      t: makeTarget({
        layout: {
          npcs: { x: 9, y: 2, width: 3, height: 4, hidden: false, z: 1 },
        },
      }),
    });

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(saveWorkspaceState).toHaveBeenCalledWith(expect.anything(), {
      fetchOptions: { credentials: "include", keepalive: true },
    });
  });

  describe("after unmount", () => {
    const moved = () =>
      makeTarget({
        layout: {
          npcs: { x: 5, y: 2, width: 3, height: 4, hidden: false, z: 1 },
        },
      });

    it("sends the final save but never retries it when it fails", async () => {
      const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
      saveWorkspaceState.mockResolvedValue({
        error: { graphQLErrors: [{ extensions: { code: "FORBIDDEN" } }] },
      });
      const { rerender, unmount } = renderHook(
        ({ t }) => useWorkspaceStateSync("camp-1", t),
        { initialProps: { t: makeTarget() } },
      );
      rerender({ t: moved() });

      await act(async () => {
        unmount();
      });
      expect(saveWorkspaceState).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10 * 60_000);
      });
      expect(saveWorkspaceState).toHaveBeenCalledTimes(1);
    });

    it("leaves the local dirty marks for the next mount when the final save fails", async () => {
      const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
      saveWorkspaceState.mockResolvedValue({
        error: { graphQLErrors: [{ extensions: { code: "FORBIDDEN" } }] },
      });
      const { rerender, unmount } = renderHook(
        ({ t }) => useWorkspaceStateSync("camp-1", t),
        { initialProps: { t: makeTarget() } },
      );
      markLocalWorkspaceWrite("camp-1", "layout");
      rerender({ t: moved() });

      await act(async () => {
        unmount();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(saveWorkspaceState).toHaveBeenCalledTimes(1);
      expect(readLocalWorkspaceWrite("camp-1")?.layout).toBeTruthy();
    });

    it("clears the marks a successful final save carried, but not newer ones", async () => {
      const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
      let answer: (value: unknown) => void = () => {};
      saveWorkspaceState.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const { rerender, unmount } = renderHook(
        ({ t }) => useWorkspaceStateSync("camp-1", t),
        { initialProps: { t: makeTarget() } },
      );
      markLocalWorkspaceWrite("camp-1", "layout");
      rerender({ t: moved() });

      await act(async () => {
        unmount();
      });
      // A newer mount marks the same field before the answer lands.
      markLocalWorkspaceWrite("camp-1", "layout");
      const newerMark = readLocalWorkspaceWrite("camp-1")?.layout;
      await act(async () => {
        answer({ data: { saveWorkspaceState: { id: "ws" } } });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(readLocalWorkspaceWrite("camp-1")?.layout).toBe(newerMark);
    });

    it("clears the marks of an acknowledged final save", async () => {
      const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
      const { rerender, unmount } = renderHook(
        ({ t }) => useWorkspaceStateSync("camp-1", t),
        { initialProps: { t: makeTarget() } },
      );
      markLocalWorkspaceWrite("camp-1", "layout");
      rerender({ t: moved() });

      await act(async () => {
        unmount();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(saveWorkspaceState).toHaveBeenCalledTimes(1);
      expect(readLocalWorkspaceWrite("camp-1")?.layout).toBeUndefined();
    });
  });

  it("does not query at all when campaignId is empty", () => {
    const queryMock = vi
      .fn()
      .mockReturnValue([
        { data: undefined, fetching: false, stale: false },
        vi.fn(),
      ]);
    vi.mocked(useQuery).mockImplementation(queryMock as never);
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false, stale: false },
      vi.fn(),
    ]) as never);
    const target = makeTarget();

    renderHook(() => useWorkspaceStateSync("", target));

    expect(queryMock).toHaveBeenCalledWith(
      expect.objectContaining({ pause: true }),
    );
  });

  describe("second pass", () => {
    beforeEach(() => {
      localStorage.clear();
    });

    it("loads network-only and pauses the query once loaded, so saves don't trigger refetches", () => {
      const queryMock = vi
        .fn()
        .mockReturnValue([
          { data: { myWorkspaceState: null }, fetching: false, stale: false },
          vi.fn(),
        ]);
      vi.mocked(useQuery).mockImplementation(queryMock as never);
      vi.mocked(useMutation).mockImplementation((() => [
        { fetching: false },
        vi.fn().mockResolvedValue({ data: {} }),
      ]) as never);

      renderHook(() => useWorkspaceStateSync("camp-1", makeTarget()));

      expect(queryMock).toHaveBeenCalledWith(
        expect.objectContaining({ requestPolicy: "network-only" }),
      );
      expect(queryMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ pause: true }),
      );
    });

    it("does not hydrate from a stale result", () => {
      vi.mocked(useQuery).mockImplementation((() => [
        {
          data: {
            myWorkspaceState: {
              layout: "{}",
              recentEntityIds: JSON.stringify(["old"]),
            },
          },
          fetching: false,
          stale: true,
        },
        vi.fn(),
      ]) as never);
      vi.mocked(useMutation).mockImplementation((() => [
        { fetching: false },
        vi.fn(),
      ]) as never);
      const target = makeTarget();

      renderHook(() => useWorkspaceStateSync("camp-1", target));

      expect(target.hydrateFromServer).not.toHaveBeenCalled();
    });

    it("sends a marked field even when it equals what the server holds, and clears the mark", async () => {
      const { saveWorkspaceState } = setupUrql({
        myWorkspaceState: { layout: "{}", recentEntityIds: '["e-1"]' },
      });
      const target = makeTarget();
      const { rerender } = renderHook(
        ({ t }) => useWorkspaceStateSync("camp-1", t),
        { initialProps: { t: target } },
      );
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });
      saveWorkspaceState.mockClear();

      // e.g. an edit reverted while the save carrying it was in flight.
      markLocalWorkspaceWrite("camp-1", "recents");
      rerender({ t: makeTarget() });
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });

      expect(saveWorkspaceState).toHaveBeenCalledTimes(1);
      expect(saveWorkspaceState.mock.calls[0][0].input.recentEntityIds).toBe(
        '["e-1"]',
      );
      expect(readLocalWorkspaceWrite("camp-1")?.recents).toBeUndefined();
    });

    it("takes the installed layout as its baseline, so the first save sends nothing it didn't change", async () => {
      const installed = {
        npcs: { x: 1, y: 2, width: 3, height: 4, hidden: false, z: 1 },
      };
      const { saveWorkspaceState } = setupUrql({
        myWorkspaceState: {
          // Off the edge of this board; the hydrate fits it.
          layout: JSON.stringify({
            npcs: { x: 5000, y: 2, width: 3, height: 4, hidden: false, z: 1 },
          }),
          recentEntityIds: '["e-1"]',
          preferences: JSON.stringify({
            explorer: { viewMode: {}, sort: "name-asc" },
          }),
        },
      });
      const target = makeTarget({
        layout: installed,
        hydrateFromServer: vi.fn().mockReturnValue(installed),
      });
      const { rerender } = renderHook(
        ({ t }) => useWorkspaceStateSync("camp-1", t),
        { initialProps: { t: target } },
      );
      // A fresh but equal entry: compared by value, not reference.
      rerender({
        t: { ...target, layout: { npcs: { ...installed.npcs } } },
      });
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });

      for (const call of saveWorkspaceState.mock.calls) {
        expect(call[0].input.layout).toBe("{}");
      }
    });

    it("splits a refused save so only the refused field is dropped, and says so", async () => {
      const validation = {
        error: {
          graphQLErrors: [
            {
              message: "Too many saved layouts.",
              extensions: { code: "BAD_USER_INPUT" },
            },
          ],
        },
      };
      const saveWorkspaceState = vi.fn(
        async (variables: { input: Record<string, unknown> }) =>
          variables.input.presets !== undefined ? validation : { data: {} },
      );
      vi.mocked(useQuery).mockImplementation((() => [
        { data: { myWorkspaceState: null }, fetching: false, stale: false },
        vi.fn(),
      ]) as never);
      vi.mocked(useMutation).mockImplementation((() => [
        { fetching: false },
        saveWorkspaceState,
      ]) as never);

      const { result } = renderHook(() => {
        useWorkspaceStateSync("camp-1", makeTarget());
        return useWorkspaceSaveRejection();
      });
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });

      const splits = saveWorkspaceState.mock.calls.slice(1);
      expect(splits.length).toBeGreaterThan(1);
      expect(
        splits.some(
          (call) =>
            JSON.parse(call[0].input.layout as string).npcs !== undefined,
        ),
      ).toBe(true);
      expect(result.current.notice).toContain("Too many saved layouts.");
      act(() => result.current.dismiss());
      expect(result.current.notice).toBeNull();

      // The refused value is not resent on every later save.
      saveWorkspaceState.mockClear();
      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });
      expect(saveWorkspaceState).not.toHaveBeenCalled();
    });

    it("drops the notice with the campaign it was about", async () => {
      vi.mocked(useQuery).mockImplementation((() => [
        { data: { myWorkspaceState: null }, fetching: false, stale: false },
        vi.fn(),
      ]) as never);
      vi.mocked(useMutation).mockImplementation((() => [
        { fetching: false },
        vi.fn(async ({ input }: { input: { presets?: unknown } }) =>
          input.presets !== undefined
            ? {
                error: {
                  graphQLErrors: [
                    {
                      message: "Too many saved layouts.",
                      extensions: { code: "BAD_USER_INPUT" },
                    },
                  ],
                },
              }
            : { data: {} },
        ),
      ]) as never);
      const notice = renderHook(() => useWorkspaceSaveRejection());
      const sync = renderHook(() =>
        useWorkspaceStateSync("camp-1", makeTarget()),
      );
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });
      expect(notice.result.current.notice).toContain("Too many saved layouts.");

      act(() => sync.unmount());
      expect(notice.result.current.notice).toBeNull();
    });

    it("retries a save that failed in transit with backoff, without waiting for an edit", async () => {
      const saveWorkspaceState = vi
        .fn()
        .mockResolvedValueOnce({ error: { graphQLErrors: [] } })
        .mockResolvedValue({ data: {} });
      vi.mocked(useQuery).mockImplementation((() => [
        { data: { myWorkspaceState: null }, fetching: false, stale: false },
        vi.fn(),
      ]) as never);
      vi.mocked(useMutation).mockImplementation((() => [
        { fetching: false },
        saveWorkspaceState,
      ]) as never);

      renderHook(() => useWorkspaceStateSync("camp-1", makeTarget()));
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });
      expect(saveWorkspaceState).toHaveBeenCalledTimes(1);

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });

      expect(saveWorkspaceState).toHaveBeenCalledTimes(2);
      expect(saveWorkspaceState.mock.calls[1][0].input.layout).toBe(
        saveWorkspaceState.mock.calls[0][0].input.layout,
      );
    });

    it("flushes without keepalive when the tab is merely hidden", () => {
      const { saveWorkspaceState } = setupUrql({ myWorkspaceState: null });
      const { rerender } = renderHook(
        ({ t }) => useWorkspaceStateSync("camp-1", t),
        { initialProps: { t: makeTarget() } },
      );
      rerender({
        t: makeTarget({
          layout: {
            npcs: { x: 9, y: 2, width: 3, height: 4, hidden: false, z: 1 },
          },
        }),
      });
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden");
      try {
        act(() => {
          document.dispatchEvent(new Event("visibilitychange"));
        });
      } finally {
        visibility.mockRestore();
      }

      expect(saveWorkspaceState).toHaveBeenCalledTimes(1);
      expect(saveWorkspaceState.mock.calls[0]).toHaveLength(1);
    });
  });
});
