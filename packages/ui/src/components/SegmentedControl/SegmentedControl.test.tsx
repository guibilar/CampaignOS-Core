// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SegmentedControl } from "./SegmentedControl";

const OPTIONS = [
  { value: "regular", label: "Regular" },
  { value: "hard", label: "Hard" },
  { value: "extreme", label: "Extreme" },
];

describe("SegmentedControl", () => {
  it("renders a named group with one pressed button per option", () => {
    render(
      <SegmentedControl
        options={OPTIONS}
        value="hard"
        onChange={() => {}}
        aria-label="Roll difficulty"
      />,
    );

    const group = screen.getByRole("group", { name: "Roll difficulty" });
    expect(group).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Regular" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Hard" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("reports the clicked option's value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SegmentedControl
        options={OPTIONS}
        value="regular"
        onChange={onChange}
        aria-label="Roll difficulty"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Extreme" }));
    expect(onChange).toHaveBeenCalledWith("extreme");
  });

  it("names an icon-only option from its title", () => {
    render(
      <SegmentedControl
        options={[
          { value: "list", label: <svg aria-hidden="true" />, title: "List" },
        ]}
        value="list"
        onChange={() => {}}
        aria-label="View"
      />,
    );

    const button = screen.getByRole("button", { name: "List" });
    expect(button).toHaveAttribute("title", "List");
    expect(button).toHaveAttribute("data-value", "list");
  });
});
