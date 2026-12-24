import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { TerritoryFormWindow } from "./TerritoryFormWindow";
import type { TerritoryRow } from "./TerritoryFormWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CreateTerritoryDocument,
  DeleteTerritoryDocument,
  UpdateTerritoryDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const geometry = JSON.stringify({
  type: "Polygon",
  coordinates: [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ],
  ],
});

function setupMocks({
  createTerritory = vi
    .fn()
    .mockResolvedValue({ data: { createTerritory: { id: "territory-2" } } }),
  updateTerritory = vi
    .fn()
    .mockResolvedValue({ data: { updateTerritory: {} } }),
  deleteTerritory = vi
    .fn()
    .mockResolvedValue({ data: { deleteTerritory: true } }),
  createFetching = false,
} = {}) {
  // EntitySelectField loads the campaign's entities for the link picker.
  vi.mocked(useQuery).mockReturnValue([
    { data: { entities: [] }, fetching: false, stale: false },
    vi.fn(),
  ] as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateTerritoryDocument) {
      return [
        { fetching: createFetching, error: undefined, stale: false },
        createTerritory,
      ];
    }
    if (document === UpdateTerritoryDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        updateTerritory,
      ];
    }
    if (document === DeleteTerritoryDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        deleteTerritory,
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createTerritory, updateTerritory, deleteTerritory };
}

