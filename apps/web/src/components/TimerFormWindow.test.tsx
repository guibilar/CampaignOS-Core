import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { TimerFormWindow } from "./TimerFormWindow";
import type { TimerRow } from "./TimerFormWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CreateCampaignTimerDocument,
  UpdateCampaignTimerDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

function setupMocks() {
  const createTimer = vi
    .fn()
    .mockResolvedValue({ data: { createCampaignTimer: { id: "timer-1" } } });
  const updateTimer = vi
    .fn()
    .mockResolvedValue({ data: { updateCampaignTimer: { id: "timer-1" } } });

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    const idle = { fetching: false, error: undefined, stale: false };
    if (document === CreateCampaignTimerDocument) return [idle, createTimer];
    if (document === UpdateCampaignTimerDocument) return [idle, updateTimer];
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createTimer, updateTimer };
}

function renderForm(
  overrides: Partial<Parameters<typeof TimerFormWindow>[0]> = {},
) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const chromeApi = {
    setLoading: vi.fn(),
    setOnRefresh: vi.fn(),
    setTitleBarAction: vi.fn(),
    setHasUnsavedChanges: vi.fn(),
  };

  render(
    <WindowChromeContext.Provider value={chromeApi}>
      <TimerFormWindow
        campaignId="camp-1"
        mode={{ mode: "create" }}
        onSaved={onSaved}
        onClose={onClose}
        {...overrides}
      />
    </WindowChromeContext.Provider>,
  );

  return { onSaved, onClose, chromeApi };
}

const existing: TimerRow = {
  id: "timer-1",
  label: "Ritual",
  mode: "COUNTDOWN",
  durationSeconds: 90,
  visibleToPlayers: true,
};

describe("TimerFormWindow", () => {
  it("creates a countdown from a clock-style duration", async () => {
    const { createTimer } = setupMocks();
    const { onSaved, onClose } = renderForm();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Label"), "Ritual");
    await user.clear(screen.getByLabelText("Duration"));
    await user.type(screen.getByLabelText("Duration"), "1:30");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(createTimer).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          label: "Ritual",
          mode: "COUNTDOWN",
          durationSeconds: 90,
          visibleToPlayers: true,
          // False on a COUNTDOWN whatever the box says — the setting only
          // exists on a round clock.
          autoAdvanceTurn: false,
        },
      }),
    );
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("accepts a bare seconds count too", async () => {
    const { createTimer } = setupMocks();
    renderForm();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Label"), "Break");
    await user.type(screen.getByLabelText("Duration"), "600");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(createTimer).toHaveBeenCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({ durationSeconds: 600 }),
        }),
      ),
    );
  });

  it("rejects an unparseable duration without calling the API", async () => {
    const { createTimer } = setupMocks();
    renderForm();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Label"), "Ritual");
    await user.type(screen.getByLabelText("Duration"), "soon");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(/enter a duration as seconds/i),
    ).toBeInTheDocument();
    expect(createTimer).not.toHaveBeenCalled();
  });

  // The server refuses past a day; caught here rather than as a banner after
  // a round trip.
  it("rejects a duration over 24 hours without calling the API", async () => {
    const { createTimer } = setupMocks();
    renderForm();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Label"), "Ritual");
    await user.type(screen.getByLabelText("Duration"), "24:00:01");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("A timer can run for at most 24 hours."),
    ).toBeInTheDocument();
    expect(createTimer).not.toHaveBeenCalled();
  });

  it("hides the duration field for a stopwatch and sends null", async () => {
    const { createTimer } = setupMocks();
    renderForm();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Label"), "Session");
    await user.selectOptions(screen.getByLabelText("Type"), "STOPWATCH");

    expect(screen.queryByLabelText("Duration")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(createTimer).toHaveBeenCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({
            mode: "STOPWATCH",
            durationSeconds: null,
          }),
        }),
      ),
    );
  });

  it("seeds a new round clock from the campaign's default turn length", async () => {
    setupMocks();
    renderForm({ defaultTurnSeconds: 45 });
    const user = userEvent.setup();

    await user.clear(screen.getByLabelText("Duration"));
    await user.selectOptions(screen.getByLabelText("Type"), "ROUND");

    expect(screen.getByLabelText("Duration")).toHaveValue("0:45");
  });

  it("disables round mode when the campaign already has a round clock", () => {
    setupMocks();
    renderForm({ hasRoundTimer: true });

    expect(screen.getByRole("option", { name: /round clock/i })).toBeDisabled();
    expect(screen.getByText(/already has a round clock/i)).toBeInTheDocument();
  });

  it("still offers round mode when editing the round clock itself", () => {
    setupMocks();
    renderForm({
      hasRoundTimer: true,
      mode: { mode: "edit", item: { ...existing, mode: "ROUND" } },
    });

    expect(
      screen.getByRole("option", { name: /round clock/i }),
    ).not.toBeDisabled();
  });

  it("prefills an existing timer and saves the player-visibility change", async () => {
    const { updateTimer } = setupMocks();
    renderForm({ mode: { mode: "edit", item: existing } });
    const user = userEvent.setup();

    expect(screen.getByLabelText("Label")).toHaveValue("Ritual");
    expect(screen.getByLabelText("Duration")).toHaveValue("1:30");

    await user.click(screen.getByLabelText("Show to players"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(updateTimer).toHaveBeenCalledWith({
        input: { id: "timer-1", visibleToPlayers: false },
      }),
    );
  });

  // Only what this form changed travels: a whole-snapshot save overwrote a
  // change another Storyteller made meanwhile with the value this form opened on.
  it("sends only the fields it changed", async () => {
    const { updateTimer } = setupMocks();
    renderForm({ mode: { mode: "edit", item: existing } });
    const user = userEvent.setup();

    await user.clear(screen.getByLabelText("Label"));
    await user.type(screen.getByLabelText("Label"), "Rite");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(updateTimer).toHaveBeenCalledWith({
        input: { id: "timer-1", label: "Rite" },
      }),
    );
  });
});

