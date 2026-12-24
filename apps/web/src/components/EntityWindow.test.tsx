import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { EntityWindow } from "./EntityWindow";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { MapFocusContext } from "../lib/MapFocusContext";
import type { MapFocusApi } from "../lib/MapFocusContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import type { WindowChromeApi } from "../lib/WindowChromeContext";
import {
  AddTagToEntityDocument,
  CampaignDiceRollsDocument,
  CampaignDocument,
  CampaignTagsDocument,
  EntityTypeChangePreviewDocument,
  DeleteEntityDocument,
  DeleteRelationshipDocument,
  EntitiesDocument,
  EntityDocument,
  EntityMapAppearancesDocument,
  EntityNotesDocument,
  EventsDocument,
  MapsDocument,
  ForceOpenEntityWindowDocument,
  MeDocument,
  MySheetChangeRequestByIdDocument,
  MySheetChangeRequestDocument,
  EntityRelationshipsDocument,
  SheetChangeRequestsDocument,
  RemoveTagFromEntityDocument,
  RollDiceDocument,
  SessionsDocument,
  SubmitSheetChangeRequestDocument,
  UpdateEntityDocument,
  UploadEntityImageDocument,
} from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { unlockDiceRollAudio } from "../lib/diceRollSound";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useMutation: vi.fn(),
    useQuery: vi.fn(),
    // RollsTab watches the campaign's live dice stream so a roll made for this
    // entity lands in its own tab without a refresh; see useLatestDiceRoll.
    useSubscription: vi.fn(),
  };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

vi.mock("../lib/diceRollSound", () => ({
  unlockDiceRollAudio: vi.fn(),
}));

const CURRENT_USER_ID = "user-1";

const ownerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "OWNER",
    user: { id: CURRENT_USER_ID, displayName: "owner" },
  },
];

const playerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "PLAYER",
    user: { id: CURRENT_USER_ID, displayName: "player" },
  },
];

// A writer (Storyteller) alongside a PLAYER — what the force-open
// broadcast-target picker's dropdown should offer (KAN-133).
const ownerWithPlayersMembers = [
  ...ownerMembers,
  {
    userId: "user-2",
    role: "PLAYER",
    user: { id: "user-2", displayName: "player-two" },
  },
];

const ENTITY = {
  id: "e-1",
  name: "Carlos Mendoza",
  type: "Character",
  category: "CHARACTER" as const,
  description: "A Glassmaker regent",
  image: null as string | null,
  color: null as string | null,
  visibility: "PUBLIC" as const,
  hiddenFromGraph: false,
};

const LOCATION_ENTITY = {
  id: "e-3",
  name: "The Rack",
  type: "District",
  category: "LOCATION" as const,
  description: null,
  image: null as string | null,
  color: null as string | null,
  visibility: "PUBLIC" as const,
  hiddenFromGraph: true,
};

const ENTITIES = [
  ENTITY,
  {
    id: "e-2",
    name: "Beatriz Moreau",
    type: "Character",
    category: "CHARACTER" as const,
    description: null,
    image: null,
    color: null,
    visibility: "PUBLIC" as const,
    hiddenFromGraph: false,
  },
];

interface RelationshipMock {
  id: string;
  // Null when the API redacts a concealed endpoint (KAN-134) for this viewer.
  sourceEntityId: string | null;
  targetEntityId: string | null;
  // Which end the API redacted, when it redacted one (KAN-134).
  concealedEndpoint?: "SOURCE" | "TARGET" | null;
  type: string;
  description?: string | null;
}

const RELATIONSHIPS: RelationshipMock[] = [
  {
    id: "rel-1",
    sourceEntityId: "e-1",
    targetEntityId: "e-2",
    type: "Mentor",
    description: "Taught her in 1998",
  },
];

interface EventMock {
  id: string;
  title: string;
  description?: string | null;
  occurredAt: string;
  session?: { id: string; sessionNumber: number } | null;
  participants: { id: string; name: string }[];
}

interface RollMock {
  id: string;
  label?: string | null;
  kind?: string | null;
  metadataJson?: string | null;
  groups: { sides: number; count: number; sign: number; results: number[] }[];
  modifier: number;
  total: number;
  createdAt: string;
  roller?: { user: { displayName: string } } | null;
}

interface AppearanceMock {
  id: string;
  mapId: string;
  name: string;
  description?: string | null;
  type?: string;
  lat?: number;
  lng?: number;
  geometry?: string;
  visibility?: string;
}

