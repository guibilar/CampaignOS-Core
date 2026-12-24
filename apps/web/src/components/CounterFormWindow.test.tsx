import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { CounterFormWindow } from "./CounterFormWindow";
import type { CounterRow } from "./CounterFormWindow";
import { CreateCounterDocument, UpdateCounterDocument } from "../gql/graphql";
import { WindowChromeContext } from "../lib/WindowChromeContext";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

const createCounter = vi.fn();
const updateCounter = vi.fn();
const onSaved = vi.fn();
const onClose = vi.fn();

function setupMocks() {
  const idle = { fetching: false, error: undefined, stale: false };
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateCounterDocument) {
      return [idle, createCounter];
    }
    if (document === UpdateCounterDocument) {
      return [idle, updateCounter];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);
}

const existingCounter: CounterRow = {
  id: "counter-1",
  name: "Doom of Harrow",
  description: "When it fills, the gate opens.",
  stepCount: 4,
  filled: 2,
  steps: [
    { index: 1, description: null },
    { index: 2, description: "Strange dreams begin" },
    { index: 3, description: null },
    { index: 4, description: "Harrow falls" },
  ],
};

function renderCreate() {
  return render(
    <CounterFormWindow
      campaignId="camp-1"
      mode={{ mode: "create" }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
}

function renderEdit() {
  return render(
    <CounterFormWindow
      campaignId="camp-1"
      mode={{ mode: "edit", item: existingCounter }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  setupMocks();
  createCounter.mockResolvedValue({ data: { createCounter: { id: "new" } } });
  updateCounter.mockResolvedValue({
    data: { updateCounter: { id: "counter-1" } },
  });
});

describe("CounterFormWindow create", () => {
  it("defaults to six steps and offers one consequence field each", () => {
    renderCreate();

    expect(screen.getByLabelText("Steps")).toHaveValue(6);
    expect(
      screen.getAllByPlaceholderText("What happens at this step?"),
    ).toHaveLength(6);
  });

  it("grows and shrinks the consequence fields with the step count", async () => {
    renderCreate();

    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "8");

    expect(
      screen.getAllByPlaceholderText("What happens at this step?"),
    ).toHaveLength(8);

    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "3");

    expect(
      screen.getAllByPlaceholderText("What happens at this step?"),
    ).toHaveLength(3);
  });

  it("holds the step list steady while the field is mid-edit, then re-syncs on blur", async () => {
    renderCreate();

    await userEvent.clear(screen.getByLabelText("Steps"));

    // An empty field is an in-progress entry, not a request for zero steps.
    expect(screen.getByLabelText("Steps")).toHaveValue(null);
    expect(
      screen.getAllByPlaceholderText("What happens at this step?"),
    ).toHaveLength(6);

    await userEvent.tab();

    expect(screen.getByLabelText("Steps")).toHaveValue(6);
  });

  it("clamps an over-large entry to the maximum", async () => {
    renderCreate();

    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "99");

    expect(
      screen.getAllByPlaceholderText("What happens at this step?"),
    ).toHaveLength(24);
  });

  it("sends only the steps that actually carry a consequence", async () => {
    renderCreate();

    await userEvent.type(screen.getByLabelText("Name"), "Doom of Harrow");
    await userEvent.type(screen.getByLabelText("2"), "Strange dreams begin");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(createCounter).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        name: "Doom of Harrow",
        description: null,
        stepCount: 6,
        steps: [{ index: 2, description: "Strange dreams begin" }],
        visibleToPlayers: false,
      },
    });
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("does not submit without a name", async () => {
    renderCreate();

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(createCounter).not.toHaveBeenCalled();
  });
});

