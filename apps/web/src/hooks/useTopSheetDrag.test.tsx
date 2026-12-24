import { useRef } from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useTopSheetDrag } from "./useTopSheetDrag";

// jsdom gives every element a zero-sized rect; the hook needs the panel's
// real height for its commit threshold (max(64, 0.35 × height) = 140 here).
const PANEL_HEIGHT = 400;

function Harness({
  open = false,
  enabled,
  onOpenChange,
  onOpenerClick,
}: {
  open?: boolean;
  enabled?: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenerClick?: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useTopSheetDrag({ open, onOpenChange, panelRef, enabled });
  return (
    <div>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events --
          gesture-test harness: the pointer handlers under test are the whole
          point, and the real opener (MobileStatusBar) carries the keyboard
          path this fixture doesn't exercise. */}
      <div
        data-testid="opener"
        role="button"
        tabIndex={0}
        {...drag.openerProps}
        onClick={onOpenerClick}
      >
        <button type="button">Tray control</button>
      </div>
      <div data-testid="panel" ref={panelRef}>
        <div data-testid="handle" {...drag.handleProps} />
      </div>
    </div>
  );
}

// PointerEvent isn't implemented in jsdom, so the pointer fields are grafted
// onto a MouseEvent — same trick as useEdgeSwipeBack.test.tsx. timeStamp is
// overridden too so fling velocity is deterministic.
function pointerEvent(
  type: string,
  init: {
    clientX?: number;
    clientY: number;
    pointerType?: string;
    pointerId?: number;
    isPrimary?: boolean;
    timeStamp?: number;
  },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 100,
    clientY: init.clientY,
  });
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? "touch" },
    isPrimary: { value: init.isPrimary ?? true },
    ...(init.timeStamp !== undefined
      ? { timeStamp: { value: init.timeStamp } }
      : {}),
  });
  return event;
}

interface DragPoint {
  y: number;
  x?: number;
  t?: number;
}

function drag(
  target: HTMLElement,
  points: DragPoint[],
  options: { pointerType?: string; release?: boolean } = {},
) {
  const [start, ...rest] = points;
  target.dispatchEvent(
    pointerEvent("pointerdown", {
      clientX: start.x,
      clientY: start.y,
      pointerType: options.pointerType,
      timeStamp: start.t,
    }),
  );
  for (const point of rest) {
    window.dispatchEvent(
      pointerEvent("pointermove", {
        clientX: point.x,
        clientY: point.y,
        pointerType: options.pointerType,
        timeStamp: point.t,
      }),
    );
  }
  if (options.release !== false) {
    const last = points[points.length - 1];
    window.dispatchEvent(
      pointerEvent("pointerup", {
        clientX: last.x,
        clientY: last.y,
        timeStamp: last.t,
      }),
    );
  }
}

