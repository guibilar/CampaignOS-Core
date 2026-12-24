import { createRef } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useQuery, useSubscription } from "urql";

import { TimerTrayWidget } from "./TimerTrayWidget";
import type { TimerTrayState, TimerTrayWidgetHandle } from "./TimerTrayWidget";
import {
  CampaignTimersDocument,
  OnCampaignTimerChangedDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useSubscription: vi.fn() };
});

const NOW = Date.parse("2026-06-01T12:00:00.000Z");

interface TimerOverrides {
  id?: string;
  label?: string;
  mode?: "STOPWATCH" | "COUNTDOWN" | "ROUND";
  state?: "IDLE" | "RUNNING" | "PAUSED";
  durationSeconds?: number | null;
  elapsedSeconds?: number;
  startedAt?: string | null;
  roundNumber?: number;
}

function timer(overrides: TimerOverrides = {}) {
  return {
    id: "timer-1",
    campaignId: "camp-1",
    label: "Ritual",
    mode: "COUNTDOWN" as const,
    state: "RUNNING" as const,
    durationSeconds: 60,
    elapsedSeconds: 0,
    startedAt: new Date(NOW - 20_000).toISOString(),
    roundNumber: 1,
    visibleToPlayers: true,
    autoAdvanceTurn: false,
    serverNow: new Date(NOW).toISOString(),
    ...overrides,
  };
}

