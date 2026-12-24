import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SettingsSection } from "./SettingsSection";

describe("SettingsSection", () => {
  it("renders its heading as a real heading", () => {
    render(
      <SettingsSection title="API tokens">
        <p>Body</p>
      </SettingsSection>,
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "API tokens" }),
    ).toBeInTheDocument();
  });

  it("is a landmark-friendly section either way", () => {
    const { container } = render(
      <SettingsSection>
        <p>Body</p>
      </SettingsSection>,
    );

    expect(container.querySelector("section")).toBeInTheDocument();
  });

  // The admin users table is a bare panel with no heading — it should still
  // be this card rather than a fourth copy of the stylesheet.
  it("omits the heading entirely when it has no title", () => {
    render(
      <SettingsSection>
        <p>Body</p>
      </SettingsSection>,
    );

    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  // Separate from children so the content below isn't squeezed into the
  // lede's own measure.
  it("renders the lede above the content", () => {
    render(
      <SettingsSection title="Tokens" description="Long-lived API keys.">
        <p>Body</p>
      </SettingsSection>,
    );

    const lede = screen.getByText("Long-lived API keys.");
    const body = screen.getByText("Body");
    expect(lede.compareDocumentPosition(body)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});
