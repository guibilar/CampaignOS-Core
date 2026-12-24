import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { SearchInput } from "./SearchInput";

describe("SearchInput", () => {
  it("is reachable by its accessible name", () => {
    render(<SearchInput aria-label="Search notes" />);

    expect(screen.getByLabelText("Search notes")).toBeInTheDocument();
  });

  it("renders a search input", () => {
    render(<SearchInput aria-label="Search notes" />);

    expect(screen.getByLabelText("Search notes")).toHaveAttribute(
      "type",
      "search",
    );
  });

  it("reports what the user types", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SearchInput aria-label="Search notes" onChange={onChange} />);

    await user.type(screen.getByLabelText("Search notes"), "orc");

    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it("puts the caller's className on the wrapper, not the input", () => {
    render(<SearchInput aria-label="Search notes" className="grow" />);

    const input = screen.getByLabelText("Search notes");
    expect(input).not.toHaveClass("grow");
    expect(input.parentElement).toHaveClass("grow");
  });

  it("forwards a ref to the underlying input so a caller can focus it", () => {
    const ref = createRef<HTMLInputElement>();
    render(<SearchInput aria-label="Search notes" ref={ref} />);

    ref.current?.focus();

    expect(screen.getByLabelText("Search notes")).toHaveFocus();
  });
});
