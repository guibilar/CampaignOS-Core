import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "urql";

import { RelationshipGraphWindow } from "./RelationshipGraphWindow";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CampaignDocument,
  EntitiesDocument,
  MeDocument,
  RelationshipsDocument,
} from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { layoutGraph } from "../lib/graphLayout";
import { failRefresh } from "../lib/failQueryStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

// Wrapped, not replaced: the real layout still runs, but a test can count how
// often the window asks for one.
vi.mock("../lib/graphLayout", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/graphLayout")>();
  return { ...actual, layoutGraph: vi.fn(actual.layoutGraph) };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

// @xyflow/react measures each node via a ResizeObserver callback and reads
// its geometry via getBoundingClientRect/offsetWidth (all no-ops in jsdom) —
// all three need stubbing or nodes stay "unmeasured" and edges never render.
// The callback fires on a microtask (real ResizeObservers are async too),
// which matters here: firing synchronously would race ahead of the
// <ReactFlow> root's own mount effect that registers the container DOM node
// the measurement code looks up.
class ResizeObserverStub {
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element) {
    queueMicrotask(() => {
      this.callback(
        [
          {
            target,
            contentRect: boundingClientRectStub(),
          } as ResizeObserverEntry,
        ],
        this as unknown as ResizeObserver,
      );
    });
  }

  unobserve() {}
  disconnect() {}
}

const boundingClientRectStub = () =>
  ({
    width: 120,
    height: 40,
    top: 0,
    left: 0,
    right: 120,
    bottom: 40,
    x: 0,
    y: 0,
    toJSON() {},
  }) as DOMRect;

// jsdom has no DOMMatrixReadOnly, which @xyflow/react uses to read the
// viewport's current zoom (m22) off its computed `transform` style.
class DOMMatrixReadOnlyStub {
  m22 = 1;
}

// jsdom also has no SVGElement.getBBox, which the edge label uses to size
// its background rect before deciding whether the label is "visible".
function getBBoxStub(): DOMRect {
  return {
    x: 0,
    y: 0,
    width: 80,
    height: 16,
    top: 0,
    left: 0,
    right: 80,
    bottom: 16,
    toJSON() {},
  } as DOMRect;
}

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

interface EntityMock {
  id: string;
  name: string;
  description: string | null;
  type: string;
  category: string;
  visibility: string;
  hiddenFromGraph: boolean;
  // Nullable and declared here rather than inferred per-fixture: an entity's
  // colour is user-settable and lands in a CSS custom property, so the
  // node-colour hardening suite below needs to override it with a string.
  color: string | null;
  tags: never[];
}

const entities: EntityMock[] = [
  {
    id: "ent-1",
    name: "Goblin",
    description: null,
    type: "NPC",
    category: "CHARACTER",
    visibility: "PUBLIC",
    hiddenFromGraph: false,
    color: null,
    tags: [],
  },
  {
    id: "ent-2",
    name: "Thornwood",
    description: null,
    type: "LOCATION",
    category: "LOCATION",
    visibility: "PUBLIC",
    hiddenFromGraph: false,
    color: null,
    tags: [],
  },
];

// A faction with two character members, plus a location that merely sits
// inside it — the case that must not be swept into the cluster.
const factionEntities: EntityMock[] = [
  {
    id: "org-1",
    name: "The River Council",
    description: null,
    type: "sect",
    category: "ORGANIZATION",
    visibility: "PUBLIC",
    hiddenFromGraph: false,
    color: null,
    tags: [],
  },
  {
    id: "ent-3",
    name: "Sable",
    description: null,
    type: "NPC",
    category: "CHARACTER",
    visibility: "PUBLIC",
    hiddenFromGraph: false,
    color: null,
    tags: [],
  },
  {
    id: "ent-4",
    name: "Wren",
    description: null,
    type: "NPC",
    category: "CHARACTER",
    visibility: "PUBLIC",
    hiddenFromGraph: false,
    color: null,
    tags: [],
  },
  ...entities,
];

const factionRelationships = [
  {
    id: "rel-m1",
    sourceEntityId: "ent-1",
    targetEntityId: "org-1",
    type: "MemberOf",
  },
  {
    id: "rel-m2",
    sourceEntityId: "ent-3",
    targetEntityId: "org-1",
    type: "MemberOf",
  },
  {
    id: "rel-loc",
    sourceEntityId: "ent-2",
    targetEntityId: "org-1",
    type: "LocatedAt",
  },
  // A person who merely works out of the chapterhouse. Same category pair as
  // a real membership, so only the type tells them apart.
  {
    id: "rel-loc2",
    sourceEntityId: "ent-4",
    targetEntityId: "org-1",
    type: "LocatedAt",
  },
];

interface RelationshipMock {
  id: string;
  // Null when the API redacts a concealed endpoint (KAN-134) for this viewer.
  sourceEntityId: string | null;
  targetEntityId: string | null;
  concealedEndpoint?: "SOURCE" | "TARGET" | null;
  type: string;
}

const relationships: RelationshipMock[] = [
  {
    id: "rel-1",
    sourceEntityId: "ent-1",
    targetEntityId: "ent-2",
    type: "MemberOf",
  },
];

