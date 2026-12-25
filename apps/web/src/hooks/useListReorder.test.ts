import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FocusEvent, KeyboardEvent, PointerEvent } from "react";

import { useListReorder } from "./useListReorder";

const ROW_HEIGHT = 20;
const IDS = ["a", "b", "c", "d"];

/**
 * A container of four 20px rows at offsetTop 0/20/40/60. jsdom lays nothing
 * out, so offsetTop/offsetHeight are defined per element — the same trick
 * useDesktopLayout.test.ts uses for getBoundingClientRect.
 */
function setUpList(ids: string[] = IDS) {
  const container = document.createElement("div");
  container.getBoundingClientRect = () =>
    ({ top: 0, bottom: 400, left: 0, right: 200 }) as DOMRect;

  ids.forEach((id, index) => {
    const row = document.createElement("li");
    row.setAttribute("data-reorder-id", id);
    Object.defineProperty(row, "offsetTop", { value: index * ROW_HEIGHT });
    Object.defineProperty(row, "offsetHeight", { value: ROW_HEIGHT });
    container.appendChild(row);
  });

  document.body.appendChild(container);

  return container;
}

// jsdom has no PointerEvent; the handlers only read clientY/isPrimary/button,
// all of which MouseEvent carries.
function pointerAt(type: string, clientY: number) {
  return new MouseEvent(type, { clientY, bubbles: true, cancelable: true });
}

function grabAt(clientY: number) {
  return {
    clientY,
    isPrimary: true,
    pointerType: "mouse",
    button: 0,
  } as PointerEvent;
}

type OnMove = (
  movedId: string,
  afterId: string | null,
  nextIds: string[],
) => void;

function renderReorder(
  container: HTMLElement,
  onMove: OnMove,
  enabled = true,
  itemIds: string[] = IDS,
) {
  return renderHook(() =>
    useListReorder({
      containerRef: { current: container },
      itemIds,
      enabled,
      draggingClassName: "dragging",
      dropIndicatorClassName: "dropAfter",
      onMove,
    }),
  );
}