function setupMocks(timers: ReturnType<typeof timer>[]) {
  const result = {
    data: { campaignTimers: timers },
    fetching: false,
    stale: false,
  };

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === CampaignTimersDocument) return [result, vi.fn()];
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnCampaignTimerChangedDocument) {
      return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("TimerTrayWidget", () => {
  it("reports the most urgent running timer to the tray", () => {
    vi.setSystemTime(NOW);
    setupMocks([
      timer({ id: "far", label: "Session", durationSeconds: 3600 }),
      timer({ id: "near", label: "Turn", durationSeconds: 30 }),
    ]);
    const onTrayChange = vi.fn();

    render(<TimerTrayWidget campaignId="camp-1" onTrayChange={onTrayChange} />);

    const state = onTrayChange.mock.calls.at(-1)?.[0] as TimerTrayState;
    expect(state.label).toBe("Turn");
    // 30s duration, started 20s ago → 10s left, which is the critical band.
    expect(state.reading).toBe("0:10");
    expect(state.urgency).toBe("critical");
  });

  it("reports null when nothing is running, so the tray shows no pill", () => {
    vi.setSystemTime(NOW);
    setupMocks([timer({ state: "PAUSED", startedAt: null })]);
    const onTrayChange = vi.fn();

    render(<TimerTrayWidget campaignId="camp-1" onTrayChange={onTrayChange} />);

    expect(onTrayChange).toHaveBeenLastCalledWith(null);
  });

  it("renders nothing until expanded", () => {
    vi.setSystemTime(NOW);
    setupMocks([timer()]);

    const { container } = render(<TimerTrayWidget campaignId="camp-1" />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows the running timers once the tray expands it", async () => {
    vi.setSystemTime(NOW);
    setupMocks([timer({ label: "Ritual" })]);
    const ref = createRef<TimerTrayWidgetHandle>();

    render(<TimerTrayWidget ref={ref} campaignId="camp-1" />);
    act(() => ref.current?.expand());

    expect(
      screen.getByRole("group", { name: /running timers/i }),
    ).toBeVisible();
    expect(screen.getByText("Ritual")).toBeInTheDocument();
    expect(screen.getByText("0:40")).toBeInTheDocument();
  });

  it("collapses again from its own header button", async () => {
    vi.useRealTimers();
    setupMocks([
      timer({ startedAt: new Date(Date.now() - 20_000).toISOString() }),
    ]);
    const user = userEvent.setup();
    const ref = createRef<TimerTrayWidgetHandle>();

    render(<TimerTrayWidget ref={ref} campaignId="camp-1" />);
    act(() => ref.current?.expand());

    await user.click(screen.getByRole("button", { name: /collapse timers/i }));

    expect(
      screen.queryByRole("group", { name: /running timers/i }),
    ).not.toBeInTheDocument();
  });

  it("closes for real when the last running timer stops, so the next start doesn't pop it open", () => {
    vi.setSystemTime(NOW);
    setupMocks([timer({ label: "Ritual" })]);
    const ref = createRef<TimerTrayWidgetHandle>();
    const { rerender } = render(
      <TimerTrayWidget ref={ref} campaignId="camp-1" />,
    );
    act(() => ref.current?.expand());
    expect(screen.getByText("Ritual")).toBeInTheDocument();

    // The Storyteller pauses it…
    setupMocks([timer({ state: "PAUSED", startedAt: null })]);
    rerender(<TimerTrayWidget ref={ref} campaignId="camp-1" />);
    // …and later starts another.
    setupMocks([timer({ id: "timer-2", label: "Doom" })]);
    rerender(<TimerTrayWidget ref={ref} campaignId="camp-1" />);

    expect(
      screen.queryByRole("group", { name: /running timers/i }),
    ).not.toBeInTheDocument();
  });

  it("shows a round clock's round number", () => {
    vi.setSystemTime(NOW);
    setupMocks([timer({ mode: "ROUND", durationSeconds: 30, roundNumber: 7 })]);
    const ref = createRef<TimerTrayWidgetHandle>();

    render(<TimerTrayWidget ref={ref} campaignId="camp-1" />);
    act(() => ref.current?.expand());

    expect(screen.getByText("Round 7")).toBeInTheDocument();
  });

  describe("mobile top-sheet variant", () => {
    it("renders a Timers sheet when open with running timers", () => {
      vi.setSystemTime(NOW);
      setupMocks([timer({ label: "Ritual" })]);

      render(
        <TimerTrayWidget
          campaignId="camp-1"
          variant="mobile"
          mobileOpen
          onMobileOpenChange={vi.fn()}
        />,
      );

      expect(
        screen.getByRole("dialog", { name: "Timers" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Ritual")).toBeInTheDocument();
      expect(screen.getByText("0:40")).toBeInTheDocument();
    });

    it("renders nothing while closed, even with running timers", () => {
      vi.setSystemTime(NOW);
      setupMocks([timer()]);

      const { container } = render(
        <TimerTrayWidget
          campaignId="camp-1"
          variant="mobile"
          mobileOpen={false}
          onMobileOpenChange={vi.fn()}
        />,
      );

      expect(container).toBeEmptyDOMElement();
    });

    it("renders nothing when open with no running timers", () => {
      vi.setSystemTime(NOW);
      setupMocks([timer({ state: "PAUSED", startedAt: null })]);

      const { container } = render(
        <TimerTrayWidget
          campaignId="camp-1"
          variant="mobile"
          mobileOpen
          onMobileOpenChange={vi.fn()}
        />,
      );

      expect(container).toBeEmptyDOMElement();
    });

    it("asks the page to close the sheet when nothing is left running", () => {
      vi.setSystemTime(NOW);
      setupMocks([timer({ state: "PAUSED", startedAt: null })]);
      const onMobileOpenChange = vi.fn();

      render(
        <TimerTrayWidget
          campaignId="camp-1"
          variant="mobile"
          mobileOpen
          onMobileOpenChange={onMobileOpenChange}
        />,
      );

      expect(onMobileOpenChange).toHaveBeenCalledWith(false);
    });

    it("closes through the controlled callback", async () => {
      vi.useRealTimers();
      setupMocks([
        timer({ startedAt: new Date(Date.now() - 20_000).toISOString() }),
      ]);
      const user = userEvent.setup();
      const onMobileOpenChange = vi.fn();

      render(
        <TimerTrayWidget
          campaignId="camp-1"
          variant="mobile"
          mobileOpen
          onMobileOpenChange={onMobileOpenChange}
        />,
      );

      await user.click(screen.getByRole("button", { name: "Close" }));

      expect(onMobileOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("prefers a countdown over a stopwatch for the pill", () => {
    vi.setSystemTime(NOW);
    setupMocks([
      timer({
        id: "session",
        label: "Session",
        mode: "STOPWATCH",
        durationSeconds: null,
      }),
      timer({ id: "ritual", label: "Ritual", durationSeconds: 600 }),
    ]);
    const onTrayChange = vi.fn();

    render(<TimerTrayWidget campaignId="camp-1" onTrayChange={onTrayChange} />);

    const state = onTrayChange.mock.calls.at(-1)?.[0] as TimerTrayState;
    expect(state.label).toBe("Ritual");
  });
});
