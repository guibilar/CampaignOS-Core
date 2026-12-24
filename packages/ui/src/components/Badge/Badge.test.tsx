import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

import { Badge } from "./Badge";

describe("Badge", () => {
  it("renders its children", () => {
    render(<Badge>Owner</Badge>);

    expect(screen.getByText("Owner")).toBeInTheDocument();
  });

  it("applies the variant and size classes", () => {
    render(
      <Badge variant="danger" size="sm">
        Banned
      </Badge>,
    );

    expect(screen.getByText("Banned").className).toMatch(/danger/);
    expect(screen.getByText("Banned").className).toMatch(/sm/);
  });

  it("only uppercases when asked to", () => {
    const { rerender } = render(<Badge>a tag</Badge>);
    expect(screen.getByText("a tag").className).not.toMatch(/caps/);

    rerender(<Badge caps>a tag</Badge>);
    expect(screen.getByText("a tag").className).toMatch(/caps/);
  });

  it("keeps a caller's own className alongside its own", () => {
    render(<Badge className="mine">Tag</Badge>);

    expect(screen.getByText("Tag")).toHaveClass("mine");
    expect(screen.getByText("Tag").className).toMatch(/badge/);
  });

  it("forwards a ref to the underlying element", () => {
    const ref = createRef<HTMLSpanElement>();
    render(<Badge ref={ref}>Tag</Badge>);

    expect(ref.current).toBeInstanceOf(HTMLSpanElement);
  });

  it("stays an inert span by default", () => {
    render(<Badge>Tag</Badge>);

    const badge = screen.getByText("Tag");
    expect(badge.tagName).toBe("SPAN");
    expect(badge.className).not.toMatch(/interactive/);
  });

  it('renders a real button with the interactive treatment when as="button"', () => {
    render(<Badge as="button">Open me</Badge>);

    const chip = screen.getByRole("button", { name: "Open me" });
    expect(chip).toHaveAttribute("type", "button");
    expect(chip.className).toMatch(/interactive/);
  });

  // The toggle chip: the chat whisper picker and the entity-type suggestions
  // each hand-rolled this, and had drifted to different "on" treatments.
  it("renders a pressed toggle chip", () => {
    render(
      <Badge as="button" aria-pressed>
        wren
      </Badge>,
    );

    expect(screen.getByRole("button", { pressed: true })).toBeInTheDocument();
  });

  it("can be disabled, but only as a button", () => {
    const { rerender } = render(
      <Badge as="button" disabled>
        wren
      </Badge>,
    );
    expect(screen.getByRole("button")).toBeDisabled();

    rerender(<Badge disabled>wren</Badge>);
    expect(screen.getByText("wren")).not.toHaveAttribute("disabled");
  });
});
