import { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { MAX_SCALE, useImageZoom } from "./useImageZoom";

// jsdom lays nothing out, so the hook's two measurements are stubbed to a
// 400x400 window holding a 4:3 picture contain-fitted to 400x300. At 2x that
// picture is 800x600, i.e. 200px of horizontal and 100px of vertical slack —
// the numbers the pan assertions below are written against.
const VIEWPORT = 400;
const IMAGE_WIDTH = 400;
const IMAGE_HEIGHT = 300;

// renderHook can't drive this one: the hook measures two real elements, so
// the fixture is a miniature ImageWindow. Everything it reports comes back
// out through the DOM (data attributes and the buttons below) rather than a
// captured `result.current`, which would mean writing to a module variable
// during render.
function Harness() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const zoom = useImageZoom(viewportRef, imageRef);

  return (
    <div>
      <div
        data-testid="viewport"
        ref={viewportRef}
        role="group"
        aria-label="Ravenna"
        data-can-zoom-in={zoom.canZoomIn}
        data-can-zoom-out={zoom.canZoomOut}
        data-can-pan={zoom.canPan}
        data-panning={zoom.isPanning}
        // The keyboard handling under test needs a focus target; ImageWindow
        // carries the same shape, with the same justification.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        {...zoom.viewportProps}
      >
        <img
          data-testid="image"
          ref={imageRef}
          alt="Ravenna"
          style={zoom.imageStyle}
        />
      </div>
      <button type="button" data-testid="zoom-in" onClick={zoom.zoomIn}>
        in
      </button>
      <button type="button" data-testid="zoom-out" onClick={zoom.zoomOut}>
        out
      </button>
      <button type="button" data-testid="reset" onClick={zoom.reset}>
        reset
      </button>
    </div>
  );
}

// The three controls, as the window's own buttons would drive them.
function zoomIn() {
  fireEvent.click(screen.getByTestId("zoom-in"));
}

function zoomOut() {
  fireEvent.click(screen.getByTestId("zoom-out"));
}

function reset() {
  fireEvent.click(screen.getByTestId("reset"));
}

// What the hook currently reports about itself, read back off the viewport.
function flags(viewport: HTMLElement) {
  return {
    canZoomIn: viewport.dataset.canZoomIn === "true",
    canZoomOut: viewport.dataset.canZoomOut === "true",
    canPan: viewport.dataset.canPan === "true",
    isPanning: viewport.dataset.panning === "true",
  };
}

function setup() {
  render(<Harness />);
  const viewport = screen.getByTestId("viewport");
  const image = screen.getByTestId("image");

  size(viewport, { client: VIEWPORT });
  size(image, { offset: { width: IMAGE_WIDTH, height: IMAGE_HEIGHT } });

  return { viewport, image };
}

function size(
  element: HTMLElement,
  dimensions: { client?: number; offset?: { width: number; height: number } },
) {
  if (dimensions.client !== undefined) {
    define(element, "clientWidth", dimensions.client);
    define(element, "clientHeight", dimensions.client);
  }
  if (dimensions.offset) {
    define(element, "offsetWidth", dimensions.offset.width);
    define(element, "offsetHeight", dimensions.offset.height);
  }
}

function define(element: HTMLElement, property: string, value: number) {
  Object.defineProperty(element, property, {
    configurable: true,
    value,
  });
}

// The rendered transform, parsed back into the numbers the hook put in it.
// jsdom drops a zero second argument when it serializes (`translate(5px)`
// for `translate(5px, 0px)`), so the y offset is optional and defaults to 0.
function transform(image: HTMLElement) {
  const match =
    /translate\((-?[\d.]+)px(?:, (-?[\d.]+)px)?\) scale\(([\d.]+)\)/.exec(
      image.style.transform,
    );
  if (!match) {
    throw new Error(`unparsed transform: ${image.style.transform}`);
  }
  return {
    x: Number(match[1]),
    y: Number(match[2] ?? 0),
    scale: Number(match[3]),
  };
}

// PointerEvent isn't implemented in jsdom, so the pointer fields are grafted
// onto a MouseEvent — same trick as useTopSheetDrag.test.tsx.
function pointerEvent(
  type: string,
  init: { x: number; y: number; pointerId?: number; pointerType?: string },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.x,
    clientY: init.y,
  });
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? "mouse" },
    isPrimary: { value: true },
    button: { value: 0 },
  });
  return event;
}

