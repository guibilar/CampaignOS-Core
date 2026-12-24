import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { CharacterSheetSection } from "./CharacterSheetSection";
import {
  MySheetChangeRequestByIdDocument,
  MySheetChangeRequestDocument,
  SheetChangeRequestsDocument,
  SubmitSheetChangeRequestDocument,
  UpdateEntityDocument,
} from "../../gql/graphql";
import { CHARACTER_SHEET_COMPONENTS } from "../../lib/pluginUI";
import type { EntityDetails } from "./useEntityDetails";
import type { EntitySummary } from "./types";
import { LiveUpdatesContext } from "../../lib/LiveUpdatesContext";
import type { LiveUpdatesValue } from "../../lib/LiveUpdatesContext";

// The sheet-approval branch: a player who owns their character, in a campaign
// that requires approval, must not be able to write their own stats. Their
// save becomes a proposal instead. EntityWindow's own suite mocks the
// documents for this path but never exercises it (its setup says so), and it
// is the guard that makes requireSheetApproval mean anything.

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
});

const rollMock = vi.hoisted(() => vi.fn());
const rollerState = vi.hoisted(() => ({
  needsSessionChoice: false,
  // Several live sessions with one already chosen: no choice is *needed*.
  severalLive: false,
}));
vi.mock("../../hooks/useDiceRoller", () => ({
  useDiceRoller: () => ({
    roll: rollMock,
    error: null,
    isRolling: false,
    activeSession: null,
    needsSessionChoice: rollerState.needsSessionChoice,
    liveSessions:
      rollerState.needsSessionChoice || rollerState.severalLive
        ? [
            { id: "s1", sessionNumber: 1, status: "IN_PROGRESS" },
            { id: "s2", sessionNumber: 2, status: "IN_PROGRESS" },
          ]
        : [],
    chosenSessionId: null,
    chooseSession: vi.fn(),
  }),
}));

vi.mock("../../lib/CampaignContext", () => ({
  useCampaignContext: () => ({
    campaignId: "camp-1",
    role: "PLAYER",
    isWriter: false,
    isScenario: false,
    disabledWindows: [],
    systemId: "some-system",
  }),
}));

// A stand-in for whatever a plugin registers, so this test never names a
// concrete one. It renders a Save that hands back edited values, which is
// the only part of the contract this file cares about.
vi.mock("../../lib/pluginUI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/pluginUI")>();
  return {
    ...actual,
    findEntityExtension: vi.fn(() => ({ entityType: "Sheeted" })),
    qualifyRollKind: vi.fn(() => "some-system:skillCheck"),
    CHARACTER_SHEET_COMPONENTS: {} as Record<string, unknown>,
  };
});

const ENTITY: EntitySummary = {
  id: "e1",
  name: "Jonah Ashcroft",
  type: "Sheeted",
  category: "CHARACTER",
  visibility: "PUBLIC",
} as EntitySummary;

const DETAILS = {
  extensionValues: { strength: 65 },
} as unknown as EntityDetails;

let updateEntity: ReturnType<typeof vi.fn>;
let submitRequest: ReturnType<typeof vi.fn>;
let refetchMyRequest: ReturnType<typeof vi.fn>;