function setupQueries({
  // Fields of the window's own live read (EntityDocument), which win over
  // the snapshot prop the window was opened with.
  entityDetails = {} as Record<string, unknown>,
  entities = ENTITIES,
  relationships = RELATIONSHIPS,
  members = ownerMembers,
  entitiesFetching = false,
  relationshipsFetching = false,
  notesFetching = false,
  reexecuteEntities = vi.fn(),
  reexecuteRelationships = vi.fn(),
  uploadEntityImage = vi
    .fn()
    .mockResolvedValue({ data: { uploadEntityImage: { id: "e-1" } } }),
  uploadEntityImageFetching = false,
  uploadEntityImageError = undefined as
    { graphQLErrors: unknown[] } | undefined,
  forceOpenEntityWindow = vi
    .fn()
    .mockResolvedValue({ data: { forceOpenEntityWindow: true } }),
  submitSheetChangeRequest = vi.fn().mockResolvedValue({
    data: { submitSheetChangeRequest: { id: "req-1", status: "PENDING" } },
  }),
  forceOpenEntityWindowFetching = false,
  forceOpenEntityWindowError = undefined as
    { graphQLErrors: unknown[] } | undefined,
  updateEntity = vi.fn().mockImplementation(({ input }) =>
    Promise.resolve({
      data: {
        updateEntity: {
          id: input.id,
          name: input.name ?? ENTITY.name,
          type: input.type ?? ENTITY.type,
          category: input.category ?? ENTITY.category,
          visibility: input.visibility ?? ENTITY.visibility,
          description: input.description ?? null,
          color: input.color ?? null,
          hiddenFromGraph: input.hiddenFromGraph ?? false,
          isPlayerCharacter: input.isPlayerCharacter ?? false,
          // Mirrors Entity.changeIsPlayerCharacter server-side: turning PC
          // off always clears the owner, regardless of what else was sent.
          ownerUserId:
            input.isPlayerCharacter === false
              ? null
              : (input.ownerUserId ?? null),
        },
      },
    }),
  ),
  updateEntityFetching = false,
  updateEntityError = undefined as { graphQLErrors: unknown[] } | undefined,
  rollDice = vi.fn().mockResolvedValue({
    data: { rollDice: { groups: [], total: 0 } },
  }),
  // useDiceRoller resolves which session a sheet roll lands in. Empty by
  // default (no session in progress), so most tests assert the session-less
  // case; the live-session test below passes one.
  sessions = [] as { id: string; sessionNumber: number; status: string }[],
  backlinks = [] as {
    id: string;
    title: string;
    content: string;
    visibility?: string;
    updatedAt?: string;
  }[],
  extensionValues = {} as Record<string, string | number | boolean | null>,
  entityTags = [] as { id: string; name: string }[],
  campaignTags = [] as { id: string; name: string }[],
  typeChangePreview = undefined as
    { keptKeys: string[]; droppedKeys: string[] } | undefined,
  // The type the preview answer was for — set to simulate urql still
  // holding the answer for a previously staged type.
  typeChangePreviewForType = undefined as string | undefined,
  addTagToEntity = vi.fn().mockResolvedValue({
    data: { addTagToEntity: { id: "e-1", tags: [] } },
  }),
  removeTagFromEntity = vi.fn().mockResolvedValue({
    data: { removeTagFromEntity: { id: "e-1", tags: [] } },
  }),
  deleteEntity = vi.fn().mockResolvedValue({ data: { deleteEntity: true } }),
  deleteEntityError = undefined as { graphQLErrors: unknown[] } | undefined,
  deleteRelationship = vi
    .fn()
    .mockResolvedValue({ data: { deleteRelationship: true } }),
  events = [] as EventMock[],
  rolls = [] as RollMock[],
  rollsHasMore = false,
  markers = [] as AppearanceMock[],
  territories = [] as AppearanceMock[],
  maps = [{ id: "map-1", name: "Downtown" }],
  disabledWindows = [] as string[],
  relationshipsError = undefined as { graphQLErrors: unknown[] } | undefined,
  notesError = undefined as { graphQLErrors: unknown[] } | undefined,
  entityError = undefined as { graphQLErrors: unknown[] } | undefined,
  entityFetching = false,
  mapAppearancesFetching = false,
  entityMissing = false,
  // What urql core 6 answers a network/5xx failure with: no data at all (the
  // previous answer is replaced, not kept) and the error set.
  entityNetworkError = false,
} = {}) {
  // Idle by default: these tests are about what the tabs render from their
  // queries, not about a roll arriving mid-test.
  vi.mocked(useSubscription).mockReturnValue([
    { data: undefined, fetching: false, stale: false },
    vi.fn(),
  ] as never);

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "member" } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === CampaignDocument) {
      return [
        {
          data: {
            campaign: {
              id: "camp-1",
              name: "Campaign",
              members,
              disabledWindows,
            },
          },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === EntitiesDocument) {
      return [
        { data: { entities }, fetching: entitiesFetching, stale: false },
        reexecuteEntities,
      ];
    }
    if (args.query === EntityRelationshipsDocument) {
      // Mirrors the real sourceEntity/targetEntity resolvers (KAN-223): look
      // the endpoint up by id in the same `entities` roster the test already
      // supplies, null for a concealed (null id) or unresolvable endpoint.
      const entitiesById = new Map(entities.map((row) => [row.id, row]));
      const resolveEndpoint = (id: string | null) =>
        id ? (entitiesById.get(id) ?? null) : null;
      return [
        {
          data: relationshipsError
            ? undefined
            : {
                relationships: relationships.map((relationship) => ({
                  ...relationship,
                  sourceEntity: resolveEndpoint(relationship.sourceEntityId),
                  targetEntity: resolveEndpoint(relationship.targetEntityId),
                })),
              },
          fetching: relationshipsFetching,
          error: relationshipsError,
          stale: false,
        },
        reexecuteRelationships,
      ];
    }
    if (args.query === EntityNotesDocument) {
      return [
        {
          data: notesError
            ? undefined
            : { entity: { id: ENTITY.id, backlinks } },
          fetching: notesFetching,
          error: notesError,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === EntityDocument && entityNetworkError) {
      return [
        {
          data: undefined,
          fetching: false,
          error: {
            message: "[Network] Failed to fetch",
            graphQLErrors: [],
            networkError: new Error("Failed to fetch"),
          },
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === EntityDocument) {
      return [
        {
          data:
            entityMissing || entityError
              ? { entity: null }
              : {
                  entity: {
                    id: ENTITY.id,
                    extensionValues,
                    canViewSheet: true,
                    sheetPublic: false,
                    isPlayerCharacter: false,
                    ownerUserId: null,
                    tags: entityTags,
                    createdAt: "2026-01-02T03:04:05.000Z",
                    updatedAt: "2026-01-03T03:04:05.000Z",
                    ownerMember: null,
                    ...entityDetails,
                  },
                },
          fetching: entityFetching,
          error: entityError,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === EventsDocument) {
      return [{ data: { events }, fetching: false, stale: false }, vi.fn()];
    }
    if (args.query === CampaignDiceRollsDocument) {
      return [
        {
          data: { campaignDiceRolls: { rolls, hasMore: rollsHasMore } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === EntityMapAppearancesDocument) {
      return [
        {
          data: { entity: { id: ENTITY.id, markers, territories } },
          fetching: mapAppearancesFetching,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === MapsDocument) {
      return [{ data: { maps }, fetching: false, stale: false }, vi.fn()];
    }
    if (args.query === CampaignTagsDocument) {
      return [
        { data: { campaignTags }, fetching: false, stale: false },
        vi.fn(),
      ];
    }
    // The sheet's own "awaiting approval" read — paused unless the viewer
    // is a player-owner in an approval-mode campaign, which these tests
    // aren't exercising.
    if (args.query === MySheetChangeRequestDocument) {
      return [
        {
          data: { mySheetChangeRequest: null },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === MySheetChangeRequestByIdDocument) {
      return [
        {
          data: { mySheetChangeRequestById: null },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    // The writer's half of the sheet lock: no request pending here, so the
    // sheet stays editable.
    if (args.query === SheetChangeRequestsDocument) {
      return [
        { data: { sheetChangeRequests: [] }, fetching: false, stale: false },
        vi.fn(),
      ];
    }
    // Read by useDiceRoller, via the character sheet's onRollDice bridge.
    if (args.query === SessionsDocument) {
      return [{ data: { sessions }, fetching: false, stale: false }, vi.fn()];
    }
    // Settings' type row asks the server what a type change would discard.
    // Paused until a change is actually submitted, hence the empty default.
    if (args.query === EntityTypeChangePreviewDocument) {
      const variables = (args as { variables?: { type?: string } }).variables;
      return [
        {
          data: typeChangePreview
            ? { entityTypeChangePreview: typeChangePreview }
            : undefined,
          fetching: false,
          stale: false,
          // What urql reports alongside an answer — the window only trusts
          // a preview whose operation asked about the type now staged.
          operation: {
            variables: typeChangePreviewForType
              ? { ...variables, type: typeChangePreviewForType }
              : variables,
          },
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === UploadEntityImageDocument) {
      return [
        {
          fetching: uploadEntityImageFetching,
          error: uploadEntityImageError,
          stale: false,
        },
        uploadEntityImage,
      ];
    }
    if (document === ForceOpenEntityWindowDocument) {
      return [
        {
          fetching: forceOpenEntityWindowFetching,
          error: forceOpenEntityWindowError,
          stale: false,
        },
        forceOpenEntityWindow,
      ];
    }
    if (document === UpdateEntityDocument) {
      return [
        {
          fetching: updateEntityFetching,
          error: updateEntityError,
          stale: false,
        },
        updateEntity,
      ];
    }
    if (document === RollDiceDocument) {
      return [{ fetching: false, error: undefined, stale: false }, rollDice];
    }
    if (document === AddTagToEntityDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        addTagToEntity,
      ];
    }
    if (document === RemoveTagFromEntityDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        removeTagFromEntity,
      ];
    }
    if (document === DeleteEntityDocument) {
      return [
        { fetching: false, error: deleteEntityError, stale: false },
        deleteEntity,
      ];
    }
    if (document === DeleteRelationshipDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        deleteRelationship,
      ];
    }
    if (document === SubmitSheetChangeRequestDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        submitSheetChangeRequest,
      ];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);

  return {
    reexecuteEntities,
    reexecuteRelationships,
    uploadEntityImage,
    forceOpenEntityWindow,
    submitSheetChangeRequest,
    updateEntity,
    rollDice,
    deleteRelationship,
    addTagToEntity,
    removeTagFromEntity,
    deleteEntity,
  };
}

function setupDesktopWindows() {
  const openWindow = vi.fn();
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ openWindow }),
  );
  return { openWindow };
}

// EntityWindow reports its titlebar action (the force-open trigger) up
// through WindowChromeContext instead of rendering it directly — in the real
// app, WindowChromeHost's <Window> is what actually puts that node on
// screen. This stands in for that host: it captures whatever's registered
// and renders it alongside the window content, same as production.
function renderWithWindowChrome(
  children: ReactNode,
  overrides: Partial<WindowChromeApi> = {},
  focus: MapFocusApi["focus"] = vi.fn(),
) {
  function Harness() {
    const [titleBarAction, setTitleBarAction] = useState<ReactNode>(null);
    // Must be memoized, same reasoning as WindowChromeHost's own chromeApi
    // (see its comment): a fresh object here every render would force every
    // context consumer to re-render on this state update alone, which
    // re-registers the titlebar action, which calls setTitleBarAction again,
    // which re-renders Harness again — an infinite loop.
    const api = useMemo<WindowChromeApi>(
      () => ({
        setLoading: overrides.setLoading ?? (() => {}),
        setOnRefresh: overrides.setOnRefresh ?? (() => {}),
        setTitleBarAction: overrides.setTitleBarAction ?? setTitleBarAction,
        setHasUnsavedChanges: overrides.setHasUnsavedChanges ?? (() => {}),
      }),
      [],
    );
    return (
      <MapFocusContext.Provider
        value={{
          request: null,
          focus,
          handledRequestId: null,
          markHandled: () => {},
          sync: null,
          pushSync: () => {},
          handledSyncId: null,
          markSyncHandled: () => {},
        }}
      >
        <WindowChromeContext.Provider value={api}>
          <div>{titleBarAction}</div>
          {children}
        </WindowChromeContext.Provider>
      </MapFocusContext.Provider>
    );
  }
  return render(<Harness />);
}

beforeEach(() => {
  vi.clearAllMocks();
});

// The sheet is lazy-loaded, so its fields arrive after the window does.
function findSheetControl(label: string): Promise<HTMLElement> {
  return screen.findByLabelText(label);
}

describe("EntityWindow", () => {
  it("shows the entity's name, type, and visibility on the Overview tab by default", () => {
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.getByText("Carlos Mendoza")).toBeInTheDocument();
    expect(screen.getByText("Character")).toBeInTheDocument();
    expect(screen.getByText("PUBLIC")).toBeInTheDocument();
    expect(screen.getByText("A Glassmaker regent")).toBeInTheDocument();
  });

  it("renders a registered plugin's character sheet inline within Overview, with no separate tab for it", async () => {
    setupQueries({ extensionValues: { might: 2, calling: "Mender" } });
    setupDesktopWindows();
    render(
      <EntityWindow
        entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
        campaignId="camp-1"
      />,
    );

    // Merged into Overview (still the default/active tab) rather than a
    // second tab to flip to.
    expect(
      screen.queryByRole("tab", { name: "Character Sheet" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Carlos Mendoza")).toBeInTheDocument();
    expect(await findSheetControl("Might")).toHaveValue(2);
  });

  it("sends a sheet roll through the real mutation, for this entity and the session in progress", async () => {
    const rollDice = vi.fn().mockResolvedValue({
      data: {
        rollDice: {
          groups: [{ sides: 10, count: 2, sign: 1, results: [5, 6] }],
          total: 14,
        },
      },
    });
    setupQueries({
      extensionValues: { wits: 3 },
      rollDice,
      sessions: [
        { id: "sess-9", sessionNumber: 9, status: "IN_PROGRESS" },
        { id: "sess-8", sessionNumber: 8, status: "COMPLETED" },
      ],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(
      <EntityWindow
        entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
        campaignId="camp-1"
      />,
    );

    const rollButton = await screen.findByRole("button", { name: /Roll Wits/ });
    expect(unlockDiceRollAudio).not.toHaveBeenCalled();
    await user.click(rollButton);

    // Browsers only allow audio that a user gesture unlocked.
    expect(unlockDiceRollAudio).toHaveBeenCalledTimes(1);
    expect(rollDice).toHaveBeenCalledExactlyOnceWith({
      input: {
        campaignId: "camp-1",
        sessionId: "sess-9",
        entityId: ENTITY.id,
        label: "Wits",
        // The plugin declared "skillCheck"; the host stamped its id on.
        kind: "lanternfall:skillCheck",
        metadataJson: JSON.stringify({
          attribute: "wits",
          rating: 3,
          difficulty: 12,
          spentLight: false,
        }),
        groups: [{ count: 2, sides: 10 }],
        modifier: 3,
      },
    });
  });

  it("shows a Save action in the titlebar once the character sheet has unsaved edits, and it persists them", async () => {
    const { updateEntity } = setupQueries({ extensionValues: { might: 2 } });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow
        entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
        campaignId="camp-1"
      />,
    );

    // Always present for an entity with a character sheet (not only once
    // dirty) — just disabled until there's something to save.
    expect(
      await screen.findByRole("button", { name: "Save sheet" }),
    ).toBeDisabled();

    const mightInput = await findSheetControl("Might");
    await user.clear(mightInput);
    await user.type(mightInput, "4");

    const titleBarSave = screen.getByRole("button", {
      name: "Save sheet",
    });
    expect(titleBarSave).toBeEnabled();
    await user.click(titleBarSave);

    // A writer's save is a patch of the changed keys, merged server-side,
    // so a write that landed meanwhile (combat damage) isn't reverted.
    expect(updateEntity).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          id: ENTITY.id,
          extensionValuesPatch: expect.objectContaining({ might: 4 }),
        }),
      }),
    );
  });

  it("saves only the changed keys when the owning player saves their own sheet", async () => {
    const { updateEntity } = setupQueries({
      members: playerMembers,
      extensionValues: { might: 2 },
      entityDetails: { isPlayerCharacter: true, ownerUserId: CURRENT_USER_ID },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow
        entity={{
          ...ENTITY,
          type: "Lantern Wayfarer",
          isPlayerCharacter: true,
          ownerUserId: CURRENT_USER_ID,
        }}
        campaignId="camp-1"
      />,
    );

    const mightInput = await findSheetControl("Might");
    await user.clear(mightInput);
    await user.type(mightInput, "4");
    await user.click(screen.getByRole("button", { name: "Save sheet" }));

    // A player's whole-sheet save used to put back the HP a Storyteller's damage
    // had just changed.
    expect(updateEntity).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          extensionValuesPatch: expect.objectContaining({ might: 4 }),
        }),
      }),
    );
    expect(updateEntity.mock.calls.at(-1)![0].input).not.toHaveProperty(
      "extensionValues",
    );
  });

  it("never shows the titlebar Save action for an entity with no character sheet", () => {
    setupQueries();
    setupDesktopWindows();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    expect(
      screen.queryByRole("button", { name: "Save sheet" }),
    ).not.toBeInTheDocument();
  });

  it("reports unsaved character-sheet changes to the window chrome (feeds the close-confirmation guard)", async () => {
    setupQueries({ extensionValues: { might: 2 } });
    setupDesktopWindows();
    const user = userEvent.setup();
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <EntityWindow
          entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
          campaignId="camp-1"
        />
      </WindowChromeContext.Provider>,
    );

    const mightInput = await findSheetControl("Might");
    await user.clear(mightInput);
    await user.type(mightInput, "4");

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  it("shows a placeholder when there's no description", () => {
    setupQueries();
    setupDesktopWindows();
    render(
      <EntityWindow
        entity={{ ...ENTITY, description: null }}
        campaignId="camp-1"
      />,
    );

    expect(screen.getByText("No description yet.")).toBeInTheDocument();
  });

  it("shows an edit-name control for a writer, hidden for a non-writer", () => {
    setupQueries();
    setupDesktopWindows();
    const { rerender } = render(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );
    expect(
      screen.getByRole("button", { name: "Edit name" }),
    ).toBeInTheDocument();

    setupQueries({ members: playerMembers });
    rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);
    expect(
      screen.queryByRole("button", { name: "Edit name" }),
    ).not.toBeInTheDocument();
  });

  it("edits the name: Cancel discards, Save persists", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    const nameInput = screen.getByLabelText("Name");
    expect(nameInput).toHaveValue("Carlos Mendoza");

    await user.clear(nameInput);
    await user.type(nameInput, "Scratch name");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByText("Carlos Mendoza")).toBeInTheDocument();
    expect(updateEntity).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Tobin Reed");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", name: "Tobin Reed" },
    });
    expect(screen.getByText("Tobin Reed")).toBeInTheDocument();
  });

  // Enter while an IME is composing confirms the conversion; saving there
  // submitted a half-composed name.
  it("doesn't save the name on an Enter that ends an IME composition", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    const nameInput = screen.getByLabelText("Name");
    fireEvent.keyDown(nameInput, {
      key: "Enter",
      keyCode: 229,
      isComposing: true,
    });

    expect(updateEntity).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(nameInput).toHaveAttribute("maxLength");
  });

  it("rejects an emptied name client-side without calling updateEntity", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.clear(screen.getByLabelText("Name"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByText("Name cannot be empty.")).toBeInTheDocument();
    expect(updateEntity).not.toHaveBeenCalled();
  });

  it("saves the name on Enter and discards on Escape", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Renamed{Escape}");

    expect(screen.getByText("Carlos Mendoza")).toBeInTheDocument();
    expect(updateEntity).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Renamed{Enter}");

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", name: "Renamed" },
    });
  });

  it("shows an edit-description control for a writer, hidden for a non-writer", () => {
    setupQueries();
    setupDesktopWindows();
    const { rerender } = render(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );
    expect(
      screen.getByRole("button", { name: "Edit description" }),
    ).toBeInTheDocument();

    setupQueries({ members: playerMembers });
    rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);
    expect(
      screen.queryByRole("button", { name: "Edit description" }),
    ).not.toBeInTheDocument();
  });

  it("offers a PC's owner the description edit only while they are still a Player", () => {
    const pc = {
      ...ENTITY,
      isPlayerCharacter: true,
      ownerUserId: CURRENT_USER_ID,
    };
    setupQueries({
      members: playerMembers,
      entityDetails: { isPlayerCharacter: true, ownerUserId: CURRENT_USER_ID },
    });
    setupDesktopWindows();
    const { rerender } = render(
      <EntityWindow entity={pc} campaignId="camp-1" />,
    );
    expect(
      screen.getByRole("button", { name: "Edit description" }),
    ).toBeInTheDocument();

    // Demoted to Observer: the server refuses owner edits, so the control
    // must go too.
    setupQueries({
      members: [{ ...playerMembers[0], role: "OBSERVER" }],
      entityDetails: { isPlayerCharacter: true, ownerUserId: CURRENT_USER_ID },
    });
    rerender(<EntityWindow entity={pc} campaignId="camp-1" />);
    expect(
      screen.queryByRole("button", { name: "Edit description" }),
    ).not.toBeInTheDocument();
  });

  it("edits the description: Cancel discards, Save persists and returns to the read view", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit description" }));
    const textarea = screen.getByLabelText("Description");
    expect(textarea).toHaveValue("A Glassmaker regent");

    await user.clear(textarea);
    await user.type(textarea, "Scratch draft");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    // Discarded — back to the original read-only text, edit trigger back.
    expect(screen.getByText("A Glassmaker regent")).toBeInTheDocument();
    expect(updateEntity).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Edit description" }));
    await user.clear(screen.getByLabelText("Description"));
    await user.type(screen.getByLabelText("Description"), "New description");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", description: "New description" },
    });
    expect(screen.getByText("New description")).toBeInTheDocument();
    expect(screen.queryByLabelText("Description")).not.toBeInTheDocument();
  });

  it("saving an emptied description submits null and shows the placeholder", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit description" }));
    await user.clear(screen.getByLabelText("Description"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", description: null },
    });
    expect(screen.getByText("No description yet.")).toBeInTheDocument();
  });

  it("renders the entity's picture, resolved against the API origin", () => {
    setupQueries();
    setupDesktopWindows();
    render(
      <EntityWindow
        entity={{ ...ENTITY, image: "/uploads/e-1/portrait.png" }}
        campaignId="camp-1"
      />,
    );

    const img = screen.getByRole("img", { name: "Carlos Mendoza portrait" });
    expect(img).toHaveAttribute(
      "src",
      "http://localhost:4000/uploads/e-1/portrait.png",
    );
  });

  it("shows Upload Picture (no image) for a writer when the entity has no picture", () => {
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(
      screen.getByRole("button", { name: "Upload Picture" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("hides the upload control for a non-writer", () => {
    setupQueries({ members: playerMembers });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(
      screen.queryByRole("button", { name: "Upload Picture" }),
    ).not.toBeInTheDocument();
  });

  it("uploads the selected file and shows the returned image immediately", async () => {
    const { uploadEntityImage } = setupQueries({
      uploadEntityImage: vi.fn().mockResolvedValue({
        data: {
          uploadEntityImage: { id: "e-1", image: "/uploads/e-1/new.png" },
        },
      }),
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    const file = new File(["fake-bytes"], "portrait.png", {
      type: "image/png",
    });
    const input = document.querySelector('input[type="file"]');
    expect(input).toBeTruthy();

    await user.upload(input as HTMLInputElement, file);

    // Picking a file now opens the crop editor rather than uploading
    // straight away. "Use original" is the path that keeps the picked bytes
    // exactly as they were — the crop path re-encodes through a canvas,
    // which jsdom can't do, and is covered in packages/ui instead.
    expect(uploadEntityImage).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Use original" }));

    expect(uploadEntityImage).toHaveBeenCalledWith({
      entityId: "e-1",
      file,
    });
    expect(
      screen.getByRole("img", { name: "Carlos Mendoza portrait" }),
    ).toHaveAttribute("src", "http://localhost:4000/uploads/e-1/new.png");
    expect(
      screen.getByRole("button", { name: "Replace Picture" }),
    ).toBeInTheDocument();
  });

  it("lets a PC's owning player replace the portrait but not remove it", () => {
    setupQueries({
      members: playerMembers,
      entityDetails: { isPlayerCharacter: true, ownerUserId: CURRENT_USER_ID },
    });
    setupDesktopWindows();
    render(
      <EntityWindow
        entity={{
          ...ENTITY,
          image: "/uploads/e-1/old.png",
          isPlayerCharacter: true,
          ownerUserId: CURRENT_USER_ID,
        }}
        campaignId="camp-1"
      />,
    );

    expect(
      screen.getByRole("button", { name: "Replace Picture" }),
    ).toBeInTheDocument();
    // updateEntity refuses `image` from the owner path, so the button would
    // only ever fail for them.
    expect(
      screen.queryByRole("button", { name: "Remove" }),
    ).not.toBeInTheDocument();
  });

  it("uploads nothing when the crop editor is cancelled", async () => {
    const { uploadEntityImage } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    const input = document.querySelector('input[type="file"]');
    await user.upload(
      input as HTMLInputElement,
      new File(["fake-bytes"], "portrait.png", { type: "image/png" }),
    );

    expect(screen.getByRole("heading", { name: "Crop image" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.queryByRole("heading", { name: "Crop image" }),
    ).not.toBeInTheDocument();
    expect(uploadEntityImage).not.toHaveBeenCalled();
  });

  it("has no Remove button when the entity has no picture", () => {
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(
      screen.queryByRole("button", { name: "Remove" }),
    ).not.toBeInTheDocument();
  });

  it("removes the picture and reverts to the placeholder/Upload state", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(
      <EntityWindow
        entity={{ ...ENTITY, image: "/uploads/e-1/portrait.png" }}
        campaignId="camp-1"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", image: null },
    });
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Upload Picture" }),
    ).toBeInTheDocument();
  });

  it("keeps the image-action buttons always visible (no hover needed) and view-image still works", async () => {
    const { uploadEntityImage } = setupQueries();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    render(
      <EntityWindow
        entity={{ ...ENTITY, image: "/uploads/e-1/portrait.png" }}
        campaignId="camp-1"
      />,
    );

    // No hover/focus needed to reach these — two earlier hover-reveal
    // designs both made them unreliable to click (a bottom strip that
    // closed mid-approach, then a full-image overlay that silently
    // swallowed every click, including clicks meant for "view image").
    expect(
      screen.getByRole("button", { name: "Replace Picture" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();

    // Clicking the rest of the image (not the small corner chip) still
    // opens the full-size view — the regression the full-cover overlay
    // introduced.
    await user.click(
      screen.getByRole("button", {
        name: "View full image for Carlos Mendoza",
      }),
    );
    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "image:entity-e-1",
        title: "Carlos Mendoza — Image",
      }),
    );
    // The stored path and the campaign travel with it, which is what lets that
    // window offer "Show to players" — the portrait alone, without naming the
    // entity it belongs to.
    const imageWindow = vi.mocked(openWindow).mock.calls[0][0] as {
      render: () => {
        props: { share?: { campaignId: string; imagePath: string } };
      };
    };
    expect(imageWindow.render().props.share).toMatchObject({
      campaignId: "camp-1",
    });

    expect(uploadEntityImage).not.toHaveBeenCalled();
  });

  // Oversize still opens the crop editor (cropping re-encodes under the cap);
  // only sending the source as-is is refused.
  it("refuses an oversized file as-is client-side without calling uploadEntityImage", async () => {
    const { uploadEntityImage } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    const oversizedFile = new File(
      [new Uint8Array(6 * 1024 * 1024)],
      "huge-portrait.png",
      { type: "image/png" },
    );
    const input = document.querySelector('input[type="file"]');

    await user.upload(input as HTMLInputElement, oversizedFile);
    await user.click(screen.getByRole("button", { name: "Use original" }));

    expect(
      screen.getByText("File size exceeds the maximum limit of 5MB."),
    ).toBeInTheDocument();
    expect(uploadEntityImage).not.toHaveBeenCalled();
  });

  it("surfaces an error when the upload fails, instead of failing silently", async () => {
    setupQueries({
      uploadEntityImage: vi.fn().mockResolvedValue({ data: undefined }),
      uploadEntityImageError: {
        graphQLErrors: [{ message: "You are not allowed to do that." }],
      } as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    const file = new File(["fake-bytes"], "portrait.png", {
      type: "image/png",
    });
    const input = document.querySelector('input[type="file"]');

    await user.upload(input as HTMLInputElement, file);

    expect(
      screen.getByText("You are not allowed to do that."),
    ).toBeInTheDocument();
  });

  it("offers a Settings tab for a writer on a non-CHARACTER entity", () => {
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={LOCATION_ENTITY} campaignId="camp-1" />);

    expect(screen.getByRole("tab", { name: "Settings" })).toBeInTheDocument();
  });

  it("offers a Settings tab for a writer on a CHARACTER entity", () => {
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.getByRole("tab", { name: "Settings" })).toBeInTheDocument();
  });

  it("shows Player Character but not the hide-from-graph checkbox for a CHARACTER entity", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(screen.getByLabelText("Player Character")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Hide from relationship graph"),
    ).not.toBeInTheDocument();
  });

  it("hides the Owner select until Player Character is checked", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(screen.queryByLabelText("Owner")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Player Character"));

    expect(screen.getByLabelText("Owner")).toBeInTheDocument();
  });

  it("names the sheet fields a type change would clear before committing", async () => {
    const user = userEvent.setup();
    const { updateEntity } = setupQueries({
      typeChangePreview: {
        keptKeys: ["might", "wits"],
        droppedKeys: ["calling"],
      },
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.clear(screen.getByLabelText("Type"));
    await user.type(screen.getByLabelText("Type"), "Lantern NPC");
    await user.click(screen.getByRole("button", { name: "Change type" }));

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(/1 field has no equivalent/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("calling")).toBeInTheDocument();
    expect(within(dialog).getByText("2 kept.")).toBeInTheDocument();
    // Nothing committed until the dialog is confirmed.
    expect(updateEntity).not.toHaveBeenCalled();

    await user.click(
      within(dialog).getByRole("button", { name: "Change type" }),
    );

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", type: "Lantern NPC" },
    });
  });

  it("says nothing is lost when the new type keeps every field", async () => {
    const user = userEvent.setup();
    setupQueries({
      typeChangePreview: { keptKeys: ["might"], droppedKeys: [] },
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.clear(screen.getByLabelText("Type"));
    await user.type(screen.getByLabelText("Type"), "Lantern NPC");
    await user.click(screen.getByRole("button", { name: "Change type" }));

    expect(screen.getByText("No sheet data is lost.")).toBeInTheDocument();
  });

  it("cannot submit a type change that leaves the type unchanged", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(screen.getByRole("button", { name: "Change type" })).toBeDisabled();
  });

  it("checking Player Character calls updateEntity", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.click(screen.getByLabelText("Player Character"));

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", isPlayerCharacter: true },
    });
  });

  it("selecting an Owner calls updateEntity with the chosen member", async () => {
    const { updateEntity } = setupQueries({
      members: ownerWithPlayersMembers,
      entityDetails: { isPlayerCharacter: true },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(
      <EntityWindow
        entity={{ ...ENTITY, isPlayerCharacter: true }}
        campaignId="camp-1"
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.selectOptions(screen.getByLabelText("Owner"), "user-2");

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", ownerUserId: "user-2" },
    });
  });

  it("unchecking Player Character clears the Owner locally without waiting on the response", async () => {
    setupQueries({
      updateEntity: vi.fn().mockImplementation(() => new Promise(() => {})),
      entityDetails: { isPlayerCharacter: true, ownerUserId: "user-1" },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(
      <EntityWindow
        entity={{ ...ENTITY, isPlayerCharacter: true, ownerUserId: "user-1" }}
        campaignId="camp-1"
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByLabelText("Owner")).toBeInTheDocument();

    await user.click(screen.getByLabelText("Player Character"));

    expect(screen.queryByLabelText("Owner")).not.toBeInTheDocument();
  });

  it("offers no Settings tab for a non-writer", () => {
    setupQueries({ members: playerMembers });
    setupDesktopWindows();
    render(<EntityWindow entity={LOCATION_ENTITY} campaignId="camp-1" />);

    expect(
      screen.queryByRole("tab", { name: "Settings" }),
    ).not.toBeInTheDocument();
  });

  it("shows Set Map Color for a writer on a map-linkable entity", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={LOCATION_ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(
      screen.getByRole("button", { name: "Set Map Color" }),
    ).toBeInTheDocument();
  });

  it("sets the map color and shows a swatch and Reset button", async () => {
    const user = userEvent.setup();
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={LOCATION_ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    const input = document.querySelector('input[type="color"]');
    expect(input).toBeTruthy();
    fireEvent.change(input as HTMLInputElement, {
      target: { value: "#4287f5" },
    });

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-3", color: "#4287f5" },
    });
    expect(
      await screen.findByRole("button", { name: "Change Map Color" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();
  });

  it("writes the map color once when the picker closes, not on every drag step", async () => {
    const user = userEvent.setup();
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={LOCATION_ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    const input = document.querySelector(
      'input[type="color"]',
    ) as HTMLInputElement;
    // Dragging across the picker fires `input`, once per step.
    fireEvent.input(input, { target: { value: "#111111" } });
    fireEvent.input(input, { target: { value: "#222222" } });
    fireEvent.input(input, { target: { value: "#333333" } });

    expect(updateEntity).not.toHaveBeenCalled();

    // Dismissing the picker fires the one `change`.
    fireEvent.change(input, { target: { value: "#333333" } });

    expect(updateEntity).toHaveBeenCalledTimes(1);
    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-3", color: "#333333" },
    });
  });

  it("puts a refused category change back, rather than keeping the rejected value on screen", async () => {
    const user = userEvent.setup();
    const updateEntity = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "category mismatch" },
    });
    setupQueries({ updateEntity });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.selectOptions(screen.getByLabelText("Category"), "LOCATION");

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", category: "LOCATION" },
    });
    expect(screen.getByLabelText("Category")).toHaveValue("CHARACTER");
    // ...and the CHARACTER-only controls stay, instead of the map/graph ones.
    expect(screen.getByLabelText("Player Character")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Hide from relationship graph"),
    ).not.toBeInTheDocument();
  });

  it("puts a refused visibility change back", async () => {
    const user = userEvent.setup();
    const updateEntity = vi.fn().mockResolvedValue({ data: null });
    setupQueries({ updateEntity });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.selectOptions(
      screen.getByLabelText("Visibility"),
      "STORYTELLER",
    );

    expect(screen.getByLabelText("Visibility")).toHaveValue("PUBLIC");
  });

  it("resets the map color", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(
      <EntityWindow
        entity={{ ...LOCATION_ENTITY, color: "#4287f5" }}
        campaignId="camp-1"
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.click(screen.getByRole("button", { name: "Reset" }));

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-3", color: null },
    });
    expect(
      screen.getByRole("button", { name: "Set Map Color" }),
    ).toBeInTheDocument();
  });

  it("shows the hide-from-graph checkbox for a writer on a non-CHARACTER entity", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={LOCATION_ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(screen.getByLabelText("Hide from relationship graph")).toBeChecked();
  });

  it("toggles hiddenFromGraph and calls updateEntity", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={LOCATION_ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    const checkbox = screen.getByLabelText("Hide from relationship graph");
    expect(checkbox).toBeChecked();

    await user.click(checkbox);

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-3", hiddenFromGraph: false },
    });
    expect(checkbox).not.toBeChecked();
  });

  it("resyncs local image state on Overview when the same window is reopened with fresher entity data", () => {
    setupQueries();
    setupDesktopWindows();
    const { rerender } = render(
      <EntityWindow
        entity={{ ...LOCATION_ENTITY, image: null }}
        campaignId="camp-1"
      />,
    );

    expect(screen.queryByRole("img")).not.toBeInTheDocument();

    rerender(
      <EntityWindow
        entity={{ ...LOCATION_ENTITY, image: "/uploads/e-3/portrait.png" }}
        campaignId="camp-1"
      />,
    );

    expect(
      screen.getByRole("img", { name: "The Rack portrait" }),
    ).toBeInTheDocument();
  });

  it("resyncs local color state on Settings when the same window is reopened with fresher entity data", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    const { rerender } = render(
      <EntityWindow
        entity={{ ...LOCATION_ENTITY, color: null }}
        campaignId="camp-1"
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(
      screen.getByRole("button", { name: "Set Map Color" }),
    ).toBeInTheDocument();

    rerender(
      <EntityWindow
        entity={{ ...LOCATION_ENTITY, color: "#4287f5" }}
        campaignId="camp-1"
      />,
    );

    expect(
      screen.getByRole("button", { name: "Change Map Color" }),
    ).toBeInTheDocument();
  });

  it("keeps the Notes and Relationships tabs on screen through a background re-read", async () => {
    const user = userEvent.setup();
    // Both queries already hold data and are re-reading, as they do on every
    // campaign-wide NOTE/RELATIONSHIP ping.
    setupQueries({ notesFetching: true, relationshipsFetching: true });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Notes" }));
    expect(
      screen.getByText(`No notes mention ${ENTITY.name} yet.`, {
        exact: false,
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    expect(screen.getByText("Taught her in 1998")).toBeInTheDocument();
  });

  it("tells you how to relate a note when nothing links to the entity yet", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Notes" }));

    expect(
      screen.getByText(`No notes mention ${ENTITY.name} yet.`, {
        exact: false,
      }),
    ).toBeInTheDocument();
  });

  it("lists the notes that [[link]] to this entity, with the link syntax stripped from the preview", async () => {
    const user = userEvent.setup();
    setupQueries({
      backlinks: [
        {
          id: "note-1",
          title: "Ambush at the docks",
          content: "The [[Carlos Mendoza|entity:e-1]] crew hit us.",
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Notes" }));

    expect(screen.getByText("Ambush at the docks")).toBeInTheDocument();
    expect(
      screen.getByText("The Carlos Mendoza crew hit us."),
    ).toBeInTheDocument();
  });

  it("lets a player add a note about the entity, defaulting it to private", async () => {
    const user = userEvent.setup();
    setupQueries({
      members: [
        {
          userId: CURRENT_USER_ID,
          role: "PLAYER",
          user: { id: CURRENT_USER_ID, displayName: "player" },
        },
      ],
    });
    const { openWindow } = setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Notes" }));
    await user.click(screen.getByRole("button", { name: "New note" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `note-form:new:entity-${ENTITY.id}`,
        title: `New Note · ${ENTITY.name}`,
      }),
    );
  });

  it("hides the note create action from an Observer", async () => {
    const user = userEvent.setup();
    setupQueries({
      members: [
        {
          userId: CURRENT_USER_ID,
          role: "OBSERVER",
          user: { id: CURRENT_USER_ID, displayName: "observer" },
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Notes" }));

    expect(
      screen.queryByRole("button", { name: "New note" }),
    ).not.toBeInTheDocument();
  });

  it("does not render a relationship whose counterpart the viewer cannot see", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-hidden",
          sourceEntityId: ENTITY.id,
          // Not present in the (visibility-filtered) entities list.
          targetEntityId: "entity-hidden",
          type: "Mentord by",
          description: "A spoiler the player must not read.",
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.queryByText("A spoiler the player must not read."),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Mentord by")).not.toBeInTheDocument();
    expect(screen.queryByText("Unknown entity")).not.toBeInTheDocument();
    expect(
      screen.getByText("No recorded relationships yet."),
    ).toBeInTheDocument();
  });

  it("renders a concealed counterpart as Unknown instead of dropping the row", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-concealed",
          sourceEntityId: ENTITY.id,
          // Redacted by the API for a non-Storyteller viewer (KAN-134) —
          // must still render, not vanish like the "hidden entity" case above.
          targetEntityId: null,
          type: "Blackmailed by",
          description: "Someone has leverage over Carlos.",
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(screen.getByRole("button", { name: "Unknown" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unknown" })).toBeDisabled();
    expect(screen.getByText("Blackmailed by")).toBeInTheDocument();
    expect(
      screen.getByText("Someone has leverage over Carlos."),
    ).toBeInTheDocument();
  });

  // This page used to resolve the counterpart here and name them, which handed
  // back exactly what concealing this side was hiding: open the blackmailer's
  // window and it told you who they blackmail. It bit only when the concealed
  // entity was itself visible to the viewer, which is why it survived — the
  // documented case (concealing a STORYTELLER-only NPC) has no window a player
  // can open.
  it("drops a relationship that conceals this entity's own side", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-self-concealed",
          // Our own id, redacted by the API for a non-Storyteller viewer.
          sourceEntityId: null,
          targetEntityId: "e-2",
          concealedEndpoint: "SOURCE",
          type: "Blackmails",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.queryByRole("button", { name: "Beatriz Moreau" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Blackmails")).not.toBeInTheDocument();
    expect(
      screen.getByText("No recorded relationships yet."),
    ).toBeInTheDocument();
  });

  // Deleting a relationship used to be reachable only by clicking its edge in
  // the graph, which faction grouping can legitimately hide — a MemberOf edge
  // is absorbed into its hull, leaving no way to delete it at all. The edit
  // window this opens is where Delete lives.
  it("opens the relationship form from the list for a writer", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    await user.click(
      screen.getByRole("button", { name: "Edit relationship: Mentor" }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "relationship-form:rel-1",
        title: "Edit: Mentor",
      }),
    );
  });

  it("offers no relationship editing to a player", async () => {
    const user = userEvent.setup();
    setupQueries({ members: playerMembers });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.queryByRole("button", { name: /Edit relationship/ }),
    ).not.toBeInTheDocument();
  });

  // A Storyteller's copy is never redacted (canSeeRelationshipEndpoint returns
  // their real ids), so the rule above can't hide a row from the person who
  // wrote it.
  it("keeps the row for a Storyteller, whose endpoints are never redacted", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-self-concealed",
          sourceEntityId: ENTITY.id,
          targetEntityId: "e-2",
          concealedEndpoint: "SOURCE",
          type: "Blackmails",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.getByRole("button", { name: "Beatriz Moreau" }),
    ).toBeInTheDocument();
  });

  it("opens a note window when a linked note is clicked", async () => {
    const user = userEvent.setup();
    setupQueries({
      backlinks: [
        { id: "note-1", title: "Ambush at the docks", content: "shots" },
      ],
    });
    const { openWindow } = setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Notes" }));
    await user.click(
      screen.getByRole("button", { name: /Ambush at the docks/ }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "note:note-1",
        title: "Ambush at the docks",
      }),
    );
  });

  it("lists relationships with the counterpart's name and relationship type", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.getByRole("button", { name: "Beatriz Moreau" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Mentor")).toBeInTheDocument();
    expect(screen.getByText("Taught her in 1998")).toBeInTheDocument();
  });

  // The edge is stored source -> target and both directions are listed on an
  // entity's page, so rendering the bare type made every asymmetric
  // relationship ambiguous: "Parent" read the same on the parent's page and
  // on the child's.
  it("reads a known incoming type from this entity's own end", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-parent",
          // Beatriz is the parent; this page belongs to the child.
          sourceEntityId: "e-2",
          targetEntityId: ENTITY.id,
          type: "Parent",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(screen.getByText("Child")).toBeInTheDocument();
    expect(screen.queryByText("Parent")).not.toBeInTheDocument();
  });

  it("keeps the authored type on the source's own page", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-parent",
          sourceEntityId: ENTITY.id,
          targetEntityId: "e-2",
          type: "Parent",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(screen.getByText("Parent")).toBeInTheDocument();
    expect(screen.queryByText("Child")).not.toBeInTheDocument();
  });

  // A stored type is a database constant; nothing reading like one belongs in
  // a row a Storyteller scans mid-session.
  it("reads a machine-shaped type out loud", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-commands",
          sourceEntityId: ENTITY.id,
          targetEntityId: "e-2",
          type: "COMMANDED_BY",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(screen.getByText("Commanded by")).toBeInTheDocument();
    expect(screen.queryByText("COMMANDED_BY")).not.toBeInTheDocument();
    // Display only — the stored value is what the edit button still names,
    // and what a repeat of the Storyteller's own vocabulary still finds.
    expect(
      screen.getByRole("button", { name: "Edit relationship: Commanded by" }),
    ).toBeInTheDocument();
  });

  // The name used to lead the row, which meant reading it backwards: who,
  // then — a line later — what the link between them actually was.
  it("puts the type ahead of the counterpart so the row reads as a sentence", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-commands",
          sourceEntityId: ENTITY.id,
          targetEntityId: "e-2",
          type: "COMMANDS",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    const row = screen.getByText("Commands").closest("li");
    expect(row?.textContent).toBe("CommandsBeatriz Moreau");
  });

  // The one row that can't be worded from this end keeps the counterpart in
  // front: it's the one doing it, and "Blackmails Beatriz Moreau" on Carlos's
  // own page would say the opposite of what's stored.
  it("leads with the counterpart when the type cannot be reworded", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-blackmail",
          sourceEntityId: "e-2",
          targetEntityId: ENTITY.id,
          type: "Blackmails",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    const row = screen.getByText("Blackmails").closest("li");
    expect(row?.textContent).toBe("Beatriz MoreauBlackmails inbound");
  });

  // Rewording an unknown type would mean inventing wording, so the row keeps
  // the authored value and says plainly that it points the other way.
  it("marks an incoming relationship whose type has no known inverse", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-blackmail",
          sourceEntityId: "e-2",
          targetEntityId: ENTITY.id,
          type: "Blackmails",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(screen.getByText("Blackmails")).toBeInTheDocument();
    expect(screen.getByText("inbound")).toBeInTheDocument();
  });

  it("leaves a symmetric type unmarked in both directions", async () => {
    const user = userEvent.setup();
    setupQueries({
      relationships: [
        {
          id: "rel-ally",
          sourceEntityId: "e-2",
          targetEntityId: ENTITY.id,
          type: "Ally",
          description: null,
        },
      ],
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(screen.getByText("Ally")).toBeInTheDocument();
    expect(screen.queryByText("inbound")).not.toBeInTheDocument();
  });

  it("shows an empty state when there are no relationships", async () => {
    const user = userEvent.setup();
    setupQueries({ relationships: [] });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.getByText("No recorded relationships yet."),
    ).toBeInTheDocument();
  });

  it("opens the relationship form seeded with this entity as Source when a writer clicks New relationship", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    await user.click(screen.getByRole("button", { name: "New relationship" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `relationship-form:new:entity-${ENTITY.id}`,
        title: `New Relationship · ${ENTITY.name}`,
      }),
    );
  });

  it("offers the New relationship shortcut even with no existing relationships", async () => {
    setupQueries({ relationships: [] });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.getByRole("button", { name: "New relationship" }),
    ).toBeInTheDocument();
  });

  it("hides the New relationship shortcut from a player", async () => {
    const user = userEvent.setup();
    setupQueries({ members: playerMembers });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.queryByRole("button", { name: "New relationship" }),
    ).not.toBeInTheDocument();
  });

  it("opens the counterpart entity's window when clicked", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    await user.click(screen.getByRole("button", { name: "Beatriz Moreau" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:e-2", title: "Beatriz Moreau" }),
    );
  });

  // The tab dropped its own entities(campaignId) roster query (KAN-223) once
  // sourceEntity/targetEntity started arriving nested on each relationship,
  // so a refresh here only needs to re-run the relationships query itself.
  it("reports loading and a network-only refresh to the window chrome while on the Relationships tab", async () => {
    const user = userEvent.setup();
    const { reexecuteEntities, reexecuteRelationships } = setupQueries();
    setupDesktopWindows();
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <EntityWindow entity={ENTITY} campaignId="camp-1" />
      </WindowChromeContext.Provider>,
    );

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(chromeApi.setLoading).toHaveBeenLastCalledWith(false);
    const registered = chromeApi.setOnRefresh.mock.calls.at(-1)?.[0]() as
      (() => void) | undefined;
    registered?.();

    expect(reexecuteEntities).not.toHaveBeenCalled();
    expect(reexecuteRelationships).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  // A background re-read (any campaign ping) must not raise the blocking
  // overlay over data the window is already showing — only a first read may.
  it.each([
    ["Overview", { entityFetching: true }],
    ["Relationships", { relationshipsFetching: true }],
    ["Notes", { notesFetching: true }],
    ["Maps", { mapAppearancesFetching: true }],
  ] as const)(
    "does not block the window while the %s tab re-reads data it already has",
    async (tab, flags) => {
      const user = userEvent.setup();
      setupQueries(flags);
      setupDesktopWindows();
      const setLoading = vi.fn();
      renderWithWindowChrome(
        <EntityWindow entity={ENTITY} campaignId="camp-1" />,
        { setLoading },
      );

      if (tab !== "Overview") {
        await user.click(screen.getByRole("tab", { name: tab }));
      }

      expect(setLoading).not.toHaveBeenCalledWith(true);
    },
  );

  it("resets the window chrome's loading state when navigating away from Relationships", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <EntityWindow entity={ENTITY} campaignId="camp-1" />
      </WindowChromeContext.Provider>,
    );

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    await user.click(screen.getByRole("tab", { name: "Overview" }));

    expect(chromeApi.setLoading).toHaveBeenLastCalledWith(false);
  });

  describe("KAN-133 force-open entity window (titlebar action)", () => {
    it("hides the 'Open for player(s)' action for a Player", () => {
      setupQueries({ members: playerMembers });
      setupDesktopWindows();
      renderWithWindowChrome(
        <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      );

      expect(
        screen.queryByRole("button", { name: "Open for player(s)" }),
      ).not.toBeInTheDocument();
    });

    it("shows the 'Open for player(s)' action for a Storyteller-tier writer", () => {
      setupQueries({ members: ownerWithPlayersMembers });
      setupDesktopWindows();
      renderWithWindowChrome(
        <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      );

      expect(
        screen.getByRole("button", { name: "Open for player(s)" }),
      ).toBeInTheDocument();
    });

    it("sends forceOpenEntityWindow for this entity with an 'all players' target by default", async () => {
      const { forceOpenEntityWindow } = setupQueries({
        members: ownerWithPlayersMembers,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWithWindowChrome(
        <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      );

      await user.click(
        screen.getByRole("button", { name: "Open for player(s)" }),
      );
      await user.click(screen.getByRole("button", { name: "Send" }));

      expect(forceOpenEntityWindow).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          entityId: "e-1",
          target: { allPlayers: true, userIds: [] },
        },
      });
    });

    it("sends forceOpenEntityWindow targeted at a single selected player", async () => {
      const { forceOpenEntityWindow } = setupQueries({
        members: ownerWithPlayersMembers,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWithWindowChrome(
        <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      );

      await user.click(
        screen.getByRole("button", { name: "Open for player(s)" }),
      );
      const picker = screen.getByRole("combobox", {
        name: "Open for player(s) target",
      });
      await user.click(picker);
      await user.click(screen.getByRole("option", { name: "player-two" }));
      await user.click(screen.getByRole("button", { name: "Send" }));

      expect(forceOpenEntityWindow).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          entityId: "e-1",
          target: { allPlayers: false, userIds: ["user-2"] },
        },
      });
    });

    it("shows a success message once forceOpenEntityWindow resolves", async () => {
      setupQueries({ members: ownerWithPlayersMembers });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWithWindowChrome(
        <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      );

      await user.click(
        screen.getByRole("button", { name: "Open for player(s)" }),
      );
      await user.click(screen.getByRole("button", { name: "Send" }));

      expect(screen.getByText("Opened.")).toBeInTheDocument();
    });

    it("surfaces an error when forceOpenEntityWindow fails", async () => {
      setupQueries({
        members: ownerWithPlayersMembers,
        forceOpenEntityWindow: vi.fn().mockResolvedValue({ data: undefined }),
        forceOpenEntityWindowError: {
          graphQLErrors: [{ message: "You are not allowed to do that." }],
        } as never,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWithWindowChrome(
        <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      );

      await user.click(
        screen.getByRole("button", { name: "Open for player(s)" }),
      );
      await user.click(screen.getByRole("button", { name: "Send" }));

      expect(
        screen.getByText("You are not allowed to do that."),
      ).toBeInTheDocument();
    });

    it("stays visible after switching to another tab", async () => {
      setupQueries({ members: ownerWithPlayersMembers });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWithWindowChrome(
        <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      );

      await user.click(screen.getByRole("tab", { name: "Relationships" }));

      expect(
        screen.getByRole("button", { name: "Open for player(s)" }),
      ).toBeInTheDocument();
    });
  });
});

