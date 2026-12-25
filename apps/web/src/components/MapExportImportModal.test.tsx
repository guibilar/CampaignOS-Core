import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { useMutation, useQuery } from "urql";

import { MapExportImportModal } from "./MapExportImportModal";
import { CreateMarkerDocument, CreateTerritoryDocument } from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const markers = [
  { id: "marker-1", name: "Old Mill", lat: 1, lng: 2, description: null },
];

const territories = [
  {
    id: "territory-1",
    name: "Thornwood",
    type: "region",
    geometry: JSON.stringify({ type: "Polygon", coordinates: [] }),
    description: "A dense forest.",
  },
];

function setupMocks({
  createMarker = vi
    .fn()
    .mockResolvedValue({ data: { createMarker: { id: "new-marker" } } }),
  createTerritory = vi
    .fn()
    .mockResolvedValue({ data: { createTerritory: { id: "new-territory" } } }),
  entities = [] as { id: string; category: string }[],
} = {}) {
  vi.mocked(useQuery).mockReturnValue([
    { data: { entities }, fetching: false, stale: false },
    vi.fn(),
  ] as never);
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateMarkerDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        createMarker,
      ];
    }
    if (document === CreateTerritoryDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        createTerritory,
      ];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createMarker, createTerritory };
}

// Blob/createObjectURL/anchor-click download aren't implemented in jsdom.
let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;
let clickSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  createObjectURL = vi.fn().mockReturnValue("blob:mock-url");
  revokeObjectURL = vi.fn();
  URL.createObjectURL =
    createObjectURL as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL =
    revokeObjectURL as unknown as typeof URL.revokeObjectURL;
  clickSpy = vi.fn();
  HTMLAnchorElement.prototype.click =
    clickSpy as unknown as typeof HTMLAnchorElement.prototype.click;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderModal(
  props: Partial<Parameters<typeof MapExportImportModal>[0]> = {},
) {
  const onClose = vi.fn();
  const onImported = vi.fn();
  render(
    <MapExportImportModal
      campaignId="camp-1"
      mapId="map-1"
      campaignName="My Campaign!"
      markers={markers}
      territories={territories}
      onClose={onClose}
      onImported={onImported}
      {...props}
    />,
  );
  return { onClose, onImported };
}