function wheel(target: HTMLElement, deltaY: number, at = { x: 200, y: 200 }) {
  const event = new WheelEvent("wheel", {
    bubbles: true,
    cancelable: true,
    deltaY,
    clientX: at.x,
    clientY: at.y,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function drag(
  viewport: HTMLElement,
  points: Array<{ x: number; y: number }>,
  options: { pointerId?: number; release?: boolean } = {},
) {
  const [start, ...rest] = points;
  act(() => {
    viewport.dispatchEvent(
      pointerEvent("pointerdown", { ...start, pointerId: options.pointerId }),
    );
  });
  for (const point of rest) {
    act(() => {
      window.dispatchEvent(
        pointerEvent("pointermove", { ...point, pointerId: options.pointerId }),
      );
    });
  }
  if (options.release !== false) {
    act(() => {
      window.dispatchEvent(
        pointerEvent("pointerup", {
          ...points[points.length - 1],
          pointerId: options.pointerId,
        }),
      );
    });
  }
}

function press(viewport: HTMLElement, key: string) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key,
  });
  act(() => {
    viewport.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  // Centred on the origin, so a client point of 200,200 is the middle of the
  // 400x400 viewport and the anchor maths has a known zero.
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: VIEWPORT,
      height: VIEWPORT,
      right: VIEWPORT,
      bottom: VIEWPORT,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };
});

