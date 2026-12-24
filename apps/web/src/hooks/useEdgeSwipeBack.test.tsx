import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useEdgeSwipeBack } from "./useEdgeSwipeBack";

// jsdom gives every element a zero-sized rect, so the hook's "did this start
// within 16px of the left edge" check would pass for any x without this.
// Pinned to a phone-sized box positioned at the viewport origin.
const BOUNDS = { left: 0, top: 0, width: 390, height: 780 };

function Harness({
  onBack,
  enabled,
}: {
  onBack: () => void;
  enabled?: boolean;
}) {
  const swipe = useEdgeSwipeBack({ onBack, enabled });
  return (
    <div data-testid="screen" style={{ width: 390, height: 780 }} {...swipe}>
      <div data-testid="owned" data-gesture-owner="" />
      <div data-testid="no-touch-action" style={{ touchAction: "none" }}>
        <span data-testid="inside-no-touch-action" />
      </div>
    </div>
  );
}

// PointerEvent isn't implemented in jsdom, so the pointer fields are grafted
// onto a MouseEvent — the properties the hook reads (pointerId, pointerType,
// isPrimary, clientX/Y) are all it needs.
function pointerEvent(
  type: string,
  init: {
    clientX: number;
    clientY: number;
    pointerType?: string;
    pointerId?: number;
    isPrimary?: boolean;
  },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
  });
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? "touch" },
    isPrimary: { value: init.isPrimary ?? true },
  });
  return event;
}

function swipe(
  target: HTMLElement,
  points: Array<[number, number]>,
  options: { pointerType?: string; release?: boolean } = {},
) {
  const [[startX, startY], ...rest] = points;
  target.dispatchEvent(
    pointerEvent("pointerdown", {
      clientX: startX,
      clientY: startY,
      pointerType: options.pointerType,
    }),
  );
  for (const [x, y] of rest) {
    window.dispatchEvent(
      pointerEvent("pointermove", {
        clientX: x,
        clientY: y,
        pointerType: options.pointerType,
      }),
    );
  }
  if (options.release !== false) {
    const [lastX, lastY] = points[points.length - 1];
    window.dispatchEvent(
      pointerEvent("pointerup", { clientX: lastX, clientY: lastY }),
    );
  }
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    ...BOUNDS,
    right: BOUNDS.width,
    bottom: BOUNDS.height,
    x: BOUNDS.left,
    y: BOUNDS.top,
    toJSON: () => ({}),
  });
});

describe("useEdgeSwipeBack", () => {
  it("goes back on a rightward drag from the left edge", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    swipe(screen.getByTestId("screen"), [
      [8, 400],
      [40, 402],
      [90, 404],
    ]);

    expect(onBack).toHaveBeenCalledTimes(1);
  });

  // The whole reason the gesture is safe to put on a container full of
  // arbitrary app content: a Leaflet map or a scrolling table owns its own
  // drags everywhere except the 16px gutter.
  it("ignores a drag that starts away from the edge", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    swipe(screen.getByTestId("screen"), [
      [120, 400],
      [200, 402],
      [280, 404],
    ]);

    expect(onBack).not.toHaveBeenCalled();
  });

  it("ignores a drag that starts just past the 16px gutter", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    swipe(screen.getByTestId("screen"), [
      [20, 400],
      [60, 402],
      [110, 404],
    ]);

    expect(onBack).not.toHaveBeenCalled();
  });

  // A map or zoomed image under the edge zone owns its own pan.
  it("leaves a drag that starts on a gesture owner alone", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    swipe(screen.getByTestId("owned"), [
      [8, 400],
      [40, 402],
      [90, 404],
    ]);
    swipe(screen.getByTestId("inside-no-touch-action"), [
      [8, 400],
      [40, 402],
      [90, 404],
    ]);

    expect(onBack).not.toHaveBeenCalled();
  });

  // Stealing a scroll to navigate is a far worse failure than a back gesture
  // that didn't take.
  it("abandons the gesture once it turns into a vertical scroll", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    swipe(screen.getByTestId("screen"), [
      [8, 400],
      [20, 340],
      [90, 300],
    ]);

    expect(onBack).not.toHaveBeenCalled();
  });

  it("ignores a drag that never travels far enough", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    swipe(screen.getByTestId("screen"), [
      [8, 400],
      [30, 401],
      [50, 402],
    ]);

    expect(onBack).not.toHaveBeenCalled();
  });

  // A left-edge mouse drag is a text selection, not a navigation.
  it("ignores a mouse drag", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    swipe(
      screen.getByTestId("screen"),
      [
        [8, 400],
        [90, 402],
      ],
      { pointerType: "mouse" },
    );

    expect(onBack).not.toHaveBeenCalled();
  });

  it("does nothing while disabled", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} enabled={false} />);

    swipe(screen.getByTestId("screen"), [
      [8, 400],
      [90, 402],
    ]);

    expect(onBack).not.toHaveBeenCalled();
  });

  it("fires once per gesture, not once per qualifying move", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    swipe(screen.getByTestId("screen"), [
      [8, 400],
      [90, 402],
      [140, 404],
      [200, 406],
    ]);

    expect(onBack).toHaveBeenCalledTimes(1);
  });

  // A gesture the OS revokes mid-drag fires pointercancel and never
  // pointerup; if that didn't unbind, the next unrelated pointermove
  // anywhere on the page would complete the abandoned swipe.
  it("stops tracking after the OS cancels the gesture", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);

    screen
      .getByTestId("screen")
      .dispatchEvent(pointerEvent("pointerdown", { clientX: 8, clientY: 400 }));
    window.dispatchEvent(
      pointerEvent("pointercancel", { clientX: 20, clientY: 400 }),
    );
    window.dispatchEvent(
      pointerEvent("pointermove", { clientX: 200, clientY: 400 }),
    );

    expect(onBack).not.toHaveBeenCalled();
  });

  // A second finger is never the primary pointer, so it used to return before
  // reaching the "gesture already in flight" check and leave the swipe armed.
  it("abandons the swipe when a second finger lands", () => {
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);
    const target = screen.getByTestId("screen");

    target.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 8, clientY: 400 }),
    );
    target.dispatchEvent(
      pointerEvent("pointerdown", {
        clientX: 200,
        clientY: 300,
        pointerId: 2,
        isPrimary: false,
      }),
    );
    window.dispatchEvent(
      pointerEvent("pointermove", { clientX: 90, clientY: 402 }),
    );

    expect(onBack).not.toHaveBeenCalled();
  });

  it("unbinds its listeners when the screen unmounts mid-gesture", () => {
    const onBack = vi.fn();
    const { unmount } = render(<Harness onBack={onBack} />);

    screen
      .getByTestId("screen")
      .dispatchEvent(pointerEvent("pointerdown", { clientX: 8, clientY: 400 }));
    unmount();
    window.dispatchEvent(
      pointerEvent("pointermove", { clientX: 200, clientY: 400 }),
    );

    expect(onBack).not.toHaveBeenCalled();
  });
});
