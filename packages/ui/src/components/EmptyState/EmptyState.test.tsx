import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("renders an inline message as a paragraph by default", () => {
    const { container } = render(<EmptyState>No matching notes.</EmptyState>);

    expect(screen.getByText("No matching notes.")).toBeInTheDocument();
    expect(container.querySelector("p")).toBeInTheDocument();
  });

  it("renders a panel with its title, body and action", () => {
    render(
      <EmptyState
        variant="panel"
        title="No campaigns yet"
        action={<button type="button">New campaign</button>}
      >
        Start one to get going.
      </EmptyState>,
    );

    expect(screen.getByText("No campaigns yet")).toBeInTheDocument();
    expect(screen.getByText("Start one to get going.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "New campaign" }),
    ).toBeInTheDocument();
  });

  it("omits the title and body when the panel has neither", () => {
    render(
      <EmptyState
        variant="panel"
        action={<button type="button">Upload</button>}
      />,
    );

    expect(screen.getByRole("button", { name: "Upload" })).toBeInTheDocument();
  });

  it("keeps a caller's className", () => {
    render(<EmptyState className="grow">Nothing here.</EmptyState>);

    expect(screen.getByText("Nothing here.")).toHaveClass("grow");
  });
});
