import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRecentEntities } from "./useRecentEntities";

beforeEach(() => {
  localStorage.clear();
});

describe("useRecentEntities", () => {
  it("starts empty when nothing is stored", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"));

    expect(result.current.recentIds).toEqual([]);
  });

  it("records an opened id at the front", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"));

    act(() => result.current.recordOpen("e-1"));
    act(() => result.current.recordOpen("e-2"));

    expect(result.current.recentIds).toEqual(["e-2", "e-1"]);
  });

  it("moves an already-recorded id to the front instead of duplicating it", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"));

    act(() => result.current.recordOpen("e-1"));
    act(() => result.current.recordOpen("e-2"));
    act(() => result.current.recordOpen("e-1"));

    expect(result.current.recentIds).toEqual(["e-1", "e-2"]);
  });

  it("caps the list at 10 entries", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"));

    act(() => {
      for (let i = 0; i < 12; i += 1) {
        result.current.recordOpen(`e-${i}`);
      }
    });

    expect(result.current.recentIds).toHaveLength(10);
    expect(result.current.recentIds[0]).toBe("e-11");
  });

  it("persists to localStorage, readable by a fresh hook instance", () => {
    const { result, unmount } = renderHook(() => useRecentEntities("camp-1"));
    act(() => result.current.recordOpen("e-1"));
    unmount();

    const { result: fresh } = renderHook(() => useRecentEntities("camp-1"));
    expect(fresh.current.recentIds).toEqual(["e-1"]);
  });

  it("hydrateRecents overwrites the list wholesale and persists it", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"));

    act(() => result.current.recordOpen("stale"));
    act(() => result.current.hydrateRecents(["server-1", "server-2"]));

    expect(result.current.recentIds).toEqual(["server-1", "server-2"]);
    const stored = JSON.parse(
      localStorage.getItem("campaignos:recents:camp-1")!,
    );
    expect(stored).toEqual(["server-1", "server-2"]);
  });

  it("hydrateRecents drops repeated ids, keeping the first", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"));

    act(() => result.current.hydrateRecents(["s-1", "s-2", "s-1"]));

    expect(result.current.recentIds).toEqual(["s-1", "s-2"]);
  });

  it("hydrateRecents caps at 10 entries too", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"));
    const many = Array.from({ length: 12 }, (_, i) => `e-${i}`);

    act(() => result.current.hydrateRecents(many));

    expect(result.current.recentIds).toHaveLength(10);
  });

  it("scopes storage per campaign id", () => {
    const { result: campaignA } = renderHook(() => useRecentEntities("camp-a"));
    act(() => campaignA.current.recordOpen("e-1"));

    const { result: campaignB } = renderHook(() => useRecentEntities("camp-b"));
    expect(campaignB.current.recentIds).toEqual([]);
  });

  it("reloads the list when campaignId changes", () => {
    localStorage.setItem("campaignos:recents:camp-b", JSON.stringify(["b-1"]));
    const { result, rerender } = renderHook(({ id }) => useRecentEntities(id), {
      initialProps: { id: "camp-a" },
    });
    act(() => result.current.recordOpen("a-1"));

    rerender({ id: "camp-b" });
    expect(result.current.recentIds).toEqual(["b-1"]);

    act(() => result.current.recordOpen("b-2"));
    expect(
      JSON.parse(localStorage.getItem("campaignos:recents:camp-a")!),
    ).toEqual(["a-1"]);
    expect(
      JSON.parse(localStorage.getItem("campaignos:recents:camp-b")!),
    ).toEqual(["b-2", "b-1"]);
  });

  it("still updates in memory when localStorage throws", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"));
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    try {
      expect(() => act(() => result.current.recordOpen("e-1"))).not.toThrow();
      expect(() =>
        act(() => result.current.hydrateRecents(["s-1"])),
      ).not.toThrow();
      expect(result.current.recentIds).toEqual(["s-1"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("writes storage once per open, even under StrictMode", () => {
    const { result } = renderHook(() => useRecentEntities("camp-1"), {
      wrapper: StrictMode,
    });
    const spy = vi.spyOn(localStorage, "setItem");

    try {
      act(() => result.current.recordOpen("e-1"));
      const recentWrites = spy.mock.calls.filter(
        ([key]) => key === "campaignos:recents:camp-1",
      );
      expect(recentWrites).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("does not mark recents when reopening what is already most recent", async () => {
    const { readLocalWorkspaceWrite } = await import("../lib/workspaceClock");
    const { result } = renderHook(() => useRecentEntities("camp-1"));
    act(() => result.current.recordOpen("e-1"));
    localStorage.removeItem("campaignos:desktop:camp-1:dirty");

    act(() => result.current.recordOpen("e-1"));

    expect(readLocalWorkspaceWrite("camp-1")?.recents).toBeUndefined();
    expect(result.current.recentIds).toEqual(["e-1"]);
  });
});