function nextFrame() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 390,
    height: PANEL_HEIGHT,
    right: 390,
    bottom: PANEL_HEIGHT,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useTopSheetDrag", () => {
  it("opens on a long enough downward drag from the opener", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("opener"), [{ y: 10 }, { y: 80 }, { y: 170 }]);

    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it("follows the finger with an inline transform while dragging", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("opener"), [{ y: 10 }, { y: 110 }], {
      release: false,
    });

    // 100px of travel against a 400px panel: -300px from rest.
    expect(screen.getByTestId("panel").style.transform).toBe(
      "translateY(-300px)",
    );
    expect(screen.getByTestId("panel").style.transition).toBe("none");
  });

  it("clears the inline transform after a committed drag settles", async () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("opener"), [{ y: 10 }, { y: 80 }, { y: 170 }]);
    await nextFrame();

    expect(screen.getByTestId("panel").style.transform).toBe("");
    expect(screen.getByTestId("panel").style.transition).toBe("");
  });

  it("snaps back without committing on a short slow drag", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("opener"), [
      { y: 10, t: 0 },
      { y: 40, t: 300 },
      { y: 70, t: 600 },
    ]);

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("panel").style.transform).toBe("");
  });

  it("commits a short but fast flick", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("opener"), [
      { y: 10, t: 0 },
      { y: 30, t: 10 },
      { y: 50, t: 20 },
    ]);

    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it("ignores a drag that starts on one of the opener's own controls", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    drag(screen.getByText("Tray control"), [{ y: 10 }, { y: 170 }]);

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("ignores mouse drags", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("opener"), [{ y: 10 }, { y: 170 }], {
      pointerType: "mouse",
    });

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("does nothing while disabled", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} enabled={false} />);

    drag(screen.getByTestId("opener"), [{ y: 10 }, { y: 170 }]);

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("abandons a drag that turns out to be horizontal", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("opener"), [
      { y: 10, x: 100 },
      { y: 14, x: 160 },
      { y: 170, x: 160 },
    ]);

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("closes on a long enough upward drag from the handle", () => {
    const onOpenChange = vi.fn();
    render(<Harness open onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("handle"), [{ y: 380 }, { y: 300 }, { y: 200 }]);

    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("ignores the opener while the sheet is already open", () => {
    const onOpenChange = vi.fn();
    render(<Harness open onOpenChange={onOpenChange} />);

    drag(screen.getByTestId("opener"), [{ y: 10 }, { y: 170 }]);

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("clears the inline transform when the OS cancels the gesture", () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    const opener = screen.getByTestId("opener");
    opener.dispatchEvent(pointerEvent("pointerdown", { clientY: 10 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 110 }));
    expect(screen.getByTestId("panel").style.transform).not.toBe("");
    window.dispatchEvent(pointerEvent("pointercancel", { clientY: 110 }));

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("panel").style.transform).toBe("");
    // The abandoned gesture's listeners are gone: further moves do nothing.
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 300 }));
    expect(screen.getByTestId("panel").style.transform).toBe("");
  });

  it("swallows the click that follows a committed drag", () => {
    const onOpenChange = vi.fn();
    const onOpenerClick = vi.fn();
    render(
      <Harness onOpenChange={onOpenChange} onOpenerClick={onOpenerClick} />,
    );

    const opener = screen.getByTestId("opener");
    drag(opener, [{ y: 10 }, { y: 80 }, { y: 170 }]);
    opener.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );

    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenerClick).not.toHaveBeenCalled();
  });

  it("does not swallow a later tap when the drag produced no click", () => {
    const onOpenChange = vi.fn();
    const onOpenerClick = vi.fn();
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    render(
      <Harness onOpenChange={onOpenChange} onOpenerClick={onOpenerClick} />,
    );

    const opener = screen.getByTestId("opener");
    // A drag that snaps back (not committed) — touch browsers send no click.
    drag(opener, [{ y: 10 }, { y: 40 }]);
    // The user's next, separate tap arrives well after the drag ended.
    now.mockReturnValue(5_000);
    opener.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );

    expect(onOpenerClick).toHaveBeenCalledTimes(1);
  });

  it("clears a pending suppression when a new touch begins", () => {
    const onOpenChange = vi.fn();
    const onOpenerClick = vi.fn();
    render(
      <Harness onOpenChange={onOpenChange} onOpenerClick={onOpenerClick} />,
    );

    const opener = screen.getByTestId("opener");
    drag(opener, [{ y: 10 }, { y: 40 }]);
    // A fresh tap, immediately after: its own pointerdown re-arms nothing.
    drag(opener, [{ y: 10 }, { y: 11 }]);
    opener.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );

    expect(onOpenerClick).toHaveBeenCalledTimes(1);
  });

  it("lets a plain tap's click through untouched", () => {
    const onOpenChange = vi.fn();
    const onOpenerClick = vi.fn();
    render(
      <Harness onOpenChange={onOpenChange} onOpenerClick={onOpenerClick} />,
    );

    const opener = screen.getByTestId("opener");
    // A tap: pointer down and up with no meaningful movement.
    drag(opener, [{ y: 10 }, { y: 12 }]);
    opener.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onOpenerClick).toHaveBeenCalledTimes(1);
  });

  it("unbinds its listeners when the harness unmounts mid-gesture", () => {
    const onOpenChange = vi.fn();
    const { unmount } = render(<Harness onOpenChange={onOpenChange} />);

    screen
      .getByTestId("opener")
      .dispatchEvent(pointerEvent("pointerdown", { clientY: 10 }));
    unmount();
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 200 }));
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 200 }));

    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