describe("EntityWindow live read over the opening snapshot", () => {
  it("shows the description the live read carries, not the stale snapshot's", () => {
    setupQueries({ entityDetails: { description: "Rewritten by a co-GM" } });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.getByText("Rewritten by a co-GM")).toBeInTheDocument();
    expect(screen.queryByText("A Glassmaker regent")).not.toBeInTheDocument();
  });

  it("shows a PC as a PC in Settings when only the live read says so", async () => {
    setupQueries({
      members: ownerWithPlayersMembers,
      entityDetails: { isPlayerCharacter: true, ownerUserId: "user-2" },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    // Opened from a summary that carries no PC fields at all.
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(screen.getByLabelText("Player Character")).toBeChecked();
    expect(screen.getByLabelText("Owner")).toHaveValue("user-2");
  });

  it("shows the type the live read carries after a type change", () => {
    setupQueries({ entityDetails: { type: "Ranger" } });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.getByText("Ranger")).toBeInTheDocument();
  });
});

describe("EntityWindow tags", () => {
  it("shows the entity's tags", () => {
    setupQueries({ entityTags: [{ id: "tag-1", name: "River Council" }] });
    setupDesktopWindows();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    expect(screen.getByText("River Council")).toBeInTheDocument();
  });

  it("adds a new tag by name and refreshes the entity", async () => {
    const { addTagToEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.type(screen.getByLabelText("New tag"), "Free Oars");
    await user.click(screen.getByRole("button", { name: "Add tag" }));

    expect(addTagToEntity).toHaveBeenCalledWith({
      entityId: "e-1",
      name: "Free Oars",
    });
  });

  it("removes a tag from its chip", async () => {
    const { removeTagFromEntity } = setupQueries({
      entityTags: [{ id: "tag-1", name: "River Council" }],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(
      screen.getByRole("button", { name: "Remove tag: River Council" }),
    );

    expect(removeTagFromEntity).toHaveBeenCalledWith({
      entityId: "e-1",
      tagId: "tag-1",
    });
  });

  it("offers a player the tags but no way to change them", () => {
    setupQueries({
      members: playerMembers,
      entityTags: [{ id: "tag-1", name: "River Council" }],
    });
    setupDesktopWindows();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    expect(screen.getByText("River Council")).toBeInTheDocument();
    expect(screen.queryByLabelText("New tag")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove tag: River Council" }),
    ).not.toBeInTheDocument();
  });
});

describe("EntityWindow delete", () => {
  it("closes the window after confirming the delete", async () => {
    const { deleteEntity } = setupQueries();
    const closeWindow = vi.fn();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ closeWindow }),
    );
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("button", { name: "Delete entity" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(deleteEntity).toHaveBeenCalledWith({ id: "e-1" });
    expect(closeWindow).toHaveBeenCalledWith("entity:e-1");
  });

  it("keeps the window open when the delete is cancelled", async () => {
    const { deleteEntity } = setupQueries();
    const closeWindow = vi.fn();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ closeWindow }),
    );
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("button", { name: "Delete entity" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(deleteEntity).not.toHaveBeenCalled();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it("offers no delete to a player", () => {
    setupQueries({ members: playerMembers });
    setupDesktopWindows();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    expect(
      screen.queryByRole("button", { name: "Delete entity" }),
    ).not.toBeInTheDocument();
  });
});

describe("EntityWindow settings: visibility and category", () => {
  it("changes visibility", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.selectOptions(
      screen.getByLabelText("Visibility"),
      "STORYTELLER",
    );

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", visibility: "STORYTELLER" },
    });
  });

  it("changes category, and swaps the controls that depend on it", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByLabelText("Player Character")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Category"), "LOCATION");

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", category: "LOCATION" },
    });
    expect(screen.queryByLabelText("Player Character")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Map Color/ }),
    ).toBeInTheDocument();
  });

  it("unflags a Player Character in the same call that moves it out of CHARACTER", async () => {
    const { updateEntity } = setupQueries({
      entityDetails: { isPlayerCharacter: true },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow
        entity={{ ...ENTITY, isPlayerCharacter: true }}
        campaignId="camp-1"
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.selectOptions(screen.getByLabelText("Category"), "ITEM");

    // A bare category change on a PC is refused server-side.
    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", category: "ITEM", isPlayerCharacter: false },
    });
    expect(screen.getByLabelText("Category")).toHaveValue("ITEM");
  });

  it("surfaces a failed settings update", async () => {
    setupQueries({
      updateEntity: vi.fn().mockResolvedValue({ data: undefined }),
      updateEntityError: {
        graphQLErrors: [{ message: "Nope." }],
      } as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(screen.getByText("Nope.")).toBeInTheDocument();
  });
});

