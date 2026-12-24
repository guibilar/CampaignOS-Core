import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { MarkerFormWindow } from "./MarkerFormWindow";
import type { MarkerRow } from "./MarkerFormWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import { CreateMarkerDocument, UpdateMarkerDocument } from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

function setupMocks({
  createMarker = vi
    .fn()
    .mockResolvedValue({ data: { createMarker: { id: "marker-2" } } }),
  updateMarker = vi.fn().mockResolvedValue({ data: { updateMarker: {} } }),
  createFetching = false,
  entities = [] as {
    id: string;
    name: string;
    type: string;
    category: string;
    visibility?: string;
  }[],
} = {}) {
  // EntitySelectField loads the campaign's entities for the link picker.
  vi.mocked(useQuery).mockReturnValue([
    { data: { entities }, fetching: false, stale: false },
    vi.fn(),
  ] as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateMarkerDocument) {
      return [
        { fetching: createFetching, error: undefined, stale: false },
        createMarker,
      ];
    }
    if (document === UpdateMarkerDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        updateMarker,
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createMarker, updateMarker };
}

function renderCreate(onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <MarkerFormWindow
      campaignId="camp-1"
      mapId="map-1"
      mode={{ mode: "create" }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

function renderEdit(marker: MarkerRow, onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <MarkerFormWindow
      campaignId="camp-1"
      mapId="map-1"
      mode={{ mode: "edit", item: marker }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

describe("MarkerFormWindow", () => {
  it("defaults the coordinates to 0 when create mode has no seed values", () => {
    setupMocks();
    renderCreate();

    expect(screen.getByLabelText("Latitude")).toHaveValue(0);
    expect(screen.getByLabelText("Longitude")).toHaveValue(0);
  });

  it("prefills the coordinates from create-mode seed values", () => {
    setupMocks();
    render(
      <MarkerFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mode={{ mode: "create", initial: { lat: 51.505, lng: -0.09 } }}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Latitude")).toHaveValue(51.505);
    expect(screen.getByLabelText("Longitude")).toHaveValue(-0.09);
    // Only the coordinates are seeded — the user still names the marker.
    expect(screen.getByLabelText("Name")).toHaveValue("");
  });

  it("accepts seeded pixel coordinates from a custom map image", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    render(
      <MarkerFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mode={{ mode: "create", initial: { lat: 1387.5, lng: 1902.25 } }}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText("Name"), "Watchtower");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Far outside geographic ranges — these must survive to the mutation
    // rather than being clamped or rejected.
    expect(createMarker).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        mapId: "map-1",
        name: "Watchtower",
        lat: 1387.5,
        lng: 1902.25,
        description: null,
        entityId: null,
        visibility: "PUBLIC",
      },
    });
  });

  it("creates a marker and calls onSaved/onClose", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    const { onSaved, onClose } = renderCreate();

    await user.type(screen.getByLabelText("Name"), "Old Mill");
    await user.clear(screen.getByLabelText("Latitude"));
    await user.type(screen.getByLabelText("Latitude"), "51.505");
    await user.clear(screen.getByLabelText("Longitude"));
    await user.type(screen.getByLabelText("Longitude"), "-0.09");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createMarker).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        mapId: "map-1",
        name: "Old Mill",
        lat: 51.505,
        lng: -0.09,
        description: null,
        entityId: null,
        visibility: "PUBLIC",
      },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("seeds the edit form with the marker's fields", async () => {
    const marker: MarkerRow = {
      id: "marker-1",
      name: "Old Mill",
      lat: 51.505,
      lng: -0.09,
      description: "Abandoned mill",
    };
    const { updateMarker } = setupMocks();
    const user = userEvent.setup();
    renderEdit(marker);

    expect(screen.getByLabelText("Name")).toHaveValue("Old Mill");
    expect(screen.getByLabelText("Latitude")).toHaveValue(51.505);
    expect(screen.getByLabelText("Longitude")).toHaveValue(-0.09);
    expect(screen.getByLabelText("Description")).toHaveValue("Abandoned mill");

    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "New Mill");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Only what changed: the position, description and link are left for
    // whatever else changed them meanwhile (a drag on the map).
    expect(updateMarker).toHaveBeenCalledWith({
      input: { id: "marker-1", name: "New Mill" },
    });
  });

  it("closes without saving when nothing was changed", async () => {
    const marker: MarkerRow = {
      id: "marker-1",
      name: "Old Mill",
      lat: 51.505,
      lng: -0.09,
      description: "Abandoned mill",
    };
    const { updateMarker } = setupMocks();
    const user = userEvent.setup();
    const { onClose } = renderEdit(marker);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateMarker).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a validation error instead of silently no-opping when Name is whitespace-only", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "   ");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      screen.getByText("Name is required unless a location is linked."),
    ).toBeInTheDocument();
    expect(createMarker).not.toHaveBeenCalled();
  });

  it("names an unnamed marker after the location it links to", async () => {
    const { createMarker } = setupMocks({
      entities: [
        {
          id: "entity-2",
          name: "Ashfen Village",
          type: "location",
          category: "LOCATION",
          visibility: "PUBLIC",
        },
      ],
    });
    const user = userEvent.setup();
    renderCreate();

    const picker = screen.getByLabelText("Entity");
    await user.click(picker);
    await user.type(picker, "Ashfen Village");
    await user.click(screen.getByRole("option", { name: "Ashfen Village" }));

    // The name field stays empty — picking a location is enough.
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createMarker).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        mapId: "map-1",
        name: "Ashfen Village",
        lat: 0,
        lng: 0,
        description: null,
        entityId: "entity-2",
        visibility: "PUBLIC",
      },
    });
  });

  it("defaults a marker linked to a hidden location to Storyteller only, borrowing its name", async () => {
    const { createMarker } = setupMocks({
      entities: [
        {
          id: "entity-3",
          name: "Cult Lair",
          type: "location",
          category: "LOCATION",
          visibility: "STORYTELLER",
        },
      ],
    });
    const user = userEvent.setup();
    renderCreate();

    expect(screen.getByLabelText("Visibility")).toHaveValue("PUBLIC");
    const picker = screen.getByLabelText("Entity");
    await user.click(picker);
    await user.type(picker, "Cult Lair");
    await user.click(screen.getByRole("option", { name: "Cult Lair" }));

    expect(screen.getByLabelText("Visibility")).toHaveValue("STORYTELLER");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(createMarker).toHaveBeenCalledWith({
      input: expect.objectContaining({
        name: "Cult Lair",
        entityId: "entity-3",
        visibility: "STORYTELLER",
      }),
    });
  });

  it("doesn't publish a hidden location's name on a public marker", async () => {
    const { createMarker } = setupMocks({
      entities: [
        {
          id: "entity-3",
          name: "Cult Lair",
          type: "location",
          category: "LOCATION",
          visibility: "STORYTELLER",
        },
      ],
    });
    const user = userEvent.setup();
    renderCreate();

    const picker = screen.getByLabelText("Entity");
    await user.click(picker);
    await user.type(picker, "Cult Lair");
    await user.click(screen.getByRole("option", { name: "Cult Lair" }));
    // The writer overrides the default and makes it public.
    await user.selectOptions(screen.getByLabelText("Visibility"), "PUBLIC");

    // No borrowed name on offer: the field asks for one of its own.
    const nameInput = screen.getByLabelText("Name");
    expect(nameInput).not.toHaveAttribute("placeholder", "Cult Lair");
    expect(nameInput).toBeRequired();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(createMarker).not.toHaveBeenCalled();
  });

  it("starts a marker on a Storyteller-only map as public, hidden by the map", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    render(
      <MarkerFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mapVisibility="STORYTELLER"
        mode={{ mode: "create" }}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // PUBLIC, so revealing the map later reveals the pin; the hint says it
    // is hidden for now.
    expect(screen.getByLabelText("Visibility")).toHaveValue("PUBLIC");
    expect(
      screen.getByText(/players won.t see this until the map is made public/i),
    ).toBeInTheDocument();

    // Picking Storyteller only drops the hint: revealing the map won't
    // reveal this one, so "until the map is made public" would be untrue.
    await user.selectOptions(
      screen.getByLabelText("Visibility"),
      "STORYTELLER",
    );
    expect(
      screen.queryByText(/until the map is made public/i),
    ).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "Secret door");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(createMarker).toHaveBeenCalledWith({
      input: expect.objectContaining({ visibility: "STORYTELLER" }),
    });
  });

  it("keeps a typed name in preference to the linked location's", async () => {
    const { createMarker } = setupMocks({
      entities: [
        {
          id: "entity-2",
          name: "Ashfen Village",
          type: "location",
          category: "LOCATION",
          visibility: "PUBLIC",
        },
      ],
    });
    const user = userEvent.setup();
    renderCreate();

    const picker = screen.getByLabelText("Entity");
    await user.click(picker);
    await user.type(picker, "Ashfen Village");
    await user.click(screen.getByRole("option", { name: "Ashfen Village" }));
    await user.type(
      screen.getByLabelText("Name (defaults to the location's)"),
      "The Old Mill",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createMarker).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ name: "The Old Mill" }),
      }),
    );
  });

  it("accepts coordinates well outside real-world geographic ranges (pixel space under a custom map image)", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "Throne Room");
    await user.clear(screen.getByLabelText("Latitude"));
    await user.type(screen.getByLabelText("Latitude"), "1200");
    await user.clear(screen.getByLabelText("Longitude"));
    await user.type(screen.getByLabelText("Longitude"), "900");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createMarker).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        mapId: "map-1",
        name: "Throne Room",
        lat: 1200,
        lng: 900,
        description: null,
        entityId: null,
        visibility: "PUBLIC",
      },
    });
  });

  it("calls onClose without saving when Cancel is clicked", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    const { onClose, onSaved } = renderCreate();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(createMarker).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reports loading to the window chrome while a save is in flight", () => {
    setupMocks({ createFetching: true });
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <MarkerFormWindow
          campaignId="camp-1"
          mapId="map-1"
          mode={{ mode: "create" }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setLoading).toHaveBeenCalledWith(true);
  });

  it("links the marker to the chosen entity", async () => {
    const { createMarker } = setupMocks({
      entities: [
        {
          id: "entity-1",
          name: "Riverwood",
          type: "location",
          category: "LOCATION",
        },
        {
          id: "entity-2",
          name: "Ashfen Village",
          type: "location",
          category: "LOCATION",
          visibility: "PUBLIC",
        },
      ],
    });
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "Old Mill");
    const picker = screen.getByLabelText("Entity");
    await user.click(picker);
    await user.type(picker, "Ashfen Village");
    await user.click(screen.getByRole("option", { name: "Ashfen Village" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createMarker).toHaveBeenCalledWith({
      input: expect.objectContaining({ entityId: "entity-2" }),
    });
  });

  // Picking a Combobox option fires no DOM change event, so the Form's
  // onChange never saw a relink and Escape closed it without asking.
  it("counts picking a linked entity as an unsaved change", async () => {
    setupMocks({
      entities: [
        {
          id: "entity-2",
          name: "Ashfen Village",
          type: "location",
          category: "LOCATION",
          visibility: "PUBLIC",
        },
      ],
    });
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    const user = userEvent.setup();
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <MarkerFormWindow
          campaignId="camp-1"
          mapId="map-1"
          mode={{
            mode: "edit",
            item: {
              id: "marker-1",
              name: "Old Mill",
              type: "landmark",
              lat: 0,
              lng: 0,
              entityId: null,
              description: null,
              visibility: "PUBLIC",
            } as MarkerRow,
          }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );
    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.click(screen.getByLabelText("Entity"));
    await user.click(screen.getByRole("option", { name: "Ashfen Village" }));

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  it("caps the name and description at the server's limits", () => {
    setupMocks();
    renderCreate();

    expect(screen.getByLabelText("Name")).toHaveAttribute("maxLength", "255");
    expect(screen.getByLabelText("Description")).toHaveAttribute(
      "maxLength",
      "1000",
    );
  });

  it("excludes non-LOCATION entities from the picker", async () => {
    setupMocks({
      entities: [
        {
          id: "entity-1",
          name: "Riverwood",
          type: "location",
          category: "LOCATION",
        },
        {
          id: "entity-2",
          name: "Bandit Chief",
          type: "npc",
          category: "CHARACTER",
        },
      ],
    });
    const user = userEvent.setup();
    renderCreate();

    await user.click(screen.getByLabelText("Entity"));

    expect(
      screen.getByRole("option", { name: "Riverwood" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Bandit Chief" }),
    ).not.toBeInTheDocument();
  });

  it("submits null rather than an empty string when left unlinked", async () => {
    const { createMarker } = setupMocks({
      entities: [
        {
          id: "entity-1",
          name: "Riverwood",
          type: "location",
          category: "LOCATION",
        },
      ],
    });
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "Old Mill");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // The picker's "None" option has an empty-string value; the API needs a
    // real null to mean unlinked.
    expect(createMarker).toHaveBeenCalledWith({
      input: expect.objectContaining({ entityId: null }),
    });
  });

  it("preselects the existing link when editing and can clear it", async () => {
    const { updateMarker } = setupMocks({
      entities: [
        {
          id: "entity-1",
          name: "Riverwood",
          type: "location",
          category: "LOCATION",
        },
      ],
    });
    const user = userEvent.setup();
    renderEdit({
      id: "marker-1",
      name: "Old Mill",
      lat: 1,
      lng: 2,
      entityId: "entity-1",
    });

    expect(screen.getByLabelText("Entity")).toHaveValue("Riverwood");

    const picker = screen.getByLabelText("Entity");
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: "None" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateMarker).toHaveBeenCalledWith({
      input: expect.objectContaining({ entityId: null }),
    });
  });

  it("makes a public marker Storyteller only when it is relinked to a hidden location", async () => {
    const { updateMarker } = setupMocks({
      entities: [
        {
          id: "entity-1",
          name: "Riverwood",
          type: "location",
          category: "LOCATION",
          visibility: "PUBLIC",
        },
        {
          id: "entity-2",
          name: "The Black Vault",
          type: "location",
          category: "LOCATION",
          visibility: "STORYTELLER",
        },
      ],
    });
    const user = userEvent.setup();
    renderEdit({
      id: "marker-1",
      name: "Old Mill",
      lat: 1,
      lng: 2,
      entityId: "entity-1",
      visibility: "PUBLIC",
    });

    expect(screen.getByLabelText("Visibility")).toHaveValue("PUBLIC");
    await user.click(screen.getByLabelText("Entity"));
    await user.click(screen.getByRole("option", { name: "The Black Vault" }));

    expect(screen.getByLabelText("Visibility")).toHaveValue("STORYTELLER");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateMarker).toHaveBeenCalledWith({
      input: expect.objectContaining({
        entityId: "entity-2",
        visibility: "STORYTELLER",
      }),
    });
  });
});
