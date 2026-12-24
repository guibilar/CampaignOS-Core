import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useExplorerDrag } from "./useExplorerDrag";

// A pane of two items over a tree of one folder, which is all the gesture
// needs: somewhere to drag from, and somewhere to drop.
function Harness({
  onDrop = vi.fn(),
  onOpen = vi.fn(),
  canDrop = () => true,
}: {
  onDrop?: (itemId: string, nodeId: string) => void;
  onOpen?: (itemId: string) => void;
  canDrop?: (itemId: string, nodeId: string) => boolean;
}) {
  const drag = useExplorerDrag({
    enabled: true,
    canDrop,
    onDrop,
    draggingClassName: "dragging",
    dropTargetClassName: "dropTarget",
  });

  return (
    <div>
      <ul role="tree">
        <li role="treeitem" aria-selected={false} data-roving-id="notes:folder">
          Folder
        </li>
      </ul>
      {["a", "b"].map((id) => (
        <button
          key={id}
          type="button"
          {...drag.itemProps(id)}
          onClick={() => {
            if (drag.consumeSuppressedClick()) {
              return;
            }
            onOpen(id);
          }}
        >
          item {id}
        </button>
      ))}
    </div>
  );
}

/**
 * jsdom has no layout, so it has no elementFromPoint at all — the hook's
 * hit-testing is stubbed to answer with whatever the test says is under the
 * pointer. The geometry itself is verified in a browser; what these tests are
 * for is the bookkeeping around it.
 */
function pointerOver(el: Element | null) {
  Object.defineProperty(document, "elementFromPoint", {
    value: () => el,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  Reflect.deleteProperty(document, "elementFromPoint");
});

function dragFrom(el: HTMLElement, to: { x: number; y: number }) {
  fireEvent.pointerDown(el, {
    isPrimary: true,
    button: 0,
    clientX: 0,
    clientY: 0,
  });
  fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
}

describe("useExplorerDrag", () => {
  it("does not swallow the next click after a drop lands elsewhere", () => {
    const onOpen = vi.fn();
    const onDrop = vi.fn();
    // The click after a drop is dispatched on the common ancestor of the
    // pointerdown and pointerup targets — never on the item — so the item's
    // own onClick never runs to consume the suppression flag.
    render(<Harness onOpen={onOpen} onDrop={onDrop} />);
    pointerOver(screen.getByRole("treeitem"));

    const itemA = screen.getByRole("button", { name: "item a" });
    dragFrom(itemA, { x: 40, y: 40 });
    // Ends over the tree, so the browser dispatches the click on the common
    // ancestor and the item never sees one.
    fireEvent.pointerUp(screen.getByRole("treeitem"));

    expect(onDrop).toHaveBeenCalledWith("a", "notes:folder");

    // The very next click on any row must still open it.
    fireEvent.click(screen.getByRole("button", { name: "item b" }));
    expect(onOpen).toHaveBeenCalledWith("b");
  });

  it("does not swallow a click after a cancelled drag either", () => {
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    pointerOver(null);

    const itemA = screen.getByRole("button", { name: "item a" });
    dragFrom(itemA, { x: 40, y: 40 });
    // A pointercancel produces no click at all, so a flag set here would be
    // guaranteed stale.
    fireEvent.pointerCancel(window);

    fireEvent.click(screen.getByRole("button", { name: "item a" }));
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("swallows the click a drag that ended on its own row produces", () => {
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    pointerOver(null);

    const itemA = screen.getByRole("button", { name: "item a" });
    dragFrom(itemA, { x: 40, y: 40 });
    fireEvent.pointerUp(itemA);
    fireEvent.click(itemA);

    // This is the click the flag exists for: the gesture was a real drag, so
    // letting it through would open a window nobody asked for.
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("still opens an item when the pointer never passed the threshold", () => {
    const onOpen = vi.fn();
    const onDrop = vi.fn();
    render(<Harness onOpen={onOpen} onDrop={onDrop} />);
    pointerOver(null);

    const itemA = screen.getByRole("button", { name: "item a" });
    fireEvent.pointerDown(itemA, {
      isPrimary: true,
      button: 0,
      clientX: 0,
      clientY: 0,
    });
    fireEvent.pointerMove(window, { clientX: 3, clientY: 2 });
    fireEvent.pointerUp(window);
    fireEvent.click(itemA);

    expect(onDrop).not.toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("drops nothing on a target the caller refuses", () => {
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} canDrop={() => false} />);
    pointerOver(screen.getByRole("treeitem"));

    dragFrom(screen.getByRole("button", { name: "item a" }), { x: 40, y: 40 });
    expect(screen.getByRole("treeitem").className).not.toContain("dropTarget");

    fireEvent.pointerUp(window);
    expect(onDrop).not.toHaveBeenCalled();
  });
});