describe("EntityWindow unsaved changes", () => {
  it("reports a half-typed rename to the window chrome", async () => {
    setupQueries();
    setupDesktopWindows();
    const setHasUnsavedChanges = vi.fn();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      { setHasUnsavedChanges },
    );

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.type(screen.getByLabelText("Name"), "!");

    expect(setHasUnsavedChanges).toHaveBeenCalledWith(true);
  });

  it("does not report an open editor whose draft still matches", async () => {
    setupQueries();
    setupDesktopWindows();
    const setHasUnsavedChanges = vi.fn();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      { setHasUnsavedChanges },
    );

    await user.click(screen.getByRole("button", { name: "Edit description" }));

    expect(setHasUnsavedChanges).not.toHaveBeenCalledWith(true);
  });
});

describe("EntityWindow rename", () => {
  it("retitles the window, without raising it, so the titlebar follows", async () => {
    setupQueries();
    const retitleWindow = vi.fn();
    const openWindow = vi.fn();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ openWindow, retitleWindow }),
    );
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Carlos the Elder");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(retitleWindow).toHaveBeenCalledWith(
      "entity:e-1",
      "Carlos the Elder",
    );
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("follows a rename someone else made", () => {
    setupQueries();
    const retitleWindow = vi.fn();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ retitleWindow }),
    );
    const view = render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);
    retitleWindow.mockClear();

    // The window's own live read now carries the new name.
    setupQueries({ entityDetails: { name: "Carlos the Younger" } });
    view.rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(retitleWindow).toHaveBeenCalledWith(
      "entity:e-1",
      "Carlos the Younger",
    );
  });
});