/** Drags the row grabbed at `fromY` to `toY` and releases. */
function drag(
  result: { current: ReturnType<typeof useListReorder> },
  id: string,
  fromY: number,
  toY: number,
) {
  act(() => {
    result.current.handleProps(id).onPointerDown(grabAt(fromY));
  });
  act(() => {
    window.dispatchEvent(pointerAt("pointermove", toY));
    window.dispatchEvent(pointerAt("pointerup", toY));
  });
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("useListReorder", () => {
  // The anchor has to come from the list *after* the splice. Taking it from
  // the list before is off by one for every downward drag, which is the
  // single easiest bug to write here — hence a test per direction.
  it("anchors a downward drag to the row it lands after", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove);

    // Grab 'a' (row 0) and drop it over row 2's lower half.
    drag(result, "a", 10, 50);

    expect(onMove).toHaveBeenCalledWith("a", "c", ["b", "c", "a", "d"]);
  });

  it("anchors an upward drag to the row it lands after", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove);

    // Grab 'd' (row 3) and drop it over row 1's upper half.
    drag(result, "d", 70, 25);

    expect(onMove).toHaveBeenCalledWith("d", "a", ["a", "d", "b", "c"]);
  });

  it("reports a null anchor when a row is dragged to the front", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove);

    drag(result, "c", 50, 0);

    expect(onMove).toHaveBeenCalledWith("c", null, ["c", "a", "b", "d"]);
  });

  // A live update can change the list under a drag. The drop used to be
  // committed as an index into the rows measured at grab time, which names a
  // different slot once a row has been added above.
  it("lands after the row it was dropped on even if the list changed mid-drag", () => {
    const onMove = vi.fn<OnMove>();
    const container = setUpList();
    const { result, rerender } = renderHook(
      ({ itemIds }) =>
        useListReorder({
          containerRef: { current: container },
          itemIds,
          enabled: true,
          draggingClassName: "dragging",
          dropIndicatorClassName: "dropAfter",
          onMove,
        }),
      { initialProps: { itemIds: IDS } },
    );

    act(() => {
      result.current.handleProps("a").onPointerDown(grabAt(10));
    });
    rerender({ itemIds: ["x", ...IDS] });
    act(() => {
      window.dispatchEvent(pointerAt("pointermove", 50));
      window.dispatchEvent(pointerAt("pointerup", 50));
    });

    expect(onMove).toHaveBeenCalledWith("a", "c", ["x", "b", "c", "a", "d"]);
  });

  // A filter typed mid-drag hides rows between the ones on screen, so the drop
  // no longer names one unambiguous slot. Reordering is disabled for exactly
  // that reason, and the gesture already in flight has to honour it too.
  it("commits nothing when reordering is disabled mid-drag", () => {
    const onMove = vi.fn<OnMove>();
    const container = setUpList();
    const { result, rerender } = renderHook(
      ({ enabled }) =>
        useListReorder({
          containerRef: { current: container },
          itemIds: IDS,
          enabled,
          draggingClassName: "dragging",
          dropIndicatorClassName: "dropAfter",
          onMove,
        }),
      { initialProps: { enabled: true } },
    );

    act(() => {
      result.current.handleProps("a").onPointerDown(grabAt(10));
    });
    rerender({ enabled: false });
    act(() => {
      window.dispatchEvent(pointerAt("pointermove", 50));
      window.dispatchEvent(pointerAt("pointerup", 50));
    });

    expect(onMove).not.toHaveBeenCalled();
    expect(container.querySelector(".dragging")).toBeNull();
  });

  it("commits nothing when the pointer never passes the threshold", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove);

    // 4px — under DRAG_THRESHOLD_PX, so this is a click, not a drag.
    drag(result, "a", 10, 14);

    expect(onMove).not.toHaveBeenCalled();
    expect(result.current.consumeSuppressedClick()).toBe(false);
  });

  it("suppresses exactly one click after a real drag", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove);

    drag(result, "a", 10, 50);

    // The click that follows the drop belongs to the gesture, not the row.
    expect(result.current.consumeSuppressedClick()).toBe(true);
    // Read-and-clear: the next real click must get through.
    expect(result.current.consumeSuppressedClick()).toBe(false);
  });

  it("stops suppressing once the drop's own click has had its chance", () => {
    vi.useFakeTimers();
    try {
      const { result } = renderReorder(setUpList(), vi.fn<OnMove>());

      drag(result, "a", 10, 50);
      // The drop's click landed on the list, not a title, so nothing consumed
      // the flag — a later click on a title must still open it.
      vi.runAllTimers();

      expect(result.current.consumeSuppressedClick()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("commits nothing when the row is dropped where it started", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove);

    // Moves far enough to arm, but lands back inside its own slot.
    drag(result, "b", 30, 21);

    expect(onMove).not.toHaveBeenCalled();
  });

  it("commits nothing and clears styles when the gesture is cancelled", () => {
    const onMove = vi.fn<OnMove>();
    const container = setUpList();
    const { result } = renderReorder(container, onMove);
    const row = container.querySelector<HTMLElement>('[data-reorder-id="a"]')!;

    act(() => {
      result.current.handleProps("a").onPointerDown(grabAt(10));
    });
    act(() => {
      window.dispatchEvent(pointerAt("pointermove", 50));
    });

    expect(row.classList.contains("dragging")).toBe(true);

    act(() => {
      window.dispatchEvent(pointerAt("pointercancel", 50));
    });

    expect(onMove).not.toHaveBeenCalled();
    expect(row.classList.contains("dragging")).toBe(false);
    expect(row.style.transform).toBe("");
    expect(result.current.draggingId).toBeNull();
  });

  it("ignores a second finger while the first one drags", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove);
    const other = (type: string, clientY: number) =>
      Object.assign(pointerAt(type, clientY), { pointerId: 2 });
    act(() => {
      result.current.handleProps("a").onPointerDown(grabAt(10));
      window.dispatchEvent(other("pointermove", 50));
      window.dispatchEvent(other("pointerup", 50));
      window.dispatchEvent(other("pointercancel", 50));
    });
    expect(onMove).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(pointerAt("pointermove", 50));
      window.dispatchEvent(pointerAt("pointerup", 50));
    });
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it("ignores pointerdown entirely when disabled", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove, false);

    drag(result, "a", 10, 50);

    expect(onMove).not.toHaveBeenCalled();
  });

  it("ignores a non-primary pointer and a non-left button", () => {
    const onMove = vi.fn<OnMove>();
    const { result } = renderReorder(setUpList(), onMove);

    act(() => {
      result.current
        .handleProps("a")
        .onPointerDown({ ...grabAt(10), isPrimary: false } as PointerEvent);
      result.current
        .handleProps("a")
        .onPointerDown({ ...grabAt(10), button: 2 } as PointerEvent);
    });
    act(() => {
      window.dispatchEvent(pointerAt("pointermove", 50));
      window.dispatchEvent(pointerAt("pointerup", 50));
    });

    expect(onMove).not.toHaveBeenCalled();
  });

  it("detaches its listeners when unmounted mid-gesture", () => {
    const onMove = vi.fn<OnMove>();
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const { result, unmount } = renderReorder(setUpList(), onMove);

    act(() => {
      result.current.handleProps("a").onPointerDown(grabAt(10));
    });
    unmount();

    expect(removeSpy).toHaveBeenCalledWith("pointermove", expect.any(Function));

    // A move arriving after unmount must not reach the torn-down gesture.
    act(() => {
      window.dispatchEvent(pointerAt("pointermove", 50));
      window.dispatchEvent(pointerAt("pointerup", 50));
    });

    expect(onMove).not.toHaveBeenCalled();
  });

  describe("keyboard", () => {
    function keyOn(
      result: { current: ReturnType<typeof useListReorder> },
      id: string,
      key: string,
    ) {
      const preventDefault = vi.fn();

      act(() => {
        result.current
          .handleProps(id)
          .onKeyDown({ key, preventDefault } as unknown as KeyboardEvent);
      });

      return preventDefault;
    }

    it("moves a row down one slot on ArrowDown", () => {
      const onMove = vi.fn<OnMove>();
      const { result } = renderReorder(setUpList(), onMove);

      const preventDefault = keyOn(result, "a", "ArrowDown");

      expect(preventDefault).toHaveBeenCalled();
      expect(onMove).toHaveBeenCalledWith("a", "b", ["b", "a", "c", "d"]);
    });

    it("moves a row up one slot on ArrowUp", () => {
      const onMove = vi.fn<OnMove>();
      const { result } = renderReorder(setUpList(), onMove);

      keyOn(result, "c", "ArrowUp");

      expect(onMove).toHaveBeenCalledWith("c", "a", ["a", "c", "b", "d"]);
    });

    it("does nothing at the ends of the list", () => {
      const onMove = vi.fn<OnMove>();
      const { result } = renderReorder(setUpList(), onMove);

      keyOn(result, "a", "ArrowUp");
      keyOn(result, "d", "ArrowDown");

      expect(onMove).not.toHaveBeenCalled();
    });

    // React moves a keyed row's DOM node to reorder the list, and a moved
    // node that held focus loses it in a browser. jsdom does not blur on a
    // move, so the browser's behaviour is stood in for by blurring the handle
    // by hand: what matters is that the hook puts focus back.
    function addHandles(container: HTMLElement) {
      for (const row of container.querySelectorAll("[data-reorder-id]")) {
        const handle = document.createElement("span");
        handle.setAttribute("data-reorder-handle", "");
        handle.tabIndex = 0;
        row.appendChild(handle);
      }
    }

    function handleOf(container: HTMLElement, id: string): HTMLElement {
      return container.querySelector<HTMLElement>(
        `[data-reorder-id="${id}"] [data-reorder-handle]`,
      )!;
    }

    it("hands focus back to the moved row's handle after the list re-renders", () => {
      const container = setUpList();
      addHandles(container);
      const { result, rerender } = renderReorder(container, vi.fn<OnMove>());

      handleOf(container, "a").focus();
      keyOn(result, "a", "ArrowDown");
      // The move re-renders the list and the node loses focus on the way.
      handleOf(container, "a").blur();
      expect(document.activeElement).toBe(document.body);

      rerender();

      expect(document.activeElement).toBe(handleOf(container, "a"));
      expect(result.current.announcement).toBe("Moved to position 2 of 4");
    });

    it("stops handing focus back once the user moves focus elsewhere", () => {
      const container = setUpList();
      addHandles(container);
      const elsewhere = document.createElement("button");
      document.body.appendChild(elsewhere);
      const { result, rerender } = renderReorder(container, vi.fn<OnMove>());

      handleOf(container, "a").focus();
      keyOn(result, "a", "ArrowDown");
      act(() => {
        result.current
          .handleProps("a")
          .onBlur({ relatedTarget: elsewhere } as unknown as FocusEvent);
      });
      elsewhere.focus();

      rerender();

      expect(document.activeElement).toBe(elsewhere);
    });

    it("ignores other keys and stays out of the way when disabled", () => {
      const onMove = vi.fn<OnMove>();
      const { result } = renderReorder(setUpList(), onMove, false);

      keyOn(result, "a", "ArrowDown");
      expect(onMove).not.toHaveBeenCalled();

      const { result: enabled } = renderReorder(setUpList(), onMove);
      keyOn(enabled, "a", "Enter");
      expect(onMove).not.toHaveBeenCalled();
    });
  });
});
