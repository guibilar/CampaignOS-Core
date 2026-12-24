import { act, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { campaignAccessStore } from "../lib/campaignAccess";
import { CampaignAccessEndedListener } from "./CampaignAccessEndedListener";

const navigateMock = vi.fn();

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

function mount(campaignId = "c1") {
  return render(
    <MemoryRouter>
      <CampaignAccessEndedListener campaignId={campaignId} />
    </MemoryRouter>,
  );
}

describe("CampaignAccessEndedListener", () => {
  beforeEach(() => {
    navigateMock.mockClear();
  });

  it("sends a removed reader to the dashboard, saying why", () => {
    mount();
    act(() => {
      campaignAccessStore.report({ campaignId: "c1", reason: "REMOVED" });
    });
    expect(navigateMock).toHaveBeenCalledWith("/dashboard", {
      replace: true,
      state: { notice: "You were removed from this campaign." },
    });
  });

  it("says so when the campaign was archived", () => {
    mount();
    act(() => {
      campaignAccessStore.report({ campaignId: "c1", reason: "ARCHIVED" });
    });
    expect(navigateMock).toHaveBeenLastCalledWith("/dashboard", {
      replace: true,
      state: { notice: "This campaign was archived." },
    });
  });

  it("ignores another campaign's signal", () => {
    mount("c2");
    act(() => {
      campaignAccessStore.report({ campaignId: "c1", reason: "REMOVED" });
    });
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("ignores a signal from before this desktop opened (removed, re-added, back again)", () => {
    vi.useFakeTimers();
    try {
      campaignAccessStore.report({ campaignId: "c3", reason: "REMOVED" });
      vi.advanceTimersByTime(1_000);
      mount("c3");
      expect(navigateMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("steps off the mobile Back guard before replacing, so the lost campaign is not one Back away", () => {
    window.history.replaceState({ campaignosMobileBackGuard: true }, "");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {
      window.history.replaceState({}, "");
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    });
    try {
      mount("c4");
      act(() => {
        campaignAccessStore.report({ campaignId: "c4", reason: "REMOVED" });
      });
      expect(back).toHaveBeenCalledTimes(1);
      expect(navigateMock).toHaveBeenCalledWith(
        "/dashboard",
        expect.objectContaining({ replace: true }),
      );
      expect(back.mock.invocationCallOrder[0]).toBeLessThan(
        navigateMock.mock.invocationCallOrder[0],
      );
    } finally {
      back.mockRestore();
      window.history.replaceState({}, "");
    }
  });
});