describe("EntityWindow relationship delete", () => {
  it("deletes a relationship from its row and refetches", async () => {
    const { deleteRelationship, reexecuteRelationships } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    await user.click(
      screen.getByRole("button", { name: "Delete relationship: Mentor" }),
    );
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(deleteRelationship).toHaveBeenCalledWith({ id: "rel-1" });
    expect(reexecuteRelationships).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });
});

describe("EntityWindow cross-link tabs", () => {
  it("lists only the events this entity takes part in", async () => {
    setupQueries({
      events: [
        {
          id: "ev-1",
          title: "The Rack burns",
          occurredAt: "2026-02-01T00:00:00.000Z",
          participants: [{ id: "e-1", name: "Carlos Mendoza" }],
        },
        {
          id: "ev-2",
          title: "Somebody else's problem",
          occurredAt: "2026-03-01T00:00:00.000Z",
          participants: [{ id: "e-2", name: "Beatriz Moreau" }],
        },
      ],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Timeline" }));

    expect(screen.getByText("The Rack burns")).toBeInTheDocument();
    expect(
      screen.queryByText("Somebody else's problem"),
    ).not.toBeInTheDocument();
  });

  it("shows an empty timeline when the entity is in no events", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Timeline" }));

    expect(
      screen.getByText(/takes part in no recorded events yet/),
    ).toBeInTheDocument();
  });

  it("lists the rolls made for this entity", async () => {
    setupQueries({
      rolls: [
        {
          id: "roll-1",
          label: "Keen Eyes",
          groups: [{ sides: 100, count: 1, sign: 1, results: [42] }],
          modifier: 0,
          total: 42,
          createdAt: "2026-02-01T00:00:00.000Z",
          roller: { user: { displayName: "Storyteller Marsh" } },
        },
      ],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Rolls" }));

    expect(screen.getByText("Keen Eyes")).toBeInTheDocument();
    expect(screen.getByText("1d100")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText(/Storyteller Marsh/)).toBeInTheDocument();
  });

  // A plugin's roll label is an encoded payload, not prose — the tab used to
  // print `skillCheck:{…}` verbatim because it rendered
  // roll.label itself instead of mounting the plugin's DICE_LOG_ENTRY
  // component the way DiceRollsWindow does.
  it("renders a plugin's dice-log entry for a roll of a kind it declares", async () => {
    setupQueries({
      rolls: [
        {
          id: "roll-1",
          label: null,
          kind: "lanternfall:skillCheck",
          metadataJson: JSON.stringify({
            attribute: "wits",
            rating: 3,
            difficulty: 12,
            spentLight: false,
          }),
          groups: [{ sides: 10, count: 2, sign: 1, results: [5, 6] }],
          modifier: 3,
          total: 14,
          createdAt: "2026-02-01T00:00:00.000Z",
          roller: { user: { displayName: "Storyteller Marsh" } },
        },
      ],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow
        entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
        campaignId="camp-1"
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Rolls" }));

    // Overview stays mounted (hidden) behind the other tabs to keep its
    // drafts, and the sheet lists Wits too.
    const visible = { ignore: "[hidden] *, script, style" };
    await waitFor(() => {
      expect(screen.getByText("Wits", visible)).toBeInTheDocument();
      expect(
        screen.getByText("14 against 12 — Success", visible),
      ).toBeInTheDocument();
    });
  });

  // The same tab still shows an ad hoc roll's label as written — the plugin
  // component only takes over the labels it recognizes.
  it("keeps a plain roll label as plain text on a plugin entity", async () => {
    setupQueries({
      rolls: [
        {
          id: "roll-1",
          label: "Pushing the door",
          groups: [{ sides: 6, count: 1, sign: 1, results: [4] }],
          modifier: 0,
          total: 4,
          createdAt: "2026-02-01T00:00:00.000Z",
          roller: { user: { displayName: "Storyteller Marsh" } },
        },
      ],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow
        entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
        campaignId="camp-1"
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Rolls" }));

    expect(await screen.findByText("Pushing the door")).toBeInTheDocument();
  });

  it("shows an empty rolls tab when nothing has been rolled", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Rolls" }));

    expect(
      screen.getByText("No dice have been rolled for this entity."),
    ).toBeInTheDocument();
  });

  it("lists markers and territories with the map they sit on", async () => {
    setupQueries({
      markers: [{ id: "mk-1", mapId: "map-1", name: "The Rack" }],
      territories: [{ id: "tr-1", mapId: "map-1", name: "Rack District" }],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Maps" }));

    expect(screen.getByText("Marker · Downtown")).toBeInTheDocument();
    expect(screen.getByText("Territory · Downtown")).toBeInTheDocument();
  });

  it("has no Maps tab when the campaign has switched Maps off", () => {
    setupQueries({
      disabledWindows: ["maps"],
      markers: [{ id: "mk-1", mapId: "map-1", name: "The Rack" }],
    });
    setupDesktopWindows();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    // A pin here opens the Maps window, which the desktop never draws while
    // the feature is off.
    expect(screen.queryByRole("tab", { name: "Maps" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Rolls" })).toBeInTheDocument();
  });

  it("shows an empty maps tab when the entity is pinned nowhere", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Maps" }));

    expect(
      screen.getByText(/is not pinned on any map yet/),
    ).toBeInTheDocument();
  });

  it("focuses a marker's own position when its row is clicked (KAN-227)", async () => {
    setupQueries({
      markers: [
        { id: "mk-1", mapId: "map-1", name: "The Rack", lat: 12.5, lng: -3.5 },
      ],
    });
    setupDesktopWindows();
    const focus = vi.fn();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      {},
      focus,
    );

    await user.click(screen.getByRole("tab", { name: "Maps" }));
    await user.click(screen.getByText("Marker · Downtown"));

    expect(focus).toHaveBeenCalledWith({
      mapId: "map-1",
      kind: "marker",
      featureId: "mk-1",
      position: { lat: 12.5, lng: -3.5 },
    });
  });

  it("focuses a territory's centroid when its row is clicked (KAN-227)", async () => {
    setupQueries({
      territories: [
        {
          id: "tr-1",
          mapId: "map-1",
          name: "Rack District",
          geometry: JSON.stringify({
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [2, 0],
                [2, 2],
                [0, 2],
              ],
            ],
          }),
        },
      ],
    });
    setupDesktopWindows();
    const focus = vi.fn();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      {},
      focus,
    );

    await user.click(screen.getByRole("tab", { name: "Maps" }));
    await user.click(screen.getByText("Territory · Downtown"));

    expect(focus).toHaveBeenCalledWith({
      mapId: "map-1",
      kind: "territory",
      featureId: "tr-1",
      position: { lat: 1, lng: 1 },
    });
  });
});

describe("EntityWindow map appearances and visibility", () => {
  it("doesn't send a focus request for a map the viewer's map list lacks", async () => {
    setupQueries({
      markers: [
        { id: "mk-1", mapId: "map-gone", name: "The Rack", lat: 1, lng: 2 },
      ],
    });
    setupDesktopWindows();
    const focus = vi.fn();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      {},
      focus,
    );

    await user.click(screen.getByRole("tab", { name: "Maps" }));
    await user.click(screen.getByText("Marker · Unknown map"));

    expect(focus).not.toHaveBeenCalled();
  });

  it("badges a Storyteller-only appearance for a writer", async () => {
    setupQueries({
      markers: [
        {
          id: "mk-1",
          mapId: "map-1",
          name: "The Rack",
          lat: 1,
          lng: 2,
          visibility: "STORYTELLER",
        },
      ],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Maps" }));

    expect(screen.getByText("Storyteller only")).toBeInTheDocument();
  });
});

describe("EntityWindow failure and edge branches", () => {
  it("keeps a failed description edit open with the typed draft intact", async () => {
    setupQueries({
      // What urql resolves a refused mutation with: the error rides on the
      // result as well as on the hook's state.
      updateEntity: vi.fn().mockResolvedValue({
        data: undefined,
        error: { graphQLErrors: [{ message: "Description too long." }] },
      }),
      updateEntityError: {
        graphQLErrors: [{ message: "Description too long." }],
      } as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("button", { name: "Edit description" }));
    await user.type(screen.getByLabelText("Description"), " and more");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByLabelText("Description")).toHaveValue(
      "A Glassmaker regent and more",
    );
    expect(screen.getByText("Description too long.")).toBeInTheDocument();
  });

  it("surfaces a failed rename without closing the editor", async () => {
    setupQueries({
      // What urql resolves a refused mutation with: the error rides on the
      // result as well as on the hook's state.
      updateEntity: vi.fn().mockResolvedValue({
        data: undefined,
        error: { graphQLErrors: [{ message: "That name is taken." }] },
      }),
      updateEntityError: {
        graphQLErrors: [{ message: "That name is taken." }],
      } as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.type(screen.getByLabelText("Name"), "!");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.getByText("That name is taken.")).toBeInTheDocument();
  });

  it("shows a loading placeholder for a character sheet whose record hasn't arrived", () => {
    setupQueries({ entityFetching: true, entityMissing: true });
    setupDesktopWindows();
    renderWithWindowChrome(
      <EntityWindow
        entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
        campaignId="camp-1"
      />,
    );

    expect(screen.getByText("Loading sheet…")).toBeInTheDocument();
  });

  it("surfaces the record's error on the character sheet", () => {
    setupQueries({
      entityError: {
        graphQLErrors: [{ message: "Entity unavailable." }],
      } as never,
    });
    setupDesktopWindows();
    renderWithWindowChrome(
      <EntityWindow
        entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
        campaignId="camp-1"
      />,
    );

    expect(screen.getByText("Entity unavailable.")).toBeInTheDocument();
  });

  it("falls back to Overview when a viewer on Settings loses writer status", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    const { rerender } = renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByLabelText("Visibility")).toBeInTheDocument();

    setupQueries({ members: playerMembers });
    rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.queryByLabelText("Visibility")).not.toBeInTheDocument();
    expect(screen.getByText("A Glassmaker regent")).toBeInTheDocument();
  });

  it("surfaces an error from the relationships query", async () => {
    setupQueries({
      relationshipsError: {
        graphQLErrors: [{ message: "Relationships unavailable." }],
      } as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(screen.getByText("Relationships unavailable.")).toBeInTheDocument();
  });

  it("surfaces an error from the notes query", async () => {
    setupQueries({
      notesError: {
        graphQLErrors: [{ message: "Notes unavailable." }],
      } as never,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Notes" }));

    expect(screen.getByText("Notes unavailable.")).toBeInTheDocument();
  });
});

describe("EntityWindow list filters", () => {
  // Ten counterparts plus this entity, so the Relationships tab crosses the
  // threshold that earns it a filter field.
  const MANY_ENTITIES = [
    ENTITY,
    ...Array.from({ length: 10 }, (_, index) => ({
      id: `other-${index}`,
      name: index === 0 ? "Beatriz Moreau" : `Rival ${index}`,
      type: "Character",
      category: "CHARACTER" as const,
      description: null,
      image: null,
      color: null,
      visibility: "PUBLIC" as const,
      hiddenFromGraph: false,
    })),
  ];

  const MANY_RELATIONSHIPS = Array.from({ length: 10 }, (_, index) => ({
    id: `rel-${index}`,
    sourceEntityId: "e-1",
    targetEntityId: `other-${index}`,
    type: index === 0 ? "Mentor" : "Rival",
  }));

  it("offers no filter for a short relationship list", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    expect(
      screen.queryByLabelText("Filter relationships"),
    ).not.toBeInTheDocument();
  });

  it("narrows a long relationship list by counterpart name", async () => {
    setupQueries({
      entities: MANY_ENTITIES,
      relationships: MANY_RELATIONSHIPS,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    await user.type(screen.getByLabelText("Filter relationships"), "Beatriz");

    expect(screen.getByText("Beatriz Moreau")).toBeInTheDocument();
    expect(screen.queryByText("Rival 3")).not.toBeInTheDocument();
  });

  // The rows for these show "Child", so filtering for the authored "Parent"
  // and for the displayed "Child" both have to find them — otherwise
  // filtering by the very word on screen would return nothing.
  it("narrows a long relationship list by how the row actually reads", async () => {
    setupQueries({
      entities: MANY_ENTITIES,
      relationships: Array.from({ length: 10 }, (_, index) => ({
        id: `rel-${index}`,
        sourceEntityId: `other-${index}`,
        targetEntityId: "e-1",
        type: index === 0 ? "Parent" : "Rival",
      })),
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    await user.type(screen.getByLabelText("Filter relationships"), "Child");

    expect(screen.getByText("Child")).toBeInTheDocument();
    expect(screen.queryByText("Rival")).not.toBeInTheDocument();
  });

  it("says so when nothing matches the relationship filter", async () => {
    setupQueries({
      entities: MANY_ENTITIES,
      relationships: MANY_RELATIONSHIPS,
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Relationships" }));
    await user.type(screen.getByLabelText("Filter relationships"), "zzzz");

    expect(
      screen.getByText("No relationship matches that filter."),
    ).toBeInTheDocument();
  });
});

describe("EntityWindow note rows", () => {
  it("shows each note's visibility and how recently it changed", async () => {
    setupQueries({
      backlinks: [
        {
          id: "note-1",
          title: "The Rack, after dark",
          content: "[[Carlos Mendoza]] holds court here.",
          visibility: "SHARED",
          updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        },
      ],
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    await user.click(screen.getByRole("tab", { name: "Notes" }));

    expect(screen.getByText("SHARED")).toBeInTheDocument();
    expect(screen.getByText("2 hours ago")).toBeInTheDocument();
  });
});

describe("EntityWindow drafts and concurrent edits", () => {
  it("keeps an inline draft across a tab switch, and still guards the close", async () => {
    const setHasUnsavedChanges = vi.fn();
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWithWindowChrome(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
      { setHasUnsavedChanges },
    );

    await user.click(screen.getByRole("button", { name: "Edit description" }));
    await user.type(screen.getByLabelText("Description"), " half-written");
    await user.click(screen.getByRole("tab", { name: "Relationships" }));

    // Closing from here must still ask: the draft is alive, just hidden.
    expect(setHasUnsavedChanges).toHaveBeenLastCalledWith(true);

    await user.click(screen.getByRole("tab", { name: "Overview" }));
    expect(screen.getByLabelText("Description")).toHaveValue(
      "A Glassmaker regent half-written",
    );
  });

  it("lets an untouched open editor follow someone else's rename", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    const view = render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    setupQueries({ entityDetails: { name: "Carlos the Elder" } });
    view.rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    // Saving the untouched draft would only have reverted their rename.
    expect(screen.getByLabelText("Name")).toHaveValue("Carlos the Elder");
    expect(screen.queryByText(/someone else changed/i)).toBeNull();
  });

  it("makes overwriting someone else's rename a deliberate second Save", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    const view = render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "My Name");
    setupQueries({ entityDetails: { name: "Their Name" }, updateEntity });
    view.rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.getByLabelText("Name")).toHaveValue("My Name");
    expect(
      screen.getByText(/someone else changed the name to “Their Name”/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateEntity).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Replace" }));
    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", name: "My Name" },
    });
  });

  it("drops the conflict notice when the other edit is reverted", async () => {
    const { updateEntity } = setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    const view = render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "My Name");
    setupQueries({ entityDetails: { name: "Their Name" }, updateEntity });
    view.rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);
    expect(screen.getByText(/someone else changed the name/i)).toBeVisible();

    setupQueries({ entityDetails: { name: ENTITY.name }, updateEntity });
    view.rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.queryByText(/someone else changed/i)).toBeNull();
    expect(screen.getByLabelText("Name")).toHaveValue("My Name");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e-1", name: "My Name" },
    });
  });

  it("drops the description conflict notice when the other edit is reverted", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    const view = render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit description" }));
    await user.type(screen.getByLabelText("Description"), " mine");
    setupQueries({ entityDetails: { description: "Theirs" } });
    view.rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);
    expect(
      screen.getByText(/someone else changed the description/i),
    ).toBeVisible();

    setupQueries({ entityDetails: { description: ENTITY.description } });
    view.rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.queryByText(/someone else changed/i)).toBeNull();
  });

  it("returns focus to the pencil after cancelling an inline edit", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.keyboard("{Escape}");

    expect(screen.getByRole("button", { name: "Edit name" })).toHaveFocus();
  });

  it("clears a failed save's error when the editor is cancelled", async () => {
    setupQueries({
      updateEntity: vi.fn().mockResolvedValue({
        data: undefined,
        error: { graphQLErrors: [{ message: "That name is taken." }] },
      }),
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.type(screen.getByLabelText("Name"), "!");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("That name is taken.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("That name is taken.")).toBeNull();
  });

  it("sends a single rename when Enter is pressed again mid-save", async () => {
    let resolveSave: (value: unknown) => void = () => {};
    const updateEntity = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    setupQueries({ updateEntity });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit name" }));
    await user.type(screen.getByLabelText("Name"), "!{Enter}{Enter}");

    expect(updateEntity).toHaveBeenCalledTimes(1);
    resolveSave({
      data: { updateEntity: { ...ENTITY, name: "Carlos Mendoza!" } },
    });
  });

  it("keeps a typed-but-unsubmitted Type across an unrelated refresh", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    const view = render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.clear(screen.getByLabelText("Type"));
    await user.type(screen.getByLabelText("Type"), "Rival");
    // Someone toggles visibility elsewhere: the record re-reads.
    setupQueries({ entityDetails: { visibility: "STORYTELLER" } });
    view.rerender(<EntityWindow entity={{ ...ENTITY }} campaignId="camp-1" />);

    expect(screen.getByLabelText("Type")).toHaveValue("Rival");
  });

  it("won't confirm a type change against a preview for a different type", async () => {
    setupQueries({
      typeChangePreview: { keptKeys: [], droppedKeys: ["calling"] },
      typeChangePreviewForType: "Rival",
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    await user.clear(screen.getByLabelText("Type"));
    await user.type(screen.getByLabelText("Type"), "Lantern NPC");
    await user.click(screen.getByRole("button", { name: "Change type" }));

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(/checking what this affects/i),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText("calling")).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Change type" }),
    ).toBeDisabled();
  });

  it("says so, with no edit controls, once the entity is gone", () => {
    setupQueries({
      entityError: {
        graphQLErrors: [
          { message: "Entity not found", extensions: { code: "NOT_FOUND" } },
        ],
      } as never,
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(
      screen.getByText("This entity is no longer available."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit name" })).toBeNull();
  });

  it("keeps showing a Storyteller-pushed entity this viewer may not read", () => {
    setupQueries({
      entityError: {
        graphQLErrors: [
          // What the API answers a Player for a Storyteller-only entity.
          { message: "Entity not found.", extensions: { code: "NOT_FOUND" } },
        ],
      } as never,
    });
    setupDesktopWindows();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" revealed />);

    expect(
      screen.queryByText("This entity is no longer available."),
    ).toBeNull();
    expect(screen.getByText("A Glassmaker regent")).toBeInTheDocument();
  });
});

describe("EntityWindow transient read failures", () => {
  it("keeps the last good details through a failed re-read", () => {
    const retitleWindow = vi.fn();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ retitleWindow }),
    );
    setupQueries({
      members: playerMembers,
      entityDetails: {
        name: "Carlos the Renamed",
        isPlayerCharacter: true,
        ownerUserId: CURRENT_USER_ID,
      },
    });
    const { rerender } = render(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );
    expect(
      screen.getByRole("heading", { name: "Carlos the Renamed" }),
    ).toBeInTheDocument();
    retitleWindow.mockClear();

    setupQueries({ members: playerMembers, entityNetworkError: true });
    rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    // Not the opening snapshot's name, in the window or its titlebar…
    expect(
      screen.getByRole("heading", { name: "Carlos the Renamed" }),
    ).toBeInTheDocument();
    expect(retitleWindow).not.toHaveBeenCalledWith(
      "entity:e-1",
      "Carlos Mendoza",
    );
    // …and the PC owner keeps their controls.
    expect(
      screen.getByRole("button", { name: "Edit description" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("This entity is no longer available."),
    ).not.toBeInTheDocument();
  });

  it("keeps an untouched open name editor on the last good name", async () => {
    setupQueries({ entityDetails: { name: "Carlos the Renamed" } });
    setupDesktopWindows();
    const user = userEvent.setup();
    const { rerender } = render(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );
    await user.click(screen.getByRole("button", { name: "Edit name" }));

    setupQueries({ entityNetworkError: true });
    rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.getByLabelText("Name")).toHaveValue("Carlos the Renamed");
  });

  it("keeps Settings on the last good values through a failed re-read", async () => {
    setupQueries({ entityDetails: { visibility: "STORYTELLER" } });
    setupDesktopWindows();
    const user = userEvent.setup();
    const { rerender } = render(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );
    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByLabelText("Visibility")).toHaveValue("STORYTELLER");

    setupQueries({ entityNetworkError: true });
    rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(screen.getByLabelText("Visibility")).toHaveValue("STORYTELLER");
  });

  it("still reports a genuinely gone entity after a good read", () => {
    setupQueries();
    setupDesktopWindows();
    const { rerender } = render(
      <EntityWindow entity={ENTITY} campaignId="camp-1" />,
    );

    setupQueries({
      entityError: {
        graphQLErrors: [
          { message: "Entity not found", extensions: { code: "NOT_FOUND" } },
        ],
      } as never,
    });
    rerender(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    expect(
      screen.getByText("This entity is no longer available."),
    ).toBeInTheDocument();
  });
});

describe("EntityWindow revealed plugin entity", () => {
  it("hides the sheet rather than failing to load it", () => {
    setupQueries({
      members: playerMembers,
      entityError: {
        graphQLErrors: [
          { message: "Entity not found.", extensions: { code: "NOT_FOUND" } },
        ],
      } as never,
    });
    setupDesktopWindows();
    render(
      <EntityWindow
        entity={{ ...ENTITY, type: "Lantern Wayfarer" }}
        campaignId="camp-1"
        revealed
      />,
    );

    expect(screen.getByText("A Glassmaker regent")).toBeInTheDocument();
    expect(screen.queryByText("Unable to load sheet.")).toBeNull();
    expect(screen.queryByText("Loading sheet…")).toBeNull();
  });
});

describe("EntityWindow description editor Escape", () => {
  it("cancels the edit without letting Escape reach the window", async () => {
    setupQueries();
    setupDesktopWindows();
    const user = userEvent.setup();
    // Stands in for the window's focus trap, which listens above the content.
    const windowKeyDown = vi.fn();
    document.addEventListener("keydown", windowKeyDown);
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("button", { name: "Edit description" }));
    await user.type(screen.getByLabelText("Description"), " edited");
    await user.keyboard("{Escape}");

    expect(screen.queryByLabelText("Description")).toBeNull();
    expect(screen.getByText("A Glassmaker regent")).toBeInTheDocument();
    document.removeEventListener("keydown", windowKeyDown);
    expect(
      windowKeyDown.mock.calls.some(
        ([event]) => (event as KeyboardEvent).key === "Escape",
      ),
    ).toBe(false);
  });
});

describe("EntityWindow Settings owner picker", () => {
  it("offers only players as a PC's owner", async () => {
    setupQueries({
      members: ownerWithPlayersMembers,
      entityDetails: { isPlayerCharacter: true },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    const options = within(screen.getByLabelText("Owner"))
      .getAllByRole("option")
      .map((option) => option.textContent);

    expect(options).toEqual(["Unassigned", "player-two"]);
  });

  it("keeps a current owner who is no longer a player, marked", async () => {
    setupQueries({
      members: ownerWithPlayersMembers,
      entityDetails: { isPlayerCharacter: true, ownerUserId: CURRENT_USER_ID },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    const owner = screen.getByLabelText("Owner");

    expect(owner).toHaveValue(CURRENT_USER_ID);
    expect(
      within(owner).getByRole("option", { name: "owner (not a player)" }),
    ).toBeInTheDocument();
  });
});

describe("EntityWindow saves keep focus", () => {
  it("marks Settings controls aria-disabled, not disabled, mid-save", async () => {
    setupQueries({
      updateEntityFetching: true,
      entityDetails: { isPlayerCharacter: true },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));

    for (const label of ["Visibility", "Category", "Type", "Owner"]) {
      const control = screen.getByLabelText(label);
      expect(control).not.toBeDisabled();
      expect(control).toHaveAttribute("aria-disabled", "true");
    }
    const pc = screen.getByLabelText("Player Character");
    expect(pc).not.toBeDisabled();
    expect(pc).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps focus on a Settings select and refuses a second write mid-save", async () => {
    const updateEntity = vi.fn(() => new Promise(() => {}));
    setupQueries({ updateEntity: updateEntity as never });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    const visibility = screen.getByLabelText("Visibility");
    await user.selectOptions(visibility, "STORYTELLER");
    await user.selectOptions(visibility, "PRIVATE");

    expect(updateEntity).toHaveBeenCalledTimes(1);
    expect(visibility).toHaveFocus();
  });

  it("keeps focus on the Add tag button and refuses a second add mid-save", async () => {
    const addTagToEntity = vi.fn(() => new Promise(() => {}));
    setupQueries({ addTagToEntity: addTagToEntity as never });
    setupDesktopWindows();
    const user = userEvent.setup();
    render(<EntityWindow entity={ENTITY} campaignId="camp-1" />);

    const input = screen.getByLabelText("New tag");
    await user.type(input, "Free Oars");
    const add = screen.getByRole("button", { name: "Add tag" });
    await user.click(add);
    await user.click(add);

    expect(addTagToEntity).toHaveBeenCalledTimes(1);
    expect(add).toHaveFocus();
    expect(add).not.toBeDisabled();
    expect(input).not.toBeDisabled();
  });
});