describe("MapExportImportModal", () => {
  it("downloads a JSON export named after the campaign", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderModal();

    await user.click(screen.getByRole("button", { name: "Download as JSON" }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe("application/json");
    expect(clickSpy).toHaveBeenCalledTimes(1);
    // Revoked after the click has had a chance to start the download.
    await waitFor(() =>
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url"),
    );

    const text = await blob.text();
    const payload = JSON.parse(text);
    expect(payload.markers).toEqual([
      {
        name: "Old Mill",
        lat: 1,
        lng: 2,
        description: null,
        visibility: "PUBLIC",
        entityId: null,
      },
    ]);
    expect(payload.territories).toEqual([
      {
        name: "Thornwood",
        type: "region",
        geometry: { type: "Polygon", coordinates: [] },
        description: "A dense forest.",
        visibility: "PUBLIC",
        entityId: null,
      },
    ]);
  });

  it("disables the export button when there's nothing to export", () => {
    setupMocks();
    renderModal({ markers: [], territories: [] });

    expect(
      screen.getByRole("button", { name: "Download as JSON" }),
    ).toBeDisabled();
  });

  it("imports markers and territories from a valid export file", async () => {
    const { createMarker, createTerritory } = setupMocks();
    const user = userEvent.setup();
    const { onImported } = renderModal();

    const file = new File(
      [
        JSON.stringify({
          format: "campaignos.geo-map-export",
          version: 1,
          markers: [{ name: "New Marker", lat: 5, lng: 6, description: "x" }],
          territories: [
            {
              name: "New Territory",
              type: "district",
              geometry: { type: "Polygon", coordinates: [[[0, 0]]] },
              description: null,
            },
          ],
        }),
      ],
      "export.json",
      { type: "application/json" },
    );
    const input = document.querySelector('input[type="file"]');
    await user.upload(input as HTMLInputElement, file);

    expect(createMarker).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        mapId: "map-1",
        name: "New Marker",
        lat: 5,
        lng: 6,
        description: "x",
        // An older file carries no visibility and imports public.
        visibility: "PUBLIC",
        entityId: null,
      },
    });
    expect(createTerritory).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        mapId: "map-1",
        name: "New Territory",
        type: "district",
        geometry: JSON.stringify({ type: "Polygon", coordinates: [[[0, 0]]] }),
        description: null,
        visibility: "PUBLIC",
        entityId: null,
      },
    });
    expect(
      await screen.findByText("Imported 1 marker and 1 territory."),
    ).toBeInTheDocument();
    expect(onImported).toHaveBeenCalled();
  });

  it("round-trips Storyteller-only features, and imports an unknown visibility hidden", async () => {
    const { createMarker, createTerritory } = setupMocks();
    const user = userEvent.setup();
    renderModal();

    const file = new File(
      [
        JSON.stringify({
          format: "campaignos.geo-map-export",
          version: 1,
          markers: [
            {
              name: "Cache",
              lat: 1,
              lng: 1,
              description: null,
              visibility: "STORYTELLER",
              entityId: null,
            },
          ],
          territories: [
            {
              name: "Lair",
              type: "region",
              geometry: { type: "Polygon", coordinates: [[[0, 0]]] },
              description: null,
              visibility: "SOMETHING_NEWER",
            },
          ],
        }),
      ],
      "export.json",
      { type: "application/json" },
    );
    const input = document.querySelector('input[type="file"]');
    await user.upload(input as HTMLInputElement, file);

    expect(createMarker).toHaveBeenCalledWith({
      input: expect.objectContaining({ visibility: "STORYTELLER" }),
    });
    expect(createTerritory).toHaveBeenCalledWith({
      input: expect.objectContaining({ visibility: "STORYTELLER" }),
    });
  });

  it("shows an error for a file that isn't valid JSON", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderModal();

    const file = new File(["not json"], "export.json", {
      type: "application/json",
    });
    const input = document.querySelector('input[type="file"]');
    await user.upload(input as HTMLInputElement, file);

    expect(
      await screen.findByText("That file isn't valid JSON."),
    ).toBeInTheDocument();
  });

  it("shows an error for a well-formed JSON file with no usable markers or territories", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderModal();

    const file = new File(
      [JSON.stringify({ markers: [], territories: [] })],
      "export.json",
      {
        type: "application/json",
      },
    );
    const input = document.querySelector('input[type="file"]');
    await user.upload(input as HTMLInputElement, file);

    expect(
      await screen.findByText(
        "That file doesn't contain any readable markers or territories.",
      ),
    ).toBeInTheDocument();
  });

  // Number(null) is 0, so a marker missing a coordinate used to land at 0,0.
  it("drops a marker whose coordinates are not numbers", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    renderModal();

    const file = new File(
      [
        JSON.stringify({
          markers: [
            { name: "No lat", lat: null, lng: 6 },
            { name: "Blank lng", lat: 5, lng: "" },
            { name: "Kept", lat: 5, lng: 6 },
          ],
          territories: [],
        }),
      ],
      "export.json",
      { type: "application/json" },
    );
    const input = document.querySelector('input[type="file"]');
    await user.upload(input as HTMLInputElement, file);

    expect(await screen.findByText(/Imported 1 marker/)).toBeInTheDocument();
    expect(createMarker).toHaveBeenCalledTimes(1);
    expect(createMarker).toHaveBeenCalledWith({
      input: expect.objectContaining({ name: "Kept" }),
    });
  });

  it("counts failed creations without aborting the rest of the import", async () => {
    setupMocks({
      createMarker: vi
        .fn()
        .mockResolvedValueOnce({ data: undefined })
        .mockResolvedValueOnce({ data: { createMarker: { id: "m2" } } }),
    });
    const user = userEvent.setup();
    renderModal();

    const file = new File(
      [
        JSON.stringify({
          markers: [
            { name: "Bad", lat: 1, lng: 1 },
            { name: "Good", lat: 2, lng: 2 },
          ],
        }),
      ],
      "export.json",
      { type: "application/json" },
    );
    const input = document.querySelector('input[type="file"]');
    await user.upload(input as HTMLInputElement, file);

    expect(
      await screen.findByText(
        "Imported 1 marker and 0 territories. 1 item failed to import.",
      ),
    ).toBeInTheDocument();
  });

  it("names the download after the campaign and the map", async () => {
    setupMocks();
    const user = userEvent.setup();
    let downloaded = "";
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      downloaded = this.download;
    };
    renderModal({ mapName: "Harrow / Old Town" });

    await user.click(screen.getByRole("button", { name: "Download as JSON" }));

    expect(downloaded).toBe("my-campaign-harrow-old-town.json");
  });

  function importFile(content: unknown) {
    return new File([JSON.stringify(content)], "export.json", {
      type: "application/json",
    });
  }

  it("reports rows it had to skip, alongside what it imported", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderModal();

    const input = document.querySelector('input[type="file"]');
    await user.upload(
      input as HTMLInputElement,
      importFile({
        markers: [
          { name: "Kept", lat: 5, lng: 6 },
          { name: "No lat", lat: null, lng: 6 },
          "not a row",
        ],
        territories: [{ name: "No shape", type: "region", geometry: 7 }],
      }),
    );

    expect(
      await screen.findByText(
        "Imported 1 marker and 0 territories. 3 items in the file couldn't be read and were skipped.",
      ),
    ).toBeInTheDocument();
  });

  it("accepts a territory whose geometry is a JSON string, as the API returns it", async () => {
    const { createTerritory } = setupMocks();
    const user = userEvent.setup();
    renderModal();
    const geometry = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    };

    const input = document.querySelector('input[type="file"]');
    await user.upload(
      input as HTMLInputElement,
      importFile({
        territories: [
          { name: "Ridge", type: "region", geometry: JSON.stringify(geometry) },
        ],
      }),
    );

    expect(
      await screen.findByText("Imported 0 markers and 1 territory."),
    ).toBeInTheDocument();
    expect(createTerritory).toHaveBeenCalledWith({
      input: expect.objectContaining({ geometry: JSON.stringify(geometry) }),
    });
  });

  it("refuses a file in another format", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    renderModal();

    const input = document.querySelector('input[type="file"]');
    await user.upload(
      input as HTMLInputElement,
      importFile({
        format: "something.else",
        markers: [{ name: "A", lat: 1, lng: 1 }],
      }),
    );

    expect(
      await screen.findByText("That file isn't a CampaignOS map export."),
    ).toBeInTheDocument();
    expect(createMarker).not.toHaveBeenCalled();
  });

  it("refuses an export from a newer version", async () => {
    const { createMarker } = setupMocks();
    const user = userEvent.setup();
    renderModal();

    const input = document.querySelector('input[type="file"]');
    await user.upload(
      input as HTMLInputElement,
      importFile({
        format: "campaignos.geo-map-export",
        version: 2,
        markers: [{ name: "A", lat: 1, lng: 1 }],
      }),
    );

    expect(
      await screen.findByText(/comes from a newer version/),
    ).toBeInTheDocument();
    expect(createMarker).not.toHaveBeenCalled();
  });

  it("stops creating rows once the modal is closed mid-import", async () => {
    let release: (value: unknown) => void = () => {};
    const createMarker = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      )
      .mockResolvedValue({ data: { createMarker: { id: "m" } } });
    setupMocks({ createMarker });
    const user = userEvent.setup();
    const onClose = vi.fn();
    const view = render(
      <MapExportImportModal
        campaignId="camp-1"
        mapId="map-1"
        campaignName="C"
        markers={markers}
        territories={territories}
        onClose={onClose}
        onImported={vi.fn()}
      />,
    );

    const input = document.querySelector('input[type="file"]');
    await user.upload(
      input as HTMLInputElement,
      importFile({
        markers: [
          { name: "One", lat: 1, lng: 1 },
          { name: "Two", lat: 2, lng: 2 },
          { name: "Three", lat: 3, lng: 3 },
        ],
      }),
    );
    await waitFor(() => expect(createMarker).toHaveBeenCalledTimes(1));

    view.unmount();
    release({ data: { createMarker: { id: "m1" } } });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(createMarker).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when Close is clicked", async () => {
    setupMocks();
    const user = userEvent.setup();
    const { onClose } = renderModal();

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalled();
  });

  describe("entity links", () => {
    const linked = {
      markers: [{ ...markers[0], entityId: "loc-1" }],
      territories: [{ ...territories[0], entityId: "org-1" }],
    };

    async function exportAndImport(
      entities: { id: string; category: string }[],
    ) {
      const mocks = setupMocks({ entities });
      const user = userEvent.setup();
      renderModal(linked);
      await user.click(
        screen.getByRole("button", { name: "Download as JSON" }),
      );
      const blob = createObjectURL.mock.calls[0][0] as Blob;
      await user.upload(
        document.querySelector('input[type="file"]') as HTMLInputElement,
        new File([await blob.text()], "export.json", {
          type: "application/json",
        }),
      );
      await screen.findByText(/Imported 1 marker and 1 territory/);
      return mocks;
    }

    it("survive an export and import within the campaign", async () => {
      const { createMarker, createTerritory } = await exportAndImport([
        { id: "loc-1", category: "LOCATION" },
        { id: "org-1", category: "ORGANIZATION" },
      ]);

      expect(createMarker.mock.calls[0][0].input.entityId).toBe("loc-1");
      expect(createTerritory.mock.calls[0][0].input.entityId).toBe("org-1");
      expect(screen.queryByText(/entity link,/)).not.toBeInTheDocument();
    });

    it("are dropped, and reported, when the entity isn't in the campaign", async () => {
      const { createMarker, createTerritory } = await exportAndImport([
        // No longer a category a marker may link to.
        { id: "loc-1", category: "ORGANIZATION" },
      ]);

      expect(createMarker.mock.calls[0][0].input.entityId).toBeNull();
      expect(createTerritory.mock.calls[0][0].input.entityId).toBeNull();
      expect(
        screen.getByText(/2 items lost their entity link/),
      ).toBeInTheDocument();
    });
  });
});