describe("CounterFormWindow edit", () => {
  it("prefills the counter and its per-step consequences", () => {
    renderEdit();

    expect(screen.getByLabelText("Name")).toHaveValue("Doom of Harrow");
    expect(screen.getByLabelText("Steps")).toHaveValue(4);
    expect(screen.getByLabelText("2")).toHaveValue("Strange dreams begin");
    expect(screen.getByLabelText("4")).toHaveValue("Harrow falls");
    expect(screen.getByLabelText("1")).toHaveValue("");
  });

  it("sends a cleared consequence as an explicit null, and nothing else", async () => {
    renderEdit();

    await userEvent.clear(screen.getByLabelText("2"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    // Only the step this user touched, and no stepCount: the snapshot's count
    // and the other steps' text would overwrite a concurrent edit.
    expect(updateCounter).toHaveBeenCalledWith({
      input: {
        id: "counter-1",
        steps: [{ index: 2, description: null }],
      },
    });
  });

  it("sends only the step indexes whose text changed", async () => {
    renderEdit();

    await userEvent.type(screen.getByLabelText("3"), "The stars align");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCounter).toHaveBeenCalledWith({
      input: {
        id: "counter-1",
        steps: [{ index: 3, description: "The stars align" }],
      },
    });
  });

  it("sends stepCount only when this user resized, without the untouched steps", async () => {
    renderEdit();

    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "6");
    await userEvent.type(screen.getByLabelText("6"), "The gate opens");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCounter).toHaveBeenCalledWith({
      input: {
        id: "counter-1",
        stepCount: 6,
        steps: [{ index: 6, description: "The gate opens" }],
      },
    });
  });

  it("sends a shrink as stepCount alone", async () => {
    renderEdit();

    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "3");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCounter).toHaveBeenCalledWith({
      input: { id: "counter-1", stepCount: 3 },
    });
  });

  it("sends nothing step-related when a resize is undone before saving", async () => {
    renderEdit();

    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "2");
    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "4");
    await userEvent.type(screen.getByLabelText("Name"), "!");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCounter).toHaveBeenCalledWith({
      input: { id: "counter-1", name: "Doom of Harrow!" },
    });
  });

  // Sending the whole snapshot re-hid a clock another Storyteller revealed
  // while this form was open, and reverted their description.
  it("sends only the fields this user changed", async () => {
    renderEdit();

    await userEvent.type(screen.getByLabelText("Name"), "!");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCounter).toHaveBeenCalledWith({
      input: { id: "counter-1", name: "Doom of Harrow!" },
    });
  });

  it("keeps a shrunk-away consequence if the step count is nudged back up", async () => {
    renderEdit();

    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "2");
    expect(screen.queryByLabelText("4")).not.toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText("Steps"));
    await userEvent.type(screen.getByLabelText("Steps"), "4");

    expect(screen.getByLabelText("4")).toHaveValue("Harrow falls");
  });

  it("closes without saving on cancel", async () => {
    renderEdit();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(updateCounter).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});

describe("CounterFormWindow reveal", () => {
  // Unticked for a new counter, matching the server's default: a clock is
  // prep until it is deliberately shown, and a box that starts ticked is how
  // one gets revealed by accident.
  it("starts unrevealed on a new counter", () => {
    renderCreate();

    expect(
      screen.getByRole("checkbox", { name: /Show this clock to the table/ }),
    ).not.toBeChecked();
  });

  it("sends the reveal when it is ticked", async () => {
    renderCreate();

    await userEvent.type(screen.getByLabelText("Name"), "Doom of Harrow");
    await userEvent.click(
      screen.getByRole("checkbox", { name: /Show this clock to the table/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(createCounter).toHaveBeenCalledWith({
      input: expect.objectContaining({ visibleToPlayers: true }),
    });
  });

  // The caveat lives inside the checkbox's own label, so it cannot drift away
  // from the control it qualifies — revealing a clock is not publishing it.
  it("spells out that the consequences stay Storyteller-only", () => {
    renderCreate();

    expect(
      screen.getByText(/every step.s consequence stay Storyteller-only/i),
    ).toBeInTheDocument();
  });
});

describe("CounterFormWindow unsaved changes", () => {
  it("reports unsaved work once something is typed, so Escape/X can ask first", async () => {
    const user = userEvent.setup();
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <CounterFormWindow
          campaignId="camp-1"
          mode={{ mode: "create" }}
          onSaved={onSaved}
          onClose={onClose}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.type(screen.getByLabelText("Name"), "Doom");

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });
});
