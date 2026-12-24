import { act, render, screen } from "@testing-library/react";
import { Search, Star } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";

import { ChromeIcon } from "./ChromeIcon";
import {
  clearAllChromeIconOverrides,
  setChromeIconOverride,
} from "./chromeIconRegistry";

afterEach(() => {
  clearAllChromeIconOverrides();
});

describe("ChromeIcon", () => {
  it("renders the fallback lucide icon when nothing is registered", () => {
    render(
      <ChromeIcon name="windowClose" fallback={Search} data-testid="icon" />,
    );

    expect(screen.getByTestId("icon")).toBeInTheDocument();
  });

  it("renders a registered override instead of the fallback", () => {
    function CustomIcon(props: { "data-testid"?: string }) {
      return <svg data-testid={props["data-testid"]} data-custom="true" />;
    }
    setChromeIconOverride("windowClose", CustomIcon);

    render(
      <ChromeIcon name="windowClose" fallback={Star} data-testid="icon" />,
    );

    expect(screen.getByTestId("icon")).toHaveAttribute("data-custom", "true");
  });

  it("re-renders when an override is registered after mount", () => {
    render(
      <ChromeIcon name="windowClose" fallback={Search} data-testid="icon" />,
    );
    expect(screen.getByTestId("icon")).not.toHaveAttribute("data-custom");

    function CustomIcon(props: { "data-testid"?: string }) {
      return <svg data-testid={props["data-testid"]} data-custom="true" />;
    }
    act(() => {
      setChromeIconOverride("windowClose", CustomIcon);
    });

    expect(screen.getByTestId("icon")).toHaveAttribute("data-custom", "true");
  });

  it("falls back again once an override is cleared", () => {
    function CustomIcon(props: { "data-testid"?: string }) {
      return <svg data-testid={props["data-testid"]} data-custom="true" />;
    }
    setChromeIconOverride("windowClose", CustomIcon);
    render(
      <ChromeIcon name="windowClose" fallback={Search} data-testid="icon" />,
    );
    expect(screen.getByTestId("icon")).toHaveAttribute("data-custom", "true");

    act(() => {
      clearAllChromeIconOverrides();
    });

    expect(screen.getByTestId("icon")).not.toHaveAttribute("data-custom");
  });
});