describe("useImageZoom", () => {
  it("starts fit, with nothing to zoom out of or pan", () => {
    const { viewport, image } = setup();

    expect(transform(image)).toEqual({ x: 0, y: 0, scale: 1 });
    expect(flags(viewport)).toMatchObject({
      canZoomIn: true,
      canZoomOut: false,
      canPan: false,
    });
  });

  it("steps in and back out again, landing exactly on fit", () => {
    const { viewport, image } = setup();

    zoomIn();
    expect(transform(image).scale).toBeCloseTo(1.25);
    expect(flags(viewport)).toMatchObject({ canZoomOut: true, canPan: true });

    zoomOut();
    expect(transform(image).scale).toBe(1);
    expect(flags(viewport).canZoomOut).toBe(false);
  });

  it("stops at the ends of the range rather than running away", () => {
    const { viewport, image } = setup();

    for (let click = 0; click < 20; click += 1) {
      zoomIn();
    }
    expect(transform(image).scale).toBe(MAX_SCALE);
    expect(flags(viewport).canZoomIn).toBe(false);

    for (let click = 0; click < 40; click += 1) {
      zoomOut();
    }
    expect(transform(image).scale).toBe(1);
  });

  it("resets to fit from anywhere", () => {
    const { image } = setup();

    zoomIn();
    zoomIn();
    reset();

    expect(transform(image)).toEqual({ x: 0, y: 0, scale: 1 });
  });

  it("zooms on the wheel, and swallows the scroll it rode in on", () => {
    const { viewport, image } = setup();

    const event = wheel(viewport, -100);

    expect(transform(image).scale).toBeGreaterThan(1);
    // Without this a trackpad pinch zooms the whole browser page instead.
    expect(event.defaultPrevented).toBe(true);

    wheel(viewport, 400);
    expect(transform(image).scale).toBe(1);
  });

  it("keeps the point under the pointer still while the wheel zooms", () => {
    const { viewport, image } = setup();

    // Right of centre: the picture has to slide left to leave that pixel
    // where it was.
    wheel(viewport, -200, { x: 340, y: 200 });

    const after = transform(image);
    expect(after.scale).toBeGreaterThan(1);
    expect(after.x).toBeCloseTo(140 * (1 - after.scale));
  });

  it("toggles between fit and 2x on a double-click", () => {
    const { viewport, image } = setup();

    act(() => {
      viewport.dispatchEvent(
        new MouseEvent("dblclick", {
          bubbles: true,
          clientX: 200,
          clientY: 200,
        }),
      );
    });
    expect(transform(image).scale).toBe(2);

    act(() => {
      viewport.dispatchEvent(
        new MouseEvent("dblclick", {
          bubbles: true,
          clientX: 200,
          clientY: 200,
        }),
      );
    });
    expect(transform(image)).toEqual({ x: 0, y: 0, scale: 1 });
  });

  it("drags the magnified picture around", () => {
    const { viewport, image } = setup();
    zoomIn();
    zoomIn();
    zoomIn();

    drag(viewport, [
      { x: 200, y: 200 },
      { x: 260, y: 230 },
    ]);

    expect(transform(image).x).toBeCloseTo(60);
    expect(transform(image).y).toBeCloseTo(30);
    // The grabbing cursor is only for the duration of the drag.
    expect(flags(viewport).isPanning).toBe(false);
  });

  it("stops the drag at the picture's own edges", () => {
    const { viewport, image } = setup();
    act(() => {
      viewport.dispatchEvent(
        new MouseEvent("dblclick", {
          bubbles: true,
          clientX: 200,
          clientY: 200,
        }),
      );
    });

    // 2x: an 800x600 picture in a 400x400 window has 200/100 of slack.
    drag(viewport, [
      { x: 200, y: 200 },
      { x: 900, y: 900 },
    ]);

    expect(transform(image)).toEqual({ x: 200, y: 100, scale: 2 });
  });

  it("does not drag a picture that still fits the window", () => {
    const { viewport, image } = setup();

    drag(viewport, [
      { x: 200, y: 200 },
      { x: 320, y: 320 },
    ]);

    expect(transform(image)).toEqual({ x: 0, y: 0, scale: 1 });
    expect(flags(viewport).isPanning).toBe(false);
  });

  it("zooms to the spread of a two-finger pinch", () => {
    const { viewport, image } = setup();

    drag(viewport, [{ x: 150, y: 200 }], { pointerId: 1, release: false });
    drag(viewport, [{ x: 250, y: 200 }], { pointerId: 2, release: false });

    // Fingers 100px apart, spread to 300px: three times the scale.
    act(() => {
      window.dispatchEvent(
        pointerEvent("pointermove", { x: 50, y: 200, pointerId: 1 }),
      );
    });
    act(() => {
      window.dispatchEvent(
        pointerEvent("pointermove", { x: 350, y: 200, pointerId: 2 }),
      );
    });

    expect(transform(image).scale).toBeCloseTo(3);
  });

  it("survives two fingers landing on the same spot", () => {
    const { viewport, image } = setup();

    drag(viewport, [{ x: 200, y: 200 }], { pointerId: 1, release: false });
    drag(viewport, [{ x: 200, y: 200 }], { pointerId: 2, release: false });

    // No distance to scale from yet: the first move only starts the pinch.
    act(() => {
      window.dispatchEvent(
        pointerEvent("pointermove", { x: 150, y: 200, pointerId: 1 }),
      );
    });
    expect(transform(image).scale).toBe(1);
    // Then it scales from there, never through NaN.
    act(() => {
      window.dispatchEvent(
        pointerEvent("pointermove", { x: 100, y: 200, pointerId: 1 }),
      );
    });
    const { scale, x, y } = transform(image);
    expect(
      Number.isFinite(scale) && Number.isFinite(x) && Number.isFinite(y),
    ).toBe(true);
    expect(scale).toBeCloseTo(2);
  });

  it("answers the keyboard, and keeps the arrows from scrolling the page", () => {
    const { viewport, image } = setup();

    press(viewport, "+");
    expect(transform(image).scale).toBeCloseTo(1.25);

    press(viewport, "-");
    expect(transform(image).scale).toBe(1);

    press(viewport, "+");
    press(viewport, "+");
    press(viewport, "+");
    const arrow = press(viewport, "ArrowRight");
    expect(transform(image).x).toBeCloseTo(-48);
    expect(arrow.defaultPrevented).toBe(true);

    press(viewport, "0");
    expect(transform(image)).toEqual({ x: 0, y: 0, scale: 1 });
  });

  it("leaves a modified shortcut to the browser", () => {
    const { viewport, image } = setup();

    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "0",
      ctrlKey: true,
    });
    zoomIn();
    act(() => {
      viewport.dispatchEvent(event);
    });

    expect(transform(image).scale).toBeCloseTo(1.25);
    expect(event.defaultPrevented).toBe(false);
  });
});
