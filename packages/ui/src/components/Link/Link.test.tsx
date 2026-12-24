import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Link } from "./Link";

describe("Link", () => {
  it("renders as an anchor by default", () => {
    render(<Link href="/dashboard">Dashboard</Link>);

    const link = screen.getByRole("link", { name: "Dashboard" });
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "/dashboard");
  });

  it("renders as the element passed via the as prop", () => {
    function FakeRouterLink({
      to,
      children,
    }: {
      to: string;
      children: React.ReactNode;
    }) {
      return <a href={to}>{children}</a>;
    }

    render(
      <Link as={FakeRouterLink} to="/register">
        Register
      </Link>,
    );

    expect(screen.getByRole("link", { name: "Register" })).toHaveAttribute(
      "href",
      "/register",
    );
  });

  // The link-shaped button: an in-app action that opens a window rather than
  // navigating. Four call sites use it, and the reset that makes a <button>
  // stop looking like one lives in this component's stylesheet — see the
  // comment on `.link` for what happened while it didn't.
  it("renders as a real button when asked for one", async () => {
    const onClick = vi.fn();

    render(
      <Link as="button" type="button" onClick={onClick}>
        Abigail Marsh
      </Link>,
    );

    const button = screen.getByRole("button", { name: "Abigail Marsh" });
    expect(button.tagName).toBe("BUTTON");

    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
