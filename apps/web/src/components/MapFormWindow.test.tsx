import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { MapFormWindow } from "./MapFormWindow";
import type { MapRow } from "./MapFormWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CreateMapDocument,
  DeleteMapDocument,
  RenameMapDocument,
  SetMapVisibilityDocument,
} from "../gql/graphql";

const queryData = vi.hoisted(() => ({
  markers: [] as { id: string; visibility: string }[],
  territories: [] as { id: string; visibility: string }[],
}));

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useMutation: vi.fn(),
    // The reveal warning reads the edited map's features. Answered from a
    // fixture keyed off the document, the way the cache answers in the app.
    useQuery: ({ query, pause }: { query: unknown; pause?: boolean }) => {
      const name = String(
        (query as { definitions?: { name?: { value?: string } }[] })
          ?.definitions?.[0]?.name?.value ?? "",
      );
      const data = pause
        ? undefined
        : name === "Markers"
          ? { markers: queryData.markers }
          : name === "Territories"
            ? { territories: queryData.territories }
            : undefined;
      return [
        { data, fetching: false, error: undefined, stale: false },
        vi.fn(),
      ];
    },
  };
});

function setupMocks({
  createMap = vi
    .fn()
    .mockResolvedValue({ data: { createMap: { id: "map-2" } } }),
  renameMap = vi
    .fn()
    .mockResolvedValue({ data: { renameMap: { id: "map-1" } } }),
  deleteMap = vi.fn().mockResolvedValue({ data: { deleteMap: true } }),
  setMapVisibility = vi.fn().mockResolvedValue({
    data: { setMapVisibility: { id: "map-1", visibility: "STORYTELLER" } },
  }),
  createFetching = false,
} = {}) {
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateMapDocument) {
      return [
        { fetching: createFetching, error: undefined, stale: false },
        createMap,
      ];
    }
    if (document === RenameMapDocument) {
      return [{ fetching: false, error: undefined, stale: false }, renameMap];
    }
    if (document === DeleteMapDocument) {
      return [{ fetching: false, error: undefined, stale: false }, deleteMap];
    }
    if (document === SetMapVisibilityDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        setMapVisibility,
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createMap, renameMap, deleteMap, setMapVisibility };
}

const existingMap: MapRow = {
  id: "map-1",
  campaignId: "camp-1",
  name: "Overworld",
};

function renderCreate(
  onSaved = vi.fn(),
  onDeleted = vi.fn(),
  onClose = vi.fn(),
) {
  render(
    <MapFormWindow
      campaignId="camp-1"
      mode={{ mode: "create" }}
      onSaved={onSaved}
      onDeleted={onDeleted}
      onClose={onClose}
    />,
  );
  return { onSaved, onDeleted, onClose };
}

function renderEdit(onSaved = vi.fn(), onDeleted = vi.fn(), onClose = vi.fn()) {
  render(
    <MapFormWindow
      campaignId="camp-1"
      mode={{ mode: "edit", item: existingMap }}
      onSaved={onSaved}
      onDeleted={onDeleted}
      onClose={onClose}
    />,
  );
  return { onSaved, onDeleted, onClose };
}

describe("MapFormWindow", () => {
  it("creates a map and calls onSaved/onClose", async () => {
    const { createMap } = setupMocks();
    const user = userEvent.setup();
    const { onSaved, onClose } = renderCreate();

    await user.type(screen.getByLabelText("Name"), "Overworld");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createMap).toHaveBeenCalledWith({
      campaignId: "camp-1",
      name: "Overworld",
      visibility: "PUBLIC",
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("creates a Storyteller-only map", async () => {
    const { createMap } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Name"), "Undercroft");
    await user.selectOptions(
      screen.getByLabelText("Visibility"),
      "STORYTELLER",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createMap).toHaveBeenCalledWith({
      campaignId: "camp-1",
      name: "Undercroft",
      visibility: "STORYTELLER",
    });
  });

  it("sends only the visibility when only the visibility changed", async () => {
    const { renameMap, setMapVisibility } = setupMocks();
    const user = userEvent.setup();
    const { onSaved } = renderEdit();

    expect(screen.getByLabelText("Visibility")).toHaveValue("PUBLIC");
    await user.selectOptions(
      screen.getByLabelText("Visibility"),
      "STORYTELLER",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(setMapVisibility).toHaveBeenCalledWith({
      id: "map-1",
      visibility: "STORYTELLER",
    });
    expect(renameMap).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("warns, when revealing a hidden map, how many features stay hidden", async () => {
    setupMocks();
    queryData.markers = [
      { id: "m1", visibility: "STORYTELLER" },
      { id: "m2", visibility: "PUBLIC" },
    ];
    queryData.territories = [{ id: "t1", visibility: "STORYTELLER" }];
    const user = userEvent.setup();
    render(
      <MapFormWindow
        campaignId="camp-1"
        mode={{
          mode: "edit",
          item: { ...existingMap, visibility: "STORYTELLER" },
        }}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByText(/will stay hidden/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Visibility"), "PUBLIC");

    expect(
      screen.getByText(
        "2 pins and territories on this map are set to Storyteller only and will stay hidden from players.",
      ),
    ).toBeInTheDocument();
    queryData.markers = [];
    queryData.territories = [];
  });

  it("does not submit an empty name", async () => {
    const { createMap } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createMap).not.toHaveBeenCalled();
  });

  it("seeds the edit form with the map's name and renames it", async () => {
    const { renameMap, setMapVisibility } = setupMocks();
    const user = userEvent.setup();
    const { onSaved, onClose } = renderEdit();

    expect(screen.getByLabelText("Name")).toHaveValue("Overworld");

    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "The Sword Coast");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(renameMap).toHaveBeenCalledWith({
      id: "map-1",
      name: "The Sword Coast",
    });
    expect(setMapVisibility).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not show a Delete control in create mode", () => {
    setupMocks();
    renderCreate();

    expect(
      screen.queryByRole("button", { name: "Delete map" }),
    ).not.toBeInTheDocument();
  });

  it("requires confirmation before deleting, and does not delete on the first click", async () => {
    const { deleteMap } = setupMocks();
    const user = userEvent.setup();
    renderEdit();

    await user.click(screen.getByRole("button", { name: "Delete map" }));

    expect(deleteMap).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Delete this map\? Its markers and territories/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Confirm delete" }),
    ).toBeInTheDocument();
  });

  it("deletes the map once the delete is confirmed, calling onDeleted/onClose", async () => {
    const { deleteMap } = setupMocks();
    const user = userEvent.setup();
    const { onDeleted, onClose, onSaved } = renderEdit();

    await user.click(screen.getByRole("button", { name: "Delete map" }));
    await user.click(screen.getByRole("button", { name: "Confirm delete" }));

    expect(deleteMap).toHaveBeenCalledWith({ id: "map-1" });
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("backs out of the delete confirmation without deleting on 'Never mind'", async () => {
    const { deleteMap } = setupMocks();
    const user = userEvent.setup();
    renderEdit();

    await user.click(screen.getByRole("button", { name: "Delete map" }));
    await user.click(screen.getByRole("button", { name: "Never mind" }));

    expect(deleteMap).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Delete map" }),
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
        <MapFormWindow
          campaignId="camp-1"
          mode={{ mode: "create" }}
          onSaved={vi.fn()}
          onDeleted={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setLoading).toHaveBeenCalledWith(true);
  });
});
