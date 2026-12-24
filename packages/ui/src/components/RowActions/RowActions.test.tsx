import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RowActions } from "./RowActions";

describe("RowActions", () => {
  it("renders its children", () => {
    render(
      <RowActions>
        <button type="button">Edit</button>
        <button type="button">Delete</button>
      </RowActions>,
    );

    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("adds the pinned class only when pinned", () => {
    const { rerender } = render(
      <RowActions>
        <button type="button">Edit</button>
      </RowActions>,
    );
    const strip = screen.getByRole("button", { name: "Edit" }).parentElement;
    expect(strip?.className).not.toContain("pinned");

    rerender(
      <RowActions pinned>
        <button type="button">Edit</button>
      </RowActions>,
    );
    expect(strip?.className).toContain("pinned");
  });

  it("merges a custom className", () => {
    render(
      <RowActions className="extra">
        <button type="button">Edit</button>
      </RowActions>,
    );
    const strip = screen.getByRole("button", { name: "Edit" }).parentElement;
    expect(strip?.className).toContain("extra");
  });
});
