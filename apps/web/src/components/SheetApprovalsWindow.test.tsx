import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { SheetApprovalsWindow } from "./SheetApprovalsWindow";
import {
  ApproveSheetChangeRequestDocument,
  CampaignDocument,
  MeDocument,
  RejectSheetChangeRequestDocument,
  SheetChangeRequestsDocument,
} from "../gql/graphql";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import type { WindowChromeApi } from "../lib/WindowChromeContext";
import { failRefresh } from "../lib/failQueryStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

// Wayfarer is a real registered extension (KNOWN_PLUGINS), so the diff
// labels below resolve through the actual plugin schema — "might" renders
// under its sheet label, an unknown key falls back to the raw key.
function makeRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: "req-1",
    entityId: "e-1",
    entity: {
      id: "e-1",
      name: "Ines Calloway",
      type: "Lantern Wayfarer",
      extensionValues: { might: 2, calling: "Mender" },
      updatedAt: "2026-08-01T10:00:00.000Z",
    },
    requesterUserId: "user-2",
    requesterMember: {
      userId: "user-2",
      user: { id: "user-2", displayName: "Alice" },
    },
    proposedExtensionValues: { might: 4, calling: "Mender" },
    status: "PENDING",
    createdAt: "2026-08-02T10:00:00.000Z",
    updatedAt: "2026-08-02T10:00:00.000Z",
    ...overrides,
  };
}

const mutations = {
  approve: vi.fn(),
  reject: vi.fn(),
};

function setupMocks({
  requests = [makeRequest()] as ReturnType<typeof makeRequest>[],
  fetching = false,
} = {}) {
  const reexecute = vi.fn();
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === SheetChangeRequestsDocument) {
      return [
        { data: { sheetChangeRequests: requests }, fetching, stale: false },
        reexecute,
      ];
    }
    if (args.query === MeDocument || args.query === CampaignDocument) {
      // useCampaignContext's provider-less fallback (useCampaignRole + the
      // campaign lookup) — this window only reads campaignId from it, so
      // empty results are fine.
      return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  mutations.approve.mockResolvedValue({
    data: { approveSheetChangeRequest: { id: "req-1", status: "APPROVED" } },
  });
  mutations.reject.mockResolvedValue({
    data: { rejectSheetChangeRequest: { id: "req-1", status: "REJECTED" } },
  });

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === ApproveSheetChangeRequestDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        mutations.approve,
      ];
    }
    if (document === RejectSheetChangeRequestDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        mutations.reject,
      ];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { reexecute };
}

const chromeApi: WindowChromeApi = {
  setLoading: vi.fn(),
  setOnRefresh: vi.fn(),
  setTitleBarAction: vi.fn(),
  setHasUnsavedChanges: vi.fn(),
};

function renderWindow() {
  return render(
    <WindowChromeContext.Provider value={chromeApi}>
      <SheetApprovalsWindow />
    </WindowChromeContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("SheetApprovalsWindow", () => {
  it("shows an empty state when nothing is pending", () => {
    setupMocks({ requests: [] });
    renderWindow();

    expect(
      screen.getByText(/no sheet changes waiting for approval/i),
    ).toBeInTheDocument();
  });

  it("lists a pending request with requester and a labeled changed-keys diff", () => {
    setupMocks();
    renderWindow();

    expect(screen.getByText("Ines Calloway")).toBeInTheDocument();
    expect(screen.getByText(/Alice/)).toBeInTheDocument();
    // Only `might` differs — its schema label appears, the unchanged
    // calling row does not.
    expect(screen.getByText("Might")).toBeInTheDocument();
    expect(screen.queryByText(/calling/i)).toBeNull();
    expect(screen.getByText("4")).toBeInTheDocument();
  });

  it("warns when the character was edited after the latest submission", () => {
    setupMocks({
      requests: [
        makeRequest({
          createdAt: "2026-07-30T10:00:00.000Z",
          updatedAt: "2026-07-30T10:00:00.000Z",
          entity: {
            ...makeRequest().entity,
            updatedAt: "2026-08-01T10:00:00.000Z",
          },
        }),
      ],
    });
    renderWindow();

    expect(
      screen.getByText(/edited after the proposal was submitted/i),
    ).toBeInTheDocument();
  });

  it("measures staleness from a resubmission, not the first submission", () => {
    // Resubmitted after the entity's last edit: nothing stale to flag, and
    // the card shows when the proposal was last updated.
    setupMocks({
      requests: [
        makeRequest({
          createdAt: "2026-07-30T10:00:00.000Z",
          updatedAt: "2026-08-03T10:00:00.000Z",
        }),
      ],
    });
    renderWindow();

    expect(screen.queryByText(/edited after the proposal/i)).toBeNull();
    expect(screen.getByText(/updated/)).toBeInTheDocument();
  });

  it("doesn't list a field that is missing on one side and empty on the other", () => {
    setupMocks({
      requests: [
        makeRequest({
          entity: {
            ...makeRequest().entity,
            extensionValues: { might: 2, calling: "Mender" },
          },
          proposedExtensionValues: {
            might: 2,
            calling: "Mender",
            backstory: null,
          },
        }),
      ],
    });
    renderWindow();

    expect(
      screen.getByText(/no differences from the current sheet/i),
    ).toBeInTheDocument();
  });

  it("summarizes a JSON list field by entry instead of printing raw JSON", () => {
    setupMocks({
      requests: [
        makeRequest({
          entity: {
            ...makeRequest().entity,
            extensionValues: {
              skills: JSON.stringify([
                { key: "climb", name: "Climb", value: 40 },
                { key: "dodge", name: "Dodge", value: 30 },
              ]),
            },
          },
          proposedExtensionValues: {
            skills: JSON.stringify([
              { key: "climb", name: "Climb", value: 50 },
              { key: "spot", name: "Keen Eyes", value: 45 },
            ]),
          },
        }),
      ],
    });
    renderWindow();

    expect(
      screen.getByText("added Keen Eyes; removed Dodge; changed Climb"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\[\{/)).toBeNull();
  });

  it("approves a request and refreshes the queue", async () => {
    const user = userEvent.setup();
    const { reexecute } = setupMocks();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() =>
      expect(mutations.approve).toHaveBeenCalledWith({
        id: "req-1",
        expectedUpdatedAt: "2026-08-02T10:00:00.000Z",
      }),
    );
    await waitFor(() => expect(reexecute).toHaveBeenCalled());
  });

  it("rejects a request without touching the entity", async () => {
    const user = userEvent.setup();
    setupMocks();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Reject" }));

    await waitFor(() =>
      expect(mutations.reject).toHaveBeenCalledWith({
        id: "req-1",
        expectedUpdatedAt: "2026-08-02T10:00:00.000Z",
      }),
    );
    expect(mutations.approve).not.toHaveBeenCalled();
  });

  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    const reexecute = failRefresh(SheetChangeRequestsDocument);
    renderWindow();

    expect(screen.getByText("Ines Calloway")).toBeInTheDocument();
    expect(
      screen.getByText(/couldn't refresh the sheet approvals/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });
});
