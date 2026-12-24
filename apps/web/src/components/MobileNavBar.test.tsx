import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MobileNavBar } from "./MobileNavBar";

function renderNavBar(
  overrides: Partial<Parameters<typeof MobileNavBar>[0]> = {},
) {
  const props = {
    backEnabled: true,
    recentsActive: false,
    onBack: vi.fn(),
    onHome: vi.fn(),
    onRecents: vi.fn(),
    ...overrides,
  };
  render(<MobileNavBar {...props} />);
  return props;
}

describe("MobileNavBar", () => {
  it("disables Back when there is nowhere to go back to", () => {
    renderNavBar({ backEnabled: false });

    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });

  it("reports Back, Home and Recents clicks", async () => {
    const user = userEvent.setup();
    const { onBack, onHome, onRecents } = renderNavBar();

    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("button", { name: "Home" }));
    await user.click(screen.getByRole("button", { name: "Recent apps" }));

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onHome).toHaveBeenCalledTimes(1);
    expect(onRecents).toHaveBeenCalledTimes(1);
  });

  it("marks Recents as pressed while it's open", () => {
    renderNavBar({ recentsActive: true });

    expect(screen.getByRole("button", { name: "Recent apps" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});
