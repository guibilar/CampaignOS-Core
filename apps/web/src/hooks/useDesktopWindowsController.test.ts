import { readLocalWorkspaceWrite } from "../lib/workspaceClock";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { useDesktopWindowsController } from "./useDesktopWindowsController";

beforeEach(() => {
  localStorage.clear();
});

describe("useDesktopWindowsController", () => {
  it("registers a dynamic window's title/content alongside its layout position", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));

    act(() =>
      result.current.openWindow({
        id: "entity:1",
        title: "Carlos Mendoza",
        render: () => "content",
        x: 10,
        y: 20,
        width: 300,
        height: 200,
      }),
    );

    expect(result.current.dynamicWindows["entity:1"]).toMatchObject({
      title: "Carlos Mendoza",
    });
    expect(result.current.layout["entity:1"]).toMatchObject({
      x: 10,
      y: 20,
    });
  });

  // The same entity window is reachable from openers that build its content
  // differently (the start menu vs a search hit). Re-opening an open id used to
  // swap the content, which remounted the window and lost its tab and drafts.
  it("re-opening an open window keeps its content and only updates the title", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));
    const open = (title: string, content: string, replaceContent?: boolean) =>
      act(() =>
        result.current.openWindow({
          id: "entity:1",
          title,
          render: () => content,
          x: 10,
          y: 20,
          width: 300,
          height: 200,
          replaceContent,
        }),
      );

    open("Carlos Mendoza", "first");
    open("Carlos M.", "second");

    expect(result.current.dynamicWindows["entity:1"]).toEqual({
      title: "Carlos M.",
      content: "first",
    });

    open("Carlos M.", "third", true);
    expect(result.current.dynamicWindows["entity:1"]?.content).toBe("third");
  });

  it("closeWindow removes both the dynamic registration and the layout entry", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));

    act(() =>
      result.current.openWindow({
        id: "entity:1",
        title: "Carlos Mendoza",
        render: () => "content",
        x: 10,
        y: 20,
        width: 300,
        height: 200,
      }),
    );
    act(() => result.current.closeWindow("entity:1"));

    expect(result.current.dynamicWindows["entity:1"]).toBeUndefined();
    expect(result.current.layout["entity:1"]).toBeUndefined();
  });

  it("exposes the static catalog windows from useDesktopLayout unchanged", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));

    expect(result.current.layout.sessions).toBeDefined();
    expect(typeof result.current.toggle).toBe("function");
    expect(typeof result.current.reset).toBe("function");
  });

  it("hydrateFromServer overwrites both layout and recentIds in one call", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));

    // Populate a "stale" recentIds entry through the real code path
    // (openWindow), so hydrateFromServer has something to overwrite.
    act(() =>
      result.current.openWindow({
        id: "entity:stale",
        title: "Stale",
        render: () => "content",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      }),
    );
    expect(result.current.recentIds).toEqual(["stale"]);

    act(() =>
      result.current.hydrateFromServer(
        { sessions: { x: 1, y: 2, width: 3, height: 4, hidden: false, z: 5 } },
        ["server-entity"],
        null,
      ),
    );

    expect(result.current.layout.sessions).toMatchObject({ x: 1, y: 2 });
    expect(result.current.recentIds).toEqual(["server-entity"]);
  });
  // The stored title of a window the server's layout no longer holds would
  // never be drawn again, and piled up in storage across loads.
  it("hydrateFromServer drops the stored entry of a window the server closed", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));
    act(() =>
      result.current.openWindow({
        id: "entity:gone",
        title: "Gone",
        render: () => "content",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      }),
    );

    act(() => {
      result.current.hydrateFromServer({}, [], null);
    });

    expect(result.current.dynamicWindows["entity:gone"]).toBeUndefined();
    expect(
      JSON.parse(localStorage.getItem("campaignos:desktop:camp-1:dynamic")!),
    ).toEqual({});
  });

  it("hydrateFromServer leaves alone each field it is handed undefined", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));
    act(() =>
      result.current.openWindow({
        id: "entity:mine",
        title: "Mine",
        render: () => "content",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      }),
    );

    act(() => {
      result.current.hydrateFromServer(undefined, undefined, undefined);
    });

    expect(result.current.layout["entity:mine"]).toBeDefined();
    expect(result.current.recentIds).toEqual(["mine"]);
  });

  it("hydrateFromServer drops form windows the mount prune would have dropped", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));

    act(() =>
      result.current.hydrateFromServer(
        {
          "entity-form:new": {
            x: 1,
            y: 2,
            width: 300,
            height: 300,
            hidden: false,
            z: 5,
          },
        },
        [],
        null,
      ),
    );

    expect(result.current.layout["entity-form:new"]).toBeUndefined();
  });

  it("hydrateFromServer drops a restorable window this browser has no content for", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));
    act(() =>
      result.current.openWindow({
        id: "entity:here",
        title: "Here",
        render: () => "content",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      }),
    );
    const at = { x: 1, y: 2, width: 300, height: 300, hidden: false, z: 5 };

    act(() =>
      result.current.hydrateFromServer(
        // Opened on another device: its title and content live only in that
        // browser, so here it would be an entry nothing ever draws.
        { "entity:elsewhere": at, "entity:here": { ...at, z: 6 } },
        [],
        null,
      ),
    );

    expect(result.current.layout["entity:elsewhere"]).toBeUndefined();
    expect(result.current.layout["entity:here"]).toBeDefined();
  });

  it("hydrateFromServer pulls a layout saved on a wider screen onto the board", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));
    const board = document.createElement("div");
    Object.defineProperty(board, "clientWidth", { value: 800 });
    Object.defineProperty(board, "clientHeight", { value: 600 });
    act(() => result.current.registerBoard(board));

    act(() =>
      result.current.hydrateFromServer(
        {
          sessions: {
            x: 1500,
            y: 10,
            width: 400,
            height: 300,
            hidden: false,
            z: 5,
          },
        },
        [],
        null,
      ),
    );

    expect(result.current.layout.sessions).toMatchObject({
      x: 400,
      width: 400,
    });
  });
  // The same registered board the hydration fit uses also fits a window as it
  // opens: a tall form opened on a short board otherwise ran past its bottom
  // edge with the Save row clipped.
  it("fits a window it opens to the registered board", () => {
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));
    const board = document.createElement("div");
    Object.defineProperty(board, "clientWidth", { value: 800 });
    Object.defineProperty(board, "clientHeight", { value: 500 });
    act(() => result.current.registerBoard(board));

    act(() =>
      result.current.openWindow({
        id: "entity-form:new",
        title: "New Entity",
        render: () => "form",
        x: 700,
        y: 96,
        width: 460,
        height: 680,
      }),
    );

    expect(result.current.layout["entity-form:new"]).toMatchObject({
      x: 800 - 460,
      y: 0,
      width: 460,
      height: 500,
    });
  });

  it("prunes form windows on mount without stamping the local-write clock", () => {
    localStorage.clear();
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        "entity-form:new": {
          x: 1,
          y: 2,
          width: 300,
          height: 300,
          hidden: false,
          z: 5,
        },
      }),
    );

    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));

    expect(result.current.layout["entity-form:new"]).toBeUndefined();
    expect(readLocalWorkspaceWrite("camp-1")).toBeNull();
  });

  it("merges dynamic-window titles per id, so another tab's survive this tab's writes", () => {
    const titlesKey = "campaignos:desktop:camp-1:dynamic";
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));
    const open = (id: string, title: string) =>
      act(() =>
        result.current.openWindow({
          id,
          title,
          render: () => title,
          x: 10,
          y: 20,
          width: 300,
          height: 200,
        }),
      );

    open("entity:mine", "Mine");
    // Another tab of the same campaign stored a title of its own.
    localStorage.setItem(
      titlesKey,
      JSON.stringify({
        ...JSON.parse(localStorage.getItem(titlesKey) ?? "{}"),
        "entity:theirs": "Theirs",
      }),
    );
    open("entity:second", "Second");
    act(() => result.current.closeWindow("entity:mine"));

    expect(JSON.parse(localStorage.getItem(titlesKey) ?? "{}")).toEqual({
      "entity:theirs": "Theirs",
      "entity:second": "Second",
    });
  });

  it("still drops titles of windows the server's layout no longer holds", () => {
    const titlesKey = "campaignos:desktop:camp-1:dynamic";
    const { result } = renderHook(() => useDesktopWindowsController("camp-1"));
    act(() =>
      result.current.openWindow({
        id: "entity:gone",
        title: "Gone",
        render: () => "Gone",
        x: 10,
        y: 20,
        width: 300,
        height: 200,
      }),
    );

    act(() => {
      result.current.hydrateFromServer({}, undefined, undefined);
    });

    expect(result.current.dynamicWindows["entity:gone"]).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(titlesKey) ?? "{}")).toEqual({});
  });
});