function setupMocks({
  members = ownerMembers,
  entitiesResult = entities,
  relationshipsResult = relationships,
  reexecuteEntities = vi.fn(),
  reexecuteRelationships = vi.fn(),
  // A re-read in flight with the previous answer still in hand.
  refetching = false,
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "member@example.com" } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === CampaignDocument) {
      return [
        {
          data: { campaign: { id: "camp-1", name: "Campaign", members } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === EntitiesDocument) {
      return [
        {
          data: { entities: entitiesResult },
          fetching: refetching,
          stale: false,
        },
        reexecuteEntities,
      ];
    }
    if (args.query === RelationshipsDocument) {
      return [
        {
          data: { relationships: relationshipsResult },
          fetching: refetching,
          stale: false,
        },
        reexecuteRelationships,
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  return { reexecuteEntities, reexecuteRelationships };
}

function setupDesktopWindows() {
  const openWindow = vi.fn();
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ openWindow }),
  );
  return { openWindow };
}

function renderWindow() {
  const chromeApi = {
    setLoading: vi.fn(),
    setOnRefresh: vi.fn(),
    setTitleBarAction: vi.fn(),
    setHasUnsavedChanges: vi.fn(),
  };
  render(
    <WindowChromeContext.Provider value={chromeApi}>
      <MemoryRouter>
        <RelationshipGraphWindow />
      </MemoryRouter>
    </WindowChromeContext.Provider>,
  );
  return chromeApi;
}

describe("RelationshipGraphWindow", () => {
  let originalOffsetWidth: PropertyDescriptor | undefined;
  let originalOffsetHeight: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("DOMMatrixReadOnly", DOMMatrixReadOnlyStub);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      boundingClientRectStub,
    );
    // jsdom never lays anything out, so offsetWidth/offsetHeight (what
    // @xyflow/react actually reads to decide a node is "measured") stay 0.
    originalOffsetWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetWidth",
    );
    originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight",
    );
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      value: 120,
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      value: 40,
    });
    (SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox =
      getBBoxStub;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalOffsetWidth) {
      Object.defineProperty(
        HTMLElement.prototype,
        "offsetWidth",
        originalOffsetWidth,
      );
    }
    if (originalOffsetHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        "offsetHeight",
        originalOffsetHeight,
      );
    }
    delete (SVGElement.prototype as unknown as { getBBox?: () => DOMRect })
      .getBBox;
  });

  it("doesn't re-run the layout when a refetch changes nothing structural", () => {
    setupMocks();
    setupDesktopWindows();
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    const tree = () => (
      <WindowChromeContext.Provider value={chromeApi}>
        <MemoryRouter>
          <RelationshipGraphWindow />
        </MemoryRouter>
      </WindowChromeContext.Provider>
    );
    const { rerender } = render(tree());
    const callsAfterMount = vi.mocked(layoutGraph).mock.calls.length;
    expect(callsAfterMount).toBeGreaterThan(0);

    // A live re-read: brand-new objects, one description edited, the same
    // nodes and edges. Nothing that decides a position moved.
    setupMocks({
      entitiesResult: entities.map((entity) => ({
        ...entity,
        description: "edited",
      })),
      relationshipsResult: relationships.map((relationship) => ({
        ...relationship,
      })),
    });
    rerender(tree());

    expect(vi.mocked(layoutGraph).mock.calls.length).toBe(callsAfterMount);
  });
  it("renders a node per entity labelled with name and type", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("Goblin")).toBeInTheDocument();
    expect(screen.getByText("NPC")).toBeInTheDocument();
    expect(screen.getByText("Thornwood")).toBeInTheDocument();
    // "LOCATION" also names Thornwood's category, which the entity-type
    // filter panel lists too — scope to the node so this checks its type
    // badge specifically.
    const thornwoodNode = screen.getByTestId("rf__node-ent-2");
    expect(within(thornwoodNode).getByText("LOCATION")).toBeInTheDocument();
  });

  it("omits an entity flagged hiddenFromGraph, without needing the entity-type filter", () => {
    setupMocks({
      entitiesResult: [entities[0], { ...entities[1], hiddenFromGraph: true }],
    });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("Goblin")).toBeInTheDocument();
    expect(screen.queryByText("Thornwood")).not.toBeInTheDocument();
  });

  // KAN-226: hiddenFromGraph defaults true for every non-CHARACTER entity, so
  // a typical campaign ticks "LOCATION 12" with zero locations ever drawn —
  // the count used to include entities the graph can't render at all, and
  // said nothing about why the box was empty.
  describe("Entity Types panel", () => {
    it("counts only entities the graph can actually draw, not the hidden ones", () => {
      setupMocks({
        entitiesResult: [
          entities[0],
          { ...entities[1], hiddenFromGraph: true },
        ],
      });
      setupDesktopWindows();
      renderWindow();

      // All of LOCATION is hiddenFromGraph: "0 of 1", not the raw count "1".
      expect(screen.getByText("0 of 1")).toBeInTheDocument();
      // CHARACTER has nothing hidden, so it keeps the plain count.
      expect(screen.getByText("1")).toBeInTheDocument();
    });

    it("explains the gap between drawn and total in the count's title", () => {
      setupMocks({
        entitiesResult: [
          entities[0],
          { ...entities[1], hiddenFromGraph: true },
        ],
      });
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByText("0 of 1")).toHaveAttribute(
        "title",
        expect.stringContaining("hidden from the graph"),
      );
    });

    it("shows a partial count when only some of a category is hidden from the graph", () => {
      setupMocks({
        entitiesResult: [
          entities[0],
          entities[1],
          {
            ...entities[1],
            id: "ent-5",
            name: "Blackrock",
            hiddenFromGraph: true,
          },
        ],
      });
      setupDesktopWindows();
      renderWindow();

      expect(screen.getByText("1 of 2")).toBeInTheDocument();
    });

    it("leaves the plain count untouched when nothing in a category is hidden from the graph", () => {
      setupMocks();
      setupDesktopWindows();
      renderWindow();

      const characterRow = screen.getByText("CHARACTER").closest("li");
      expect(characterRow).not.toBeNull();
      const characterCount = within(characterRow as HTMLElement).getByText("1");
      expect(characterCount).not.toHaveAttribute("title");
    });
  });

  // Labelled with the type's reading, not the stored string: the graph is the
  // densest place a raw "MemberOf" showed up, printed over every edge.
  it("renders an edge label per relationship type", async () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(await screen.findByText("Member of")).toBeInTheDocument();
    expect(screen.queryByText("MemberOf")).not.toBeInTheDocument();
  });

  it("shows an empty state when the campaign has no entities", () => {
    setupMocks({ entitiesResult: [], relationshipsResult: [] });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByText("No entities yet — add some NPCs to see the graph."),
    ).toBeInTheDocument();
  });

  it("opens the clicked entity's window", () => {
    // fireEvent.click (a bare "click" DOM event) rather than userEvent.click
    // — userEvent's full pointerdown/mousedown/mouseup sequence trips over
    // @xyflow/react's d3-zoom pane handlers under jsdom (d3-drag reads
    // event.view.document, which jsdom leaves null on synthetic mousedown).
    // onNodeClick only needs the "click" itself.
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    renderWindow();

    fireEvent.click(screen.getByText("Goblin"));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:ent-1", title: "Goblin" }),
    );
  });

  it("reports its loading state and a network-only refresh to the window chrome", () => {
    const { reexecuteEntities, reexecuteRelationships } = setupMocks();
    setupDesktopWindows();
    const chromeApi = renderWindow();

    expect(chromeApi.setLoading).toHaveBeenCalledWith(false);
    const registered = chromeApi.setOnRefresh.mock.calls.at(-1)?.[0]() as
      (() => void) | undefined;
    registered?.();

    expect(reexecuteEntities).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
    expect(reexecuteRelationships).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("shows the Add Relationship button for a writer role", () => {
    setupMocks({ members: ownerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("button", { name: "Add Relationship" }),
    ).toBeInTheDocument();
  });

  it("hides the Add Relationship button for a Player", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Add Relationship" }),
    ).not.toBeInTheDocument();
  });

  it("opens the create-relationship window when a writer clicks Add Relationship", () => {
    setupMocks({ members: ownerMembers });
    const { openWindow } = setupDesktopWindows();
    renderWindow();

    fireEvent.click(screen.getByRole("button", { name: "Add Relationship" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "relationship-form:new",
        title: "New Relationship",
      }),
    );
  });

  it("shows the Connect toggle for a writer role", () => {
    setupMocks({ members: ownerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("button", { name: "Connect entities by dragging" }),
    ).toBeInTheDocument();
  });

  it("hides the Connect toggle from a Player", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Connect entities by dragging" }),
    ).not.toBeInTheDocument();
  });

  it("starts with Connect off and toggles it on", () => {
    setupMocks({ members: ownerMembers });
    setupDesktopWindows();
    renderWindow();

    const toggle = screen.getByRole("button", {
      name: "Connect entities by dragging",
    });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(toggle);

    expect(
      screen.getByRole("button", { name: "Stop connecting entities" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  // The handles exist all the time to anchor edges; Connect mode is what
  // turns them into grabbable connection points. Asserting on the class
  // rather than simulating a drag keeps this off React Flow's pointer
  // internals — the drag gesture is theirs, the propagation is ours.
  function liveHandles(): Element[] {
    return [...document.querySelectorAll('[class*="handleLive"]')];
  }

  it("leaves the node handles inert until Connect is switched on", () => {
    setupMocks({ members: ownerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(liveHandles()).toHaveLength(0);
  });

  it("makes entity handles live while Connect is on", () => {
    setupMocks({ members: ownerMembers });
    setupDesktopWindows();
    renderWindow();

    fireEvent.click(
      screen.getByRole("button", { name: "Connect entities by dragging" }),
    );

    expect(liveHandles().length).toBeGreaterThan(0);
  });

  // A concealed placeholder (KAN-134) has no entity id to send, so it must
  // stay inert even in Connect mode — otherwise a drag onto it would look
  // legal right up until it silently did nothing.
  it("never makes a concealed placeholder connectable", () => {
    setupMocks({
      members: ownerMembers,
      relationshipsResult: [
        {
          id: "rel-concealed",
          sourceEntityId: "ent-1",
          targetEntityId: null,
          concealedEndpoint: "TARGET",
          type: "Blackmails",
        },
      ],
    });
    setupDesktopWindows();
    renderWindow();

    fireEvent.click(
      screen.getByRole("button", { name: "Connect entities by dragging" }),
    );

    const nodeOf = (name: string) =>
      screen.getByText(name).closest('[class*="node"]');

    // The positive half is what stops this passing vacuously: the same query
    // shape does find a live handle on a real entity node.
    expect(
      nodeOf("Goblin")?.querySelector('[class*="handleLive"]'),
    ).not.toBeNull();
    expect(
      nodeOf("Unknown")?.querySelector('[class*="handleLive"]'),
    ).toBeNull();
  });

  it("opens the edit-relationship window when a writer clicks an edge", async () => {
    setupMocks({ members: ownerMembers });
    const { openWindow } = setupDesktopWindows();
    renderWindow();

    fireEvent.click(await screen.findByText("Member of"));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "relationship-form:rel-1" }),
    );
  });

  it("does not open an edit window when a Player clicks an edge", async () => {
    setupMocks({ members: playerMembers });
    const { openWindow } = setupDesktopWindows();
    renderWindow();

    fireEvent.click(await screen.findByText("Member of"));

    expect(openWindow).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: "relationship-form:rel-1" }),
    );
  });

  // KAN-134: the API redacts the concealed side's id but keeps the row — the
  // graph stands an "Unknown" node in for it, matching how EntityWindow's
  // relationship list names the same hidden counterpart.
  it("renders a concealed endpoint as an Unknown placeholder node", async () => {
    setupMocks({
      relationshipsResult: [
        {
          id: "rel-concealed",
          sourceEntityId: "ent-1",
          targetEntityId: null,
          concealedEndpoint: "TARGET",
          type: "Blackmails",
        },
        ...relationships,
      ],
    });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("Unknown")).toBeInTheDocument();
    expect(screen.getByText("Concealed")).toBeInTheDocument();
    expect(await screen.findByText("Blackmails")).toBeInTheDocument();
  });

  it("gives each concealed endpoint its own placeholder", () => {
    setupMocks({
      relationshipsResult: [
        {
          id: "rel-a",
          sourceEntityId: null,
          targetEntityId: "ent-1",
          concealedEndpoint: "SOURCE",
          type: "Blackmails",
        },
        {
          id: "rel-b",
          sourceEntityId: null,
          targetEntityId: "ent-2",
          concealedEndpoint: "SOURCE",
          type: "Serves",
        },
      ],
    });
    setupDesktopWindows();
    renderWindow();

    // Sharing one node between them would assert the two hidden parties are
    // the same person — precisely the secret being kept.
    expect(screen.getAllByText("Unknown")).toHaveLength(2);
  });

  it("does not open a window when a placeholder node is clicked", () => {
    setupMocks({
      relationshipsResult: [
        {
          id: "rel-concealed",
          sourceEntityId: "ent-1",
          targetEntityId: null,
          concealedEndpoint: "TARGET",
          type: "Blackmails",
        },
      ],
    });
    const { openWindow } = setupDesktopWindows();
    renderWindow();

    fireEvent.click(screen.getByText("Unknown"));

    expect(openWindow).not.toHaveBeenCalled();
  });

  describe("grouping", () => {
    async function groupByFaction() {
      const user = userEvent.setup();
      await user.selectOptions(
        screen.getByRole("combobox", { name: /group by/i }),
        "Faction / Affiliation",
      );
      return user;
    }

    it("replaces the organization's node with a labelled cluster", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      renderWindow();

      // Present as an ordinary node until grouping is switched on.
      expect(screen.getByText("The River Council")).toBeInTheDocument();
      expect(screen.getByText("sect")).toBeInTheDocument();

      await groupByFaction();

      // Now it's the boundary, not a node: the name survives as the hull's
      // label (and again in the cluster list), but its type caption goes with
      // the node it replaced.
      expect(screen.getAllByText("The River Council").length).toBeGreaterThan(
        0,
      );
      expect(screen.queryByText("sect")).not.toBeInTheDocument();
    });

    it("lists each cluster with its member count", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      renderWindow();
      await groupByFaction();

      const row = screen.getByRole("checkbox", { name: /The River Council/ });
      expect(row).toBeChecked();
      expect(screen.getByText("2")).toBeInTheDocument();
    });

    it("hides a cluster's members when it is unticked", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      renderWindow();
      const user = await groupByFaction();

      expect(screen.getByText("Goblin")).toBeInTheDocument();

      await user.click(
        screen.getByRole("checkbox", { name: /The River Council/ }),
      );

      expect(screen.queryByText("Goblin")).not.toBeInTheDocument();
      expect(screen.queryByText("Sable")).not.toBeInTheDocument();
    });

    it("drops membership edges, which the hull already expresses", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      renderWindow();

      // Edge labels are buttons; "Member of" also names an affiliation
      // checkbox in the cluster panel, which is not an edge.
      expect(
        await screen.findAllByRole("button", { name: "Member of" }),
      ).toHaveLength(2);

      await groupByFaction();

      expect(
        screen.queryAllByRole("button", { name: "Member of" }),
      ).toHaveLength(0);
    });

    // Only the affiliation link is what the hull expresses. Any other
    // relationship between a member and its own organization is news the
    // cluster doesn't carry, so it must stay drawn.
    it("keeps a member's non-affiliation edge to its own organization", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: [
          ...factionRelationships,
          {
            id: "rel-betray",
            sourceEntityId: "ent-3",
            targetEntityId: "org-1",
            type: "Betrayed",
          },
        ],
      });
      setupDesktopWindows();
      renderWindow();
      await groupByFaction();

      expect(
        screen.queryAllByRole("button", { name: "Member of" }),
      ).toHaveLength(0);
      expect(
        screen.getAllByRole("button", { name: /betrayed/i }).length,
      ).toBeGreaterThan(0);
    });

    // The heart of it: LocatedAt joins a character to an organization without
    // making them part of it, and only the type string tells the two apart —
    // the category pair is identical to a real membership.
    it("does not treat LocatedAt as belonging to the faction", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      renderWindow();
      await groupByFaction();

      // Goblin and Sable are members; Wren only works out of the building.
      expect(screen.getByText("2")).toBeInTheDocument();
      expect(screen.getByText("Wren")).toBeInTheDocument();
      expect(screen.getByText("Thornwood")).toBeInTheDocument();
    });

    it("lets the Storyteller choose which types mean affiliation", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      renderWindow();
      const user = await groupByFaction();

      // MemberOf is the app's own suggestion for CHARACTER|ORGANIZATION, so it
      // starts ticked; LocatedAt is offered but off. Both are ticked by their
      // stored type and named here by how that type reads.
      expect(screen.getByRole("checkbox", { name: "Member of" })).toBeChecked();
      expect(
        screen.getByRole("checkbox", { name: "Located at" }),
      ).not.toBeChecked();

      await user.click(screen.getByRole("checkbox", { name: "Located at" }));

      // Wren now counts as affiliated too. Scoped to the Clusters panel:
      // the entity-type filter panel also shows a "3" (three CHARACTERs).
      const clustersPanel = screen.getByText("Clusters").parentElement;
      expect(clustersPanel).not.toBeNull();
      expect(
        within(clustersPanel as HTMLElement).getByText("3"),
      ).toBeInTheDocument();
    });

    it("dissolves the cluster when no type counts as affiliation", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      renderWindow();
      const user = await groupByFaction();

      await user.click(screen.getByRole("checkbox", { name: "Member of" }));

      // Nothing affiliates anyone, so the organization comes back as an
      // ordinary node — type caption and all.
      expect(screen.getByText("sect")).toBeInTheDocument();
    });
  });

  // KAN-224: filtering what's drawn must never reshuffle what stays drawn —
  // these pin the four triggers the bug report named, each checking that a
  // node's *position* (not just its visibility) survives the toggle.
  describe("position stability", () => {
    function nodeTransform(id: string) {
      return screen.getByTestId(`rf__node-${id}`).style.transform;
    }

    it("keeps the canvas mounted through a re-read once it has data", async () => {
      setupMocks({ refetching: true });
      setupDesktopWindows();
      renderWindow();

      // A campaign-wide ENTITY ping triggers this re-read; swapping the canvas
      // for "Loading…" unmounted React Flow and lost pan and zoom.
      expect(await screen.findByTestId("rf__node-ent-1")).toBeInTheDocument();
      expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
    });

    it("keeps existing nodes where they are when a re-read adds an entity", async () => {
      setupMocks();
      setupDesktopWindows();
      const tree = () => (
        <WindowChromeContext.Provider
          value={{
            setLoading: vi.fn(),
            setOnRefresh: vi.fn(),
            setTitleBarAction: vi.fn(),
            setHasUnsavedChanges: vi.fn(),
          }}
        >
          <MemoryRouter>
            <RelationshipGraphWindow />
          </MemoryRouter>
        </WindowChromeContext.Provider>
      );
      const { rerender } = render(tree());

      const before = await vi.waitFor(() => {
        const transform = nodeTransform("ent-1");
        expect(transform).not.toBe("");
        return transform;
      });

      // Somebody else creates an NPC; the live ping re-reads the roster.
      setupMocks({
        entitiesResult: [
          ...entities,
          {
            id: "ent-9",
            name: "Raider",
            description: null,
            type: "NPC",
            category: "CHARACTER",
            visibility: "PUBLIC",
            hiddenFromGraph: false,
            color: null,
            tags: [],
          },
        ],
      });
      rerender(tree());

      await screen.findByTestId("rf__node-ent-9");
      expect(nodeTransform("ent-1")).toBe(before);
    });

    it("leaves a node's position unchanged when an entity-type filter is toggled", async () => {
      setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      const before = await vi.waitFor(() => {
        const transform = nodeTransform("ent-1");
        expect(transform).not.toBe("");
        return transform;
      });

      // Hides Thornwood (LOCATION), not Goblin (CHARACTER).
      await user.click(screen.getByRole("checkbox", { name: /LOCATION/ }));

      expect(screen.queryByText("Thornwood")).not.toBeInTheDocument();
      expect(nodeTransform("ent-1")).toBe(before);
    });

    it("keeps a cluster's hull on its members when a re-read re-runs the layout", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      const tree = () => (
        <WindowChromeContext.Provider
          value={{
            setLoading: vi.fn(),
            setOnRefresh: vi.fn(),
            setTitleBarAction: vi.fn(),
            setHasUnsavedChanges: vi.fn(),
          }}
        >
          <MemoryRouter>
            <RelationshipGraphWindow />
          </MemoryRouter>
        </WindowChromeContext.Provider>
      );
      const { rerender } = render(tree());
      const user = userEvent.setup();
      await user.selectOptions(
        screen.getByRole("combobox", { name: /group by/i }),
        "Faction / Affiliation",
      );
      const hullPath = () => {
        const label = screen
          .getAllByText("The River Council")
          .find((element) => element.tagName.toLowerCase() === "text");
        return label?.previousElementSibling?.getAttribute("d") ?? null;
      };
      const before = await vi.waitFor(() => {
        const d = hullPath();
        expect(d).not.toBeNull();
        return d;
      });
      const memberBefore = nodeTransform("ent-3");

      // A new entity re-runs the layout. The existing nodes are kept where
      // they are — and so must the outline drawn around them.
      setupMocks({
        entitiesResult: [
          ...factionEntities,
          {
            id: "ent-9",
            name: "Raider",
            description: null,
            type: "NPC",
            category: "CHARACTER",
            visibility: "PUBLIC",
            hiddenFromGraph: false,
            color: null,
            tags: [],
          },
        ],
        relationshipsResult: factionRelationships,
      });
      rerender(tree());
      await screen.findByTestId("rf__node-ent-9");

      expect(nodeTransform("ent-3")).toBe(memberBefore);
      expect(hullPath()).toBe(before);
    });

    it("leaves the remaining nodes' positions unchanged when a cluster is hidden", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();
      await user.selectOptions(
        screen.getByRole("combobox", { name: /group by/i }),
        "Faction / Affiliation",
      );

      // Wren (ent-4) is only LocatedAt the org, not a member — it stays
      // visible when the River Council cluster (Goblin + Sable) is hidden.
      const before = await vi.waitFor(() => {
        const transform = nodeTransform("ent-4");
        expect(transform).not.toBe("");
        return transform;
      });

      await user.click(
        screen.getByRole("checkbox", { name: /The River Council/ }),
      );

      expect(screen.queryByText("Goblin")).not.toBeInTheDocument();
      expect(nodeTransform("ent-4")).toBe(before);
    });

    it("leaves node positions unchanged when the inter/intra-group edge switches are toggled", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();
      await user.selectOptions(
        screen.getByRole("combobox", { name: /group by/i }),
        "Faction / Affiliation",
      );

      const before = await vi.waitFor(() => {
        const transform = nodeTransform("ent-4");
        expect(transform).not.toBe("");
        return transform;
      });

      await user.click(
        screen.getByRole("checkbox", { name: "Inter-group relationships" }),
      );
      await user.click(
        screen.getByRole("checkbox", { name: "Intra-group relationships" }),
      );

      expect(nodeTransform("ent-4")).toBe(before);
    });

    // The trickiest of the four: changing which relationship types count as
    // affiliation genuinely changes cluster membership (Wren goes from
    // outside the faction to inside it), not just what's shown — and it
    // still must not move anyone, including entities the change doesn't
    // even touch.
    it("leaves node positions unchanged when the affiliation-type checkboxes change", async () => {
      setupMocks({
        entitiesResult: factionEntities,
        relationshipsResult: factionRelationships,
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();
      await user.selectOptions(
        screen.getByRole("combobox", { name: /group by/i }),
        "Faction / Affiliation",
      );

      const [wrenBefore, thornwoodBefore] = await vi.waitFor(() => {
        const wren = nodeTransform("ent-4");
        const thornwood = nodeTransform("ent-2");
        expect(wren).not.toBe("");
        expect(thornwood).not.toBe("");
        return [wren, thornwood];
      });

      // Wren now counts as affiliated (see the grouping describe block's
      // "lets the Storyteller choose which types mean affiliation").
      await user.click(screen.getByRole("checkbox", { name: "Located at" }));

      const clustersPanel = screen.getByText("Clusters").parentElement;
      expect(
        within(clustersPanel as HTMLElement).getByText("3"),
      ).toBeInTheDocument();
      expect(nodeTransform("ent-4")).toBe(wrenBefore);
      expect(nodeTransform("ent-2")).toBe(thornwoodBefore);
    });
  });

  // Two entities can hold several relationships at once. Every built-in edge
  // type routes them along the identical curve, stacking the lines and
  // overprinting the labels into an unreadable smear ("E[ RESENTS ]Y").
  it("fans parallel relationships apart instead of stacking them", async () => {
    setupMocks({
      relationshipsResult: [
        {
          id: "rel-a",
          sourceEntityId: "ent-1",
          targetEntityId: "ent-2",
          type: "Enemy",
        },
        {
          // Reversed direction, same pair of nodes on screen.
          id: "rel-b",
          sourceEntityId: "ent-2",
          targetEntityId: "ent-1",
          type: "Resents",
        },
      ],
    });
    setupDesktopWindows();
    renderWindow();

    // Both survive as their own labelled edge rather than one overprinting
    // the other. The bow that separates them geometrically is unit-tested on
    // parallelEdgeOffsets — jsdom measures every node to the same rect, so
    // rendered coordinates here would be identical no matter what.
    expect(await screen.findByRole("button", { name: "Enemy" })).toBeVisible();
    expect(
      await screen.findByRole("button", { name: "Resents" }),
    ).toBeVisible();
  });

  // Mirrors MapCanvas's "pin colour hardening" suite. Entity.color reaches
  // `--node-color` (EntityGraphNode.tsx), which EntityGraphNode.module.css
  // hands to the `background` shorthand — and `background` accepts `url(...)`,
  // the standard CSS exfiltration sink. The server's /^#[0-9a-fA-F]{6}$/ is the
  // primary guard; safeHexColor here is the client-side half, so the sink is
  // not left depending solely on a remote check.
  describe("node colour hardening (--node-color reaches a background shorthand)", () => {
    function nodeColor(nodeId: string): string {
      const node = screen.getByTestId(`rf__node-${nodeId}`);
      const styled = node.querySelector<HTMLElement>("[style*='--node-color']");
      return styled?.style.getPropertyValue("--node-color").trim() ?? "";
    }

    it("passes a valid entity colour through to --node-color", () => {
      setupMocks({
        entitiesResult: [{ ...entities[0], color: "#ff00ff" }, entities[1]],
      });
      setupDesktopWindows();
      renderWindow();

      expect(nodeColor("ent-1")).toBe("#ff00ff");
    });

    it("falls back to the safe default rather than emitting a malformed colour", () => {
      setupMocks({
        entitiesResult: [
          // A value that slipped past the write-time regex — it must not reach
          // the custom property, where it would close `background` and open a
          // `url()` of the attacker's choosing.
          { ...entities[0], color: "red; background: url(https://evil.tld/x)" },
          { ...entities[1], color: "rgb(1,2,3)" },
        ],
      });
      setupDesktopWindows();
      renderWindow();

      expect(nodeColor("ent-1")).toBe("#3388ff");
      expect(nodeColor("ent-2")).toBe("#3388ff");
      expect(screen.getByTestId("rf__node-ent-1").innerHTML).not.toContain(
        "evil.tld",
      );
    });
  });

  it("still drops an edge whose null endpoint isn't explained by concealment", () => {
    setupMocks({
      relationshipsResult: [
        {
          id: "rel-orphan",
          sourceEntityId: "ent-1",
          // No concealedEndpoint to account for the null: this points at an
          // entity the viewer was never shown, so it stays off the graph
          // rather than advertising its type through a placeholder.
          targetEntityId: null,
          concealedEndpoint: null,
          type: "Blackmails",
        },
        ...relationships,
      ],
    });
    setupDesktopWindows();

    expect(() => renderWindow()).not.toThrow();
    expect(screen.queryByText("Blackmails")).not.toBeInTheDocument();
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });

  describe("round 28 regressions", () => {
    function nodeTransform(id: string) {
      return screen.getByTestId(`rf__node-${id}`).style.transform;
    }
    const chrome = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    const tree = () => (
      <WindowChromeContext.Provider value={chrome}>
        <MemoryRouter>
          <RelationshipGraphWindow />
        </MemoryRouter>
      </WindowChromeContext.Provider>
    );
    const location = (
      id: string,
      name: string,
      hidden: boolean,
    ): EntityMock => ({
      id,
      name,
      description: null,
      type: "LOCATION",
      category: "LOCATION",
      visibility: "PUBLIC",
      hiddenFromGraph: hidden,
      color: null,
      tags: [],
    });

    // Built as nodes while hidden, they sat at the origin and kept that spot
    // once un-hidden — two of them stacked on top of each other.
    it("gives an entity un-hidden from the graph a place of its own", async () => {
      const hidden = [
        ...entities,
        location("loc-a", "Harrow", true),
        location("loc-b", "Kingsport", true),
      ];
      setupMocks({ entitiesResult: hidden });
      setupDesktopWindows();
      const { rerender } = render(tree());
      await screen.findByTestId("rf__node-ent-1");

      setupMocks({
        entitiesResult: hidden.map((entity) => ({
          ...entity,
          hiddenFromGraph: false,
        })),
      });
      rerender(tree());
      await screen.findByTestId("rf__node-loc-a");

      const placed = new Set(
        ["loc-a", "loc-b", "ent-1", "ent-2"].map(nodeTransform),
      );
      expect(placed.size).toBe(4);
    });

    it("keeps the link between two default-hidden factions in faction mode", async () => {
      const faction = (id: string, name: string): EntityMock => ({
        id,
        name,
        description: null,
        type: "sect",
        category: "ORGANIZATION",
        visibility: "PUBLIC",
        hiddenFromGraph: true,
        color: null,
        tags: [],
      });
      const member = (id: string, name: string): EntityMock => ({
        id,
        name,
        description: null,
        type: "NPC",
        category: "CHARACTER",
        visibility: "PUBLIC",
        hiddenFromGraph: false,
        color: null,
        tags: [],
      });
      setupMocks({
        entitiesResult: [
          faction("org-a", "River Council"),
          faction("org-b", "Free Oars"),
          member("c1", "C1"),
          member("c2", "C2"),
        ],
        relationshipsResult: [
          {
            id: "r1",
            sourceEntityId: "c1",
            targetEntityId: "org-a",
            type: "MemberOf",
          },
          {
            id: "r2",
            sourceEntityId: "c2",
            targetEntityId: "org-b",
            type: "MemberOf",
          },
          {
            id: "r3",
            sourceEntityId: "org-a",
            targetEntityId: "org-b",
            type: "Enemy",
          },
        ],
      });
      setupDesktopWindows();
      render(tree());
      await screen.findByTestId("rf__node-c1");
      fireEvent.change(screen.getByLabelText("Group by"), {
        target: { value: "faction" },
      });

      expect(await screen.findByText("Enemy")).toBeInTheDocument();
    });

    // "MemberOf" (the app's suggestion) never equalled Lanternfall's "MEMBER_OF", so
    // every CHARACTER-ORGANIZATION type was ticked — enemies drawn inside the
    // cult they oppose.
    it("doesn't tick a Lanternfall enemy link as faction membership", async () => {
      setupMocks({
        entitiesResult: [
          {
            id: "org-a",
            name: "Cult",
            description: null,
            type: "sect",
            category: "ORGANIZATION",
            visibility: "PUBLIC",
            hiddenFromGraph: false,
            color: null,
            tags: [],
          },
          ...entities.slice(0, 1),
        ],
        relationshipsResult: [
          {
            id: "r1",
            sourceEntityId: "ent-1",
            targetEntityId: "org-a",
            type: "MEMBER_OF",
          },
          {
            id: "r2",
            sourceEntityId: "ent-1",
            targetEntityId: "org-a",
            type: "ENEMY_OF",
          },
        ],
      });
      setupDesktopWindows();
      render(tree());
      await screen.findByTestId("rf__node-ent-1");
      fireEvent.change(screen.getByLabelText("Group by"), {
        target: { value: "faction" },
      });

      const boxFor = (text: RegExp) =>
        screen
          .getAllByRole("checkbox")
          .find((box) => text.test(box.closest("label")?.textContent ?? "")) as
          HTMLInputElement | undefined;
      expect(boxFor(/member/i)?.checked).toBe(true);
      expect(boxFor(/enemy/i)?.checked).toBe(false);
    });

    it("doesn't list a cluster made only of entities hidden from the graph", async () => {
      setupMocks({
        entitiesResult: [
          ...entities,
          // A cluster needs two members; ITEM has two, both hidden.
          location("loc-a", "Harrow", false),
          {
            ...location("item-1", "Dagger", true),
            type: "Weapon",
            category: "ITEM",
          },
          {
            ...location("item-2", "Lantern", true),
            type: "Tool",
            category: "ITEM",
          },
        ],
      });
      setupDesktopWindows();
      render(tree());
      const user = userEvent.setup();
      await user.selectOptions(
        screen.getByRole("combobox", { name: /group by/i }),
        "Category",
      );

      const clustersPanel = screen.getByText("Clusters").parentElement!;
      expect(within(clustersPanel).getByText("LOCATION")).toBeInTheDocument();
      expect(within(clustersPanel).queryByText("ITEM")).not.toBeInTheDocument();
    });

    // A rebuild (every ENTITY ping) used to write every node back undimmed
    // while the edges stayed faded.
    it("keeps the hover highlight through a re-read", async () => {
      const withLoner = [...entities, location("loc-z", "Saltmouth", false)];
      setupMocks({ entitiesResult: withLoner });
      setupDesktopWindows();
      const { rerender } = render(tree());
      const node = await screen.findByTestId("rf__node-ent-1");
      fireEvent.mouseEnter(node);
      const dimmed = () =>
        screen
          .getByTestId("rf__node-loc-z")
          .querySelector('[class*="dimmed"]') !== null;
      await vi.waitFor(() => expect(dimmed()).toBe(true));

      setupMocks({
        entitiesResult: withLoner.map((entity) => ({ ...entity })),
      });
      rerender(tree());

      expect(dimmed()).toBe(true);
    });

    it("puts every node back where the layout says on Re-arrange", async () => {
      setupMocks();
      setupDesktopWindows();
      render(tree());
      await screen.findByTestId("rf__node-ent-1");
      const layoutCalls = vi.mocked(layoutGraph).mock.calls.length;

      fireEvent.click(screen.getByRole("button", { name: "Re-arrange" }));

      // Re-placing reuses the memoised layout rather than recomputing it.
      expect(vi.mocked(layoutGraph).mock.calls.length).toBe(layoutCalls);
      expect(screen.getByTestId("rf__node-ent-1")).toBeInTheDocument();
    });
  });

  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    setupDesktopWindows();
    const reexecute = failRefresh(RelationshipsDocument);
    renderWindow();

    expect(screen.getByText("Goblin")).toBeInTheDocument();
    expect(
      screen.getByText(/couldn't refresh the relationship graph/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });
});
