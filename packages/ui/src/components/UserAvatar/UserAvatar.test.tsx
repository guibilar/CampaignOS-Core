import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { UserAvatar } from "./UserAvatar";

describe("UserAvatar", () => {
  it("shows the picture when there is one", () => {
    render(<UserAvatar displayName="Wren" avatarUrl="/wren.png" />);

    expect(screen.getByRole("presentation")).toHaveAttribute(
      "src",
      "/wren.png",
    );
  });

  // Decorative on purpose: every caller renders the display name beside it,
  // so announcing the name again would be a stutter, not information.
  it("carries no accessible name either way", () => {
    const { rerender } = render(
      <UserAvatar displayName="Wren" avatarUrl="/wren.png" />,
    );
    expect(screen.getByRole("presentation")).toHaveAttribute("alt", "");

    rerender(<UserAvatar displayName="Wren" />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("falls back to the first initial, uppercased", () => {
    render(<UserAvatar displayName="wren" />);

    expect(screen.getByText("W")).toBeInTheDocument();
  });

  it("falls back to ? for a name that is only whitespace", () => {
    render(<UserAvatar displayName="   " />);

    expect(screen.getByText("?")).toBeInTheDocument();
  });

  it("scales the initial with the requested size", () => {
    render(<UserAvatar displayName="Wren" size={44} />);

    expect(screen.getByText("W")).toHaveStyle({
      width: "44px",
      height: "44px",
    });
  });
});