function renderCreate(onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <TerritoryFormWindow
      campaignId="camp-1"
      mapId="map-1"
      mode={{ mode: "create" }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

function renderEdit(
  territory: TerritoryRow,
  onSaved = vi.fn(),
  onClose = vi.fn(),
) {
  render(
    <TerritoryFormWindow
      campaignId="camp-1"
      mapId="map-1"
      mode={{ mode: "edit", item: territory }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

describe("TerritoryFormWindow", () => {
  it("collapses the geometry field by default but keeps it submittable", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    const details = document.querySelector("details");
    expect(details).toBeTruthy();
    expect(details).not.toHaveAttribute("open");

    // Collapsed is presentational only — the textarea is still in the form,
    // so the default geometry still submits without the user opening it.
    await user.type(screen.getByLabelText("Name"), "Thornwood");
    await user.type(screen.getByLabelText("Type"), "region");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createTerritory).toHaveBeenCalledWith({
      input: expect.objectContaining({ name: "Thornwood", type: "region" }),
    });
  });

  it("prefills the geometry from create-mode seed values", () => {
    setupMocks();
    const drawn = JSON.stringify(
      {
        type: "Polygon",
        coordinates: [
          [
            [2, 1],
            [4, 1],
            [4, 3],
            [2, 1],
          ],
        ],
      },
      null,
      2,
    );
    render(
      <TerritoryFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mode={{ mode: "create", initial: { geometry: drawn } }}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // The drawn ring replaces the placeholder unit square, and stays
    // editable as the manual escape hatch.
    expect(screen.getByLabelText("Geometry (GeoJSON)")).toHaveValue(drawn);
    expect(screen.getByLabelText("Name")).toHaveValue("");
  });

  it("creates a territory and calls onSaved/onClose", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    const { onSaved, onClose } = renderCreate();

    await user.type(screen.getByLabelText("Name"), "Thornwood");
    await user.type(screen.getByLabelText("Type"), "region");
    fireEvent.change(screen.getByLabelText("Geometry (GeoJSON)"), {
      target: { value: geometry },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createTerritory).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        mapId: "map-1",
        name: "Thornwood",
        type: "region",
        geometry,
        description: null,
        entityId: null,
        visibility: "PUBLIC",
      },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("starts a territory on a Storyteller-only map as public, hidden by the map", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    render(
      <TerritoryFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mapVisibility="STORYTELLER"
        mode={{ mode: "create" }}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Visibility")).toHaveValue("PUBLIC");
    await user.type(screen.getByLabelText("Name"), "Sewers");
    await user.type(screen.getByLabelText("Type"), "district");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(createTerritory).toHaveBeenCalledWith({
      input: expect.objectContaining({ visibility: "PUBLIC" }),
    });
  });

  it("sends only a changed visibility on edit", async () => {
    const { updateTerritory } = setupMocks();
    const user = userEvent.setup();
    renderEdit({
      id: "territory-9",
      name: "Sewers",
      type: "district",
      geometry,
      description: null,
      visibility: "STORYTELLER",
    });

    expect(screen.getByLabelText("Visibility")).toHaveValue("STORYTELLER");
    await user.selectOptions(screen.getByLabelText("Visibility"), "PUBLIC");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateTerritory).toHaveBeenCalledWith({
      input: { id: "territory-9", visibility: "PUBLIC" },
    });
  });

  it("rejects malformed geometry JSON without submitting", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "Thornwood");
    await user.type(screen.getByLabelText("Type"), "region");
    fireEvent.change(screen.getByLabelText("Geometry (GeoJSON)"), {
      target: { value: "{not-json" },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      screen.getByText("Geometry must be valid JSON."),
    ).toBeInTheDocument();
    expect(createTerritory).not.toHaveBeenCalled();
  });

  it("rejects a shape the map can't draw without submitting", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "Thornwood");
    await user.type(screen.getByLabelText("Type"), "region");
    // Valid JSON, one bracket level short — this used to save and then
    // crash the Maps window for everyone on the map.
    fireEvent.change(screen.getByLabelText("Geometry (GeoJSON)"), {
      target: {
        value: JSON.stringify({
          type: "Polygon",
          coordinates: [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        }),
      },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      screen.getByText(/The map can't draw this shape/),
    ).toBeInTheDocument();
    expect(createTerritory).not.toHaveBeenCalled();
  });

  it("shows a validation error instead of silently no-opping when Name is whitespace-only", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "   ");
    await user.type(screen.getByLabelText("Type"), "region");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByText("Name is required.")).toBeInTheDocument();
    expect(createTerritory).not.toHaveBeenCalled();
  });

  it("shows a validation error instead of silently no-opping when Type is whitespace-only", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "Thornwood");
    await user.type(screen.getByLabelText("Type"), "   ");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByText("Type is required.")).toBeInTheDocument();
    expect(createTerritory).not.toHaveBeenCalled();
  });

  it("seeds the edit form with the territory's fields and deletes it", async () => {
    const territory: TerritoryRow = {
      id: "territory-1",
      name: "Thornwood",
      type: "region",
      geometry,
      description: "The forest north of the river.",
    };
    const { updateTerritory, deleteTerritory } = setupMocks();
    const user = userEvent.setup();
    const { onSaved, onClose } = renderEdit(territory);

    expect(screen.getByLabelText("Name")).toHaveValue("Thornwood");
    expect(screen.getByLabelText("Type")).toHaveValue("region");
    expect(screen.getByLabelText("Geometry (GeoJSON)")).toHaveValue(geometry);

    await user.click(screen.getByRole("button", { name: "Delete" }));
    // One click only arms it: a territory used to go on a single misclick.
    expect(deleteTerritory).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm delete" }));

    expect(deleteTerritory).toHaveBeenCalledWith({ id: "territory-1" });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(updateTerritory).not.toHaveBeenCalled();
  });

  it("sends only the fields that changed on an edit", async () => {
    const territory: TerritoryRow = {
      id: "territory-1",
      name: "Thornwood",
      type: "region",
      geometry,
      description: "The forest north of the river.",
    };
    const { updateTerritory } = setupMocks();
    const user = userEvent.setup();
    renderEdit(territory);

    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Thornwood Deep");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // The geometry isn't sent back: a reshape saved from the map while this
    // form was open would otherwise be reverted.
    expect(updateTerritory).toHaveBeenCalledWith({
      input: { id: "territory-1", name: "Thornwood Deep" },
    });
  });

  it("rejects a self-crossing shape typed into the geometry", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "Bowtie");
    await user.type(screen.getByLabelText("Type"), "region");
    fireEvent.change(screen.getByLabelText("Geometry (GeoJSON)"), {
      target: {
        value: JSON.stringify({
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [2, 2],
              [2, 0],
              [0, 2],
              [0, 0],
            ],
          ],
        }),
      },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByText(/a ring can't cross itself/)).toBeInTheDocument();
    expect(createTerritory).not.toHaveBeenCalled();
  });

  it("calls onClose without saving when Cancel is clicked", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    const { onClose, onSaved } = renderCreate();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(createTerritory).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not show a Delete button in create mode", () => {
    setupMocks();
    renderCreate();

    expect(
      screen.queryByRole("button", { name: "Delete" }),
    ).not.toBeInTheDocument();
  });

  it("offers a second entry point into the shape editor when onEditShape is wired", async () => {
    const territory: TerritoryRow = {
      id: "territory-1",
      name: "Thornwood",
      type: "region",
      geometry,
      description: null,
    };
    setupMocks();
    const user = userEvent.setup();
    const onEditShape = vi.fn();
    const onClose = vi.fn();
    render(
      <TerritoryFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mode={{ mode: "edit", item: territory }}
        onSaved={vi.fn()}
        onClose={onClose}
        onEditShape={onEditShape}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit shape on map" }));

    expect(onEditShape).toHaveBeenCalledWith(territory);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("hides the shape-editor entry point without onEditShape wired", () => {
    setupMocks();
    renderEdit({
      id: "territory-1",
      name: "Thornwood",
      type: "region",
      geometry,
      description: null,
    });

    expect(
      screen.queryByRole("button", { name: "Edit shape on map" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer the shape-editor entry point in create mode", () => {
    setupMocks();
    renderCreate();

    expect(
      screen.queryByRole("button", { name: "Edit shape on map" }),
    ).not.toBeInTheDocument();
  });

  it("disables the shape-editor entry point for geometry the visual editor can't handle", async () => {
    const multiPolygon = JSON.stringify({
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
        [
          [
            [2, 2],
            [3, 2],
            [3, 3],
            [2, 2],
          ],
        ],
      ],
    });
    setupMocks();
    render(
      <TerritoryFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mode={{
          mode: "edit",
          item: {
            id: "territory-1",
            name: "Thornwood",
            type: "region",
            geometry: multiPolygon,
            description: null,
          },
        }}
        onSaved={vi.fn()}
        onClose={vi.fn()}
        onEditShape={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Edit shape on map" }),
    ).toBeDisabled();
  });

  // The editor is handed the saved row, so a hand-edit to the textarea must
  // not open it on a stored shape it cannot handle.
  it("gates the shape editor on the saved geometry, not a hand-edit", async () => {
    const multiPolygon = JSON.stringify({
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
        [
          [
            [2, 2],
            [3, 2],
            [3, 3],
            [2, 2],
          ],
        ],
      ],
    });
    setupMocks();
    render(
      <TerritoryFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mode={{
          mode: "edit",
          item: {
            id: "territory-1",
            name: "Thornwood",
            type: "region",
            geometry: multiPolygon,
            description: null,
          },
        }}
        onSaved={vi.fn()}
        onClose={vi.fn()}
        onEditShape={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Geometry (GeoJSON)"), {
      target: { value: geometry },
    });

    expect(
      screen.getByRole("button", { name: "Edit shape on map" }),
    ).toBeDisabled();
  });

  // Leaving for the editor closes the form, which used to drop a rename made
  // just before without a word.
  it("asks for a save before leaving unsaved edits for the shape editor", async () => {
    const territory: TerritoryRow = {
      id: "territory-1",
      name: "Thornwood",
      type: "region",
      geometry,
      description: null,
    };
    setupMocks();
    const user = userEvent.setup();
    const onEditShape = vi.fn();
    const onClose = vi.fn();
    render(
      <TerritoryFormWindow
        campaignId="camp-1"
        mapId="map-1"
        mode={{ mode: "edit", item: territory }}
        onSaved={vi.fn()}
        onClose={onClose}
        onEditShape={onEditShape}
      />,
    );

    await user.type(screen.getByLabelText("Name"), " Deep");
    await user.click(screen.getByRole("button", { name: "Edit shape on map" }));

    expect(onEditShape).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByText("Save your changes before editing the shape."),
    ).toBeInTheDocument();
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
        <TerritoryFormWindow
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
});
