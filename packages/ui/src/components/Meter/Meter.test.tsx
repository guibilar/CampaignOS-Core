import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Meter } from "./Meter";

describe("Meter", () => {
  it("announces the caller's own units when it has them", () => {
    render(
      <Meter
        fraction={9 / 15}
        band="wounded"
        label="Hit Points"
        value={{ now: 9, min: -15, max: 15 }}
      />,
    );

    const meter = screen.getByRole("meter", { name: "Hit Points" });
    expect(meter).toHaveAttribute("aria-valuenow", "9");
    expect(meter).toHaveAttribute("aria-valuemin", "-15");
    expect(meter).toHaveAttribute("aria-valuemax", "15");
  });

  // A masked bar has no real number to disclose, so what it announces is the
  // same thing its width discloses — no more.
  it("falls back to the fill percentage when there is no value to show", () => {
    render(<Meter fraction={0.66} band="critical" label="Hit Points" />);

    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "66");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
  });

  it("says the band aloud when a number would mean nothing", () => {
    render(
      <Meter
        fraction={0.66}
        band="wounded"
        label="Hit Points"
        valueText="Wounded"
      />,
    );

    expect(screen.getByRole("meter")).toHaveAttribute(
      "aria-valuetext",
      "Wounded",
    );
  });

  // meter and progressbar are not interchangeable: one is a scalar in a
  // known range, the other is how far through something we are.
  it("reports under the role the caller asked for", () => {
    render(
      <Meter
        fraction={0.25}
        band="healthy"
        label="Ritual progress"
        role="progressbar"
      />,
    );

    expect(
      screen.getByRole("progressbar", { name: "Ritual progress" }),
    ).toBeInTheDocument();
  });

  // The tray's bar sits beside a reading that already announces the time.
  it("is decorative when given no label", () => {
    render(<Meter fraction={0.5} band="wounded" />);

    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("clamps out-of-range fractions rather than overflowing the track", () => {
    const { rerender } = render(
      <Meter fraction={1.8} band="healthy" label="Hit Points" />,
    );
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "100");

    // A countdown past zero reads negative, which must floor rather than
    // invert the bar.
    rerender(<Meter fraction={-0.4} band="spent" label="Time remaining" />);
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "0");
  });
});