describe("TimerFormWindow — advance the turn at zero", () => {
  // Offered only in ROUND mode, because it is the only mode with a turn to
  // advance. The server refuses it elsewhere rather than storing a setting
  // that quietly does nothing, and the form matches.
  it("is not offered on a countdown", () => {
    setupMocks();
    renderForm();

    expect(
      screen.queryByLabelText("Advance the turn at zero"),
    ).not.toBeInTheDocument();
  });

  it("appears once the timer is retargeted to a round clock", async () => {
    setupMocks();
    renderForm();
    const user = userEvent.setup();

    await user.selectOptions(screen.getByLabelText("Type"), "ROUND");

    expect(
      screen.getByLabelText("Advance the turn at zero"),
    ).toBeInTheDocument();
    // Off by default: an auto-advancing clock is a strong opinion about how a
    // table plays.
    expect(screen.getByLabelText("Advance the turn at zero")).not.toBeChecked();
  });

  it("sends the setting on a round clock", async () => {
    const { createTimer } = setupMocks();
    renderForm();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Label"), "Shot clock");
    await user.selectOptions(screen.getByLabelText("Type"), "ROUND");
    await user.clear(screen.getByLabelText("Duration"));
    await user.type(screen.getByLabelText("Duration"), "30");
    await user.click(screen.getByLabelText("Advance the turn at zero"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(createTimer).toHaveBeenCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({
            mode: "ROUND",
            autoAdvanceTurn: true,
          }),
        }),
      ),
    );
  });

  // Ticking it and then retargeting away sends false rather than a value the
  // server would reject — the checkbox is gone by then, but its last state
  // would otherwise still be in the form data.
  it("sends false when the mode moves away from ROUND", async () => {
    const { createTimer } = setupMocks();
    renderForm();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Label"), "Shot clock");
    await user.selectOptions(screen.getByLabelText("Type"), "ROUND");
    await user.click(screen.getByLabelText("Advance the turn at zero"));
    await user.selectOptions(screen.getByLabelText("Type"), "STOPWATCH");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(createTimer).toHaveBeenCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({
            mode: "STOPWATCH",
            autoAdvanceTurn: false,
          }),
        }),
      ),
    );
  });
});

describe("TimerFormWindow unsaved changes", () => {
  it("reports unsaved work once something is typed, so Escape/X can ask first", async () => {
    setupMocks();
    const user = userEvent.setup();
    const { chromeApi } = renderForm();

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.type(screen.getByLabelText("Label"), "Ritual");

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });
});
