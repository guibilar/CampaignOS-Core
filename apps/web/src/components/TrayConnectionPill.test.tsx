import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TrayConnectionPill } from "./TrayConnectionPill";

// The pill deliberately waits before announcing anything, so every assertion
// here has to move the clock.
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Push time forward inside act, so the pill's timers flush into the render. */
function tick(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("TrayConnectionPill", () => {
  it("says nothing while connected", () => {
    const { container } = render(
      <TrayConnectionPill phase="connected" resumes={0} />,
    );

    tick(10_000);

    // An exception reporter, not a status readout: a permanent "Live" badge is
    // furniture, and furniture is not read.
    expect(container).toBeEmptyDOMElement();
  });

  it("stays quiet through a brief blip", () => {
    const { container, rerender } = render(
      <TrayConnectionPill phase="reconnecting" resumes={0} />,
    );

    tick(1_000);
    rerender(<TrayConnectionPill phase="connected" resumes={0} />);
    tick(10_000);

    // Reconnection is usually instant. A pill that blinks on every blip teaches
    // people to ignore it, which is the opposite of the point.
    expect(container).toBeEmptyDOMElement();
  });

  it("announces a reconnection that is actually taking a while", () => {
    render(<TrayConnectionPill phase="reconnecting" resumes={0} />);

    tick(2_000);

    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting");
  });

  it("distinguishes being offline from reconnecting", () => {
    render(<TrayConnectionPill phase="offline" resumes={0} />);

    tick(2_000);

    expect(screen.getByRole("status")).toHaveTextContent("Offline");
  });

  it("confirms a resume, then gets out of the way", () => {
    const { rerender } = render(
      <TrayConnectionPill phase="reconnecting" resumes={0} />,
    );
    tick(2_000);

    rerender(<TrayConnectionPill phase="connected" resumes={1} />);

    // Worth saying: every window has just re-read, so content changed under the
    // reader and this explains why.
    expect(screen.getByRole("status")).toHaveTextContent("Reconnected");

    tick(3_000);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reports a refused subscription as something a reload fixes", () => {
    render(<TrayConnectionPill phase="degraded" resumes={0} />);

    // No announce delay and no spinner: nothing is going to reconnect, so
    // implying a wait would be a lie.
    expect(screen.getByRole("status")).toHaveTextContent("reload");
  });

  it("says live updates stopped at once, with a Reload, instead of an endless Reconnecting…", () => {
    const onReload = vi.fn();
    render(
      <TrayConnectionPill phase="stopped" resumes={0} onReload={onReload} />,
    );

    // No announce delay: reaching this state already took a run of failures.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Live updates stopped",
    );
    expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
    act(() => {
      screen.getByRole("button", { name: "Reload" }).click();
    });
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("clears the stopped state once the socket recovers on its own", () => {
    const { container, rerender } = render(
      <TrayConnectionPill phase="stopped" resumes={0} />,
    );
    rerender(<TrayConnectionPill phase="connected" resumes={1} />);
    expect(screen.queryByText("Live updates stopped")).not.toBeInTheDocument();
    tick(5_000);
    expect(container).toBeEmptyDOMElement();
  });
});