function setupMocks({
  pending = false,
  submitFails = false,
  pendingForWriter = false,
  proposed,
  outcome = null,
}: {
  // What the watched request became once it stopped being pending.
  outcome?: { status: string; reviewerUserId: string | null } | null;
  pending?: boolean;
  proposed?: Record<string, number>;
  submitFails?: boolean;
  // A request from this entity's player sitting in the writer's queue.
  pendingForWriter?: boolean;
} = {}) {
  updateEntity = vi.fn().mockResolvedValue({ data: { updateEntity: {} } });
  refetchMyRequest = vi.fn();
  submitRequest = vi.fn().mockResolvedValue(
    submitFails
      ? {
          data: null,
          // The shape urql actually hands back: the readable message lives in
          // graphQLErrors, and `message` is the "[GraphQL] …" wrapper that
          // formatGraphQLError exists to keep away from players.
          error: {
            message: "[GraphQL] A pending request already exists.",
            graphQLErrors: [{ message: "A pending request already exists." }],
          },
        }
      : { data: { submitSheetChangeRequest: { id: "req-1" } } },
  );

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MySheetChangeRequestDocument) {
      return [
        {
          data: {
            mySheetChangeRequest: pending
              ? {
                  id: "req-1",
                  status: "PENDING",
                  proposedExtensionValues: proposed ?? null,
                }
              : null,
          },
          fetching: false,
          stale: false,
        },
        refetchMyRequest,
      ];
    }
    if (args.query === MySheetChangeRequestByIdDocument) {
      return [
        {
          data: {
            mySheetChangeRequestById: outcome
              ? { id: "req-1", reviewedAt: null, ...outcome }
              : null,
          },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === SheetChangeRequestsDocument) {
      return [
        {
          data: {
            sheetChangeRequests: pendingForWriter
              ? [{ id: "req-1", entityId: "e1" }]
              : [],
          },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === UpdateEntityDocument) {
      return [{ fetching: false, stale: false }, updateEntity];
    }
    if (document === SubmitSheetChangeRequestDocument) {
      return [{ fetching: false, stale: false }, submitRequest];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);
}

// Registered against the entity type, the way pluginUI's real table is.
// It catches, because a real plugin sheet does — handleSave's contract is
// that it REJECTS on failure rather than resolving quietly, and the sheet is
// what turns that into something the player can read.
function registerSheet() {
  (CHARACTER_SHEET_COMPONENTS as Record<string, unknown>)["Sheeted"] =
    function StubSheet({
      onSave,
      onSavePatch,
      isWriter,
      extensionValues,
    }: {
      onSave: (values: Record<string, number>) => Promise<void>;
      onSavePatch?: (patch: Record<string, number>) => Promise<void>;
      isWriter: boolean;
      extensionValues: Record<string, unknown>;
    }) {
      const [error, setError] = useState<string | null>(null);
      return (
        <>
          <p>Strength {String(extensionValues.strength)}</p>
          {isWriter ? null : <p>Read-only sheet</p>}
          <p>{onSavePatch ? "Patch saves offered" : "No patch saves"}</p>
          <button
            type="button"
            onClick={async () => {
              setError(null);
              try {
                await onSave({ strength: 70 });
              } catch (caught) {
                setError((caught as Error).message);
              }
            }}
          >
            Save sheet
          </button>
          {error ? <p>{error}</p> : null}
        </>
      );
    };
}

function renderSection(
  overrides: Partial<Parameters<typeof CharacterSheetSection>[0]> = {},
) {
  const props = {
    entity: ENTITY,
    campaignId: "camp-1",
    isWriter: false,
    isPcOwner: true,
    requireSheetApproval: true,
    details: DETAILS,
    detailsFetching: false,
    detailsError: undefined,
    onRefreshDetails: vi.fn(),
    onDirtyChange: vi.fn(),
    onRegisterSave: vi.fn(),
    ...overrides,
  };
  render(<CharacterSheetSection {...props} />);
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(CHARACTER_SHEET_COMPONENTS)) {
    delete (CHARACTER_SHEET_COMPONENTS as Record<string, unknown>)[key];
  }
  registerSheet();
});

describe("CharacterSheetSection sheet approval", () => {
  it("turns a player-owner's save into a proposal, leaving the entity alone", async () => {
    const user = userEvent.setup();
    setupMocks();
    const { onRefreshDetails } = renderSection();

    await user.click(await screen.findByRole("button", { name: "Save sheet" }));

    expect(submitRequest).toHaveBeenCalledWith({
      input: { entityId: "e1", extensionValues: { strength: 70 } },
    });
    expect(updateEntity).not.toHaveBeenCalled();
    // Nothing about the entity changed, so there is nothing to refetch.
    expect(onRefreshDetails).not.toHaveBeenCalled();
  });

  it("writes directly for a campaign writer, approval setting or not", async () => {
    const user = userEvent.setup();
    setupMocks();
    const { onRefreshDetails } = renderSection({ isWriter: true });

    await user.click(await screen.findByRole("button", { name: "Save sheet" }));

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e1", extensionValues: { strength: 70 } },
    });
    expect(submitRequest).not.toHaveBeenCalled();
    expect(onRefreshDetails).toHaveBeenCalled();
  });

  // The API refuses a writer's sheet save while the player's proposal is
  // pending (approval applies it wholesale), so the sheet says so up front
  // instead of failing on save.
  it("locks the sheet for a writer while the player's request is pending", async () => {
    setupMocks({ pendingForWriter: true });
    renderSection({ isWriter: true });

    expect(
      await screen.findByText(/locked while its player's change request/),
    ).toBeInTheDocument();
    expect(screen.getByText("Read-only sheet")).toBeInTheDocument();
  });

  it("leaves a writer's sheet editable when nothing is pending", async () => {
    setupMocks();
    renderSection({ isWriter: true });

    await screen.findByRole("button", { name: "Save sheet" });
    expect(screen.queryByText("Read-only sheet")).not.toBeInTheDocument();
    expect(screen.queryByText(/locked/)).not.toBeInTheDocument();
  });

  it("writes directly when the campaign doesn't require approval", async () => {
    const user = userEvent.setup();
    setupMocks();
    renderSection({ requireSheetApproval: false });

    await user.click(await screen.findByRole("button", { name: "Save sheet" }));

    expect(updateEntity).toHaveBeenCalled();
    expect(submitRequest).not.toHaveBeenCalled();
  });

  it("writes directly for someone who doesn't own the character", async () => {
    const user = userEvent.setup();
    setupMocks();
    renderSection({ isPcOwner: false, isWriter: true });

    await user.click(await screen.findByRole("button", { name: "Save sheet" }));

    expect(updateEntity).toHaveBeenCalled();
  });

  // The sheet stays editable while a proposal waits — a resubmission
  // replaces the pending one server-side.
  it("says a proposal is awaiting review, without locking the sheet", async () => {
    setupMocks({ pending: true });
    renderSection();

    expect(
      await screen.findByText(/submitted for approval/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save sheet" }),
    ).toBeInTheDocument();
  });

  // A resubmission replaces the pending proposal wholesale, so editing from
  // the entity's un-approved values dropped what the first submission carried.
  it("shows the pending proposal, not the entity's un-approved values", async () => {
    setupMocks({ pending: true, proposed: { strength: 80 } });
    renderSection();

    expect(await screen.findByText("Strength 80")).toBeInTheDocument();
  });

  it("shows the entity's values when no proposal is pending", async () => {
    setupMocks();
    renderSection();

    expect(await screen.findByText("Strength 65")).toBeInTheDocument();
  });

  // A sheet that persists results as they happen would
  // otherwise submit one single-field proposal per step, each replacing the
  // last and built on values without the step before.
  it("offers no patch path while a player's saves go through approval", () => {
    setupMocks();
    renderSection();
    expect(screen.getByText("No patch saves")).toBeInTheDocument();
  });

  it("offers the patch path to a player saving directly", () => {
    setupMocks();
    renderSection({ requireSheetApproval: false });
    expect(screen.getByText("Patch saves offered")).toBeInTheDocument();
  });

  it("offers the roll-session choice on the sheet while one is needed", () => {
    setupMocks();
    rollerState.needsSessionChoice = true;
    try {
      renderSection({ isWriter: true, isPcOwner: false });
      expect(screen.getByTestId("roll-session-picker")).toBeInTheDocument();
    } finally {
      rollerState.needsSessionChoice = false;
    }
  });

  // The choice is also how a Storyteller moves the sheet's rolls to the other
  // scene, so it stays once made rather than vanishing.
  it("keeps the roll-session choice on a writer's sheet after one is chosen", () => {
    setupMocks();
    rollerState.severalLive = true;
    try {
      renderSection({ isWriter: true, isPcOwner: false });
      expect(screen.getByTestId("roll-session-picker")).toBeInTheDocument();
    } finally {
      rollerState.severalLive = false;
    }
  });

  it("offers no roll-session choice to a player", () => {
    setupMocks();
    rollerState.severalLive = true;
    try {
      renderSection({ isWriter: false, isPcOwner: true });
      expect(
        screen.queryByTestId("roll-session-picker"),
      ).not.toBeInTheDocument();
    } finally {
      rollerState.severalLive = false;
    }
  });

  it("tells the player their proposal was rejected, until dismissed", async () => {
    const user = userEvent.setup();
    setupMocks({ pending: true });
    const props = {
      entity: ENTITY,
      campaignId: "camp-1",
      isWriter: false,
      isPcOwner: true,
      requireSheetApproval: true,
      details: DETAILS,
      detailsFetching: false,
      detailsError: undefined,
      onRefreshDetails: vi.fn(),
      onDirtyChange: vi.fn(),
      onRegisterSave: vi.fn(),
    };
    const view = render(<CharacterSheetSection {...props} />);
    expect(screen.getByText(/submitted for approval/i)).toBeInTheDocument();

    // A Storyteller turned it down: the request is no longer pending, and
    // the banner used to just vanish with the sheet quietly reverting.
    setupMocks({
      pending: false,
      outcome: { status: "REJECTED", reviewerUserId: "storyteller" },
    });
    view.rerender(<CharacterSheetSection {...props} />);

    expect(
      screen.getByText(/a storyteller rejected your sheet change/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/rejected your sheet change/i)).toBeNull();
  });

  it("explains a request left pending after approval was turned off, and keeps the sheet read-only", async () => {
    setupMocks({ pending: true, proposed: { strength: 80 } });
    renderSection({ requireSheetApproval: false });

    expect(
      await screen.findByText(/sheet approval was turned off/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Read-only sheet")).toBeInTheDocument();
    // Approval is off, so the sheet isn't standing in for the proposal.
    expect(screen.getByText("Strength 65")).toBeInTheDocument();
  });

  it("re-reads the player's own request when a decision on it arrives", () => {
    setupMocks({ pending: true });
    const props = {
      entity: ENTITY,
      campaignId: "camp-1",
      isWriter: false,
      isPcOwner: true,
      requireSheetApproval: true,
      details: DETAILS,
      detailsFetching: false,
      detailsError: undefined,
      onRefreshDetails: vi.fn(),
      onDirtyChange: vi.fn(),
      onRegisterSave: vi.fn(),
    };
    const tree = (live: LiveUpdatesValue) => (
      <LiveUpdatesContext.Provider value={live}>
        <CharacterSheetSection {...props} />
      </LiveUpdatesContext.Provider>
    );
    const view = render(tree({ seq: 0, changes: [] }));

    // A Storyteller approved (or rejected) it.
    view.rerender(
      tree({
        seq: 1,
        changes: [
          {
            seq: 1,
            resource: "SHEET_CHANGE_REQUEST",
            action: "UPDATED",
            id: "req-1",
            actorUserId: "storyteller",
          },
        ],
      }),
    );

    expect(refetchMyRequest).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("rejects a failed proposal rather than looking saved", async () => {
    const user = userEvent.setup();
    setupMocks({ submitFails: true });
    renderSection();

    await user.click(await screen.findByRole("button", { name: "Save sheet" }));

    expect(submitRequest).toHaveBeenCalled();
    // Reaches the sheet as a real rejection, formatted — not the raw
    // "[GraphQL] …" string the server sent.
    expect(
      await screen.findByText("A pending request already exists."),
    ).toBeInTheDocument();
  });
});

describe("CharacterSheetSection direct save failures", () => {
  it("rejects a refused direct save instead of looking saved", async () => {
    const user = userEvent.setup();
    setupMocks();
    updateEntity.mockResolvedValue({
      data: null,
      error: {
        message: "[GraphQL] The sheet is locked by a pending request.",
        graphQLErrors: [
          { message: "The sheet is locked by a pending request." },
        ],
      },
    });
    const { onRefreshDetails } = renderSection({ isWriter: true });

    await user.click(await screen.findByRole("button", { name: "Save sheet" }));

    expect(
      await screen.findByText("The sheet is locked by a pending request."),
    ).toBeInTheDocument();
    expect(onRefreshDetails).not.toHaveBeenCalled();
  });
});

describe("CharacterSheetSection load states", () => {
  it("announces the first load, and only the first", () => {
    setupMocks();
    const { rerender } = render(
      <CharacterSheetSection
        entity={ENTITY}
        campaignId="camp-1"
        isWriter={false}
        isPcOwner
        requireSheetApproval
        details={null}
        detailsFetching
        detailsError={undefined}
        onRefreshDetails={vi.fn()}
        onDirtyChange={vi.fn()}
        onRegisterSave={vi.fn()}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading sheet…");

    // A background refetch must not unmount a rendered sheet: doing so blows
    // away every bit of the plugin tree's local state for a fetch the user
    // never asked for.
    rerender(
      <CharacterSheetSection
        entity={ENTITY}
        campaignId="camp-1"
        isWriter={false}
        isPcOwner
        requireSheetApproval
        details={DETAILS}
        detailsFetching
        detailsError={undefined}
        onRefreshDetails={vi.fn()}
        onDirtyChange={vi.fn()}
        onRegisterSave={vi.fn()}
      />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  // Neither loading nor an error: the query answered, with nothing.
  it("explains an entity that came back without a sheet", () => {
    setupMocks();
    renderSection({ details: null });

    expect(screen.getByText("Unable to load sheet.")).toBeInTheDocument();
  });
});

describe("CharacterSheetSection rolls", () => {
  function registerRoller() {
    (CHARACTER_SHEET_COMPONENTS as Record<string, unknown>)["Sheeted"] =
      function StubRoller({
        onRollDice,
      }: {
        onRollDice: (input: Record<string, unknown>) => unknown;
      }) {
        return (
          <button
            type="button"
            onClick={() =>
              onRollDice({ groups: [{ count: 1, sides: 6 }], modifier: 0 })
            }
          >
            Roll
          </button>
        );
      };
  }

  it("links a CHARACTER sheet's roll to the entity", async () => {
    const user = userEvent.setup();
    setupMocks();
    registerRoller();
    renderSection({ isWriter: true, isPcOwner: false });
    await user.click(await screen.findByRole("button", { name: "Roll" }));
    expect(rollMock).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: "e1" }),
    );
  });

  // An item sheet rolls on behalf of its reader. The API
  // refuses a roll linked to a non-CHARACTER entity, so linking it made every
  // such roll fail.
  it("does not link an ITEM sheet's roll to the item", async () => {
    const user = userEvent.setup();
    setupMocks();
    registerRoller();
    renderSection({
      isWriter: true,
      isPcOwner: false,
      entity: { ...ENTITY, category: "ITEM" } as EntitySummary,
    });
    await user.click(await screen.findByRole("button", { name: "Roll" }));
    expect(rollMock).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: null }),
    );
  });
});
