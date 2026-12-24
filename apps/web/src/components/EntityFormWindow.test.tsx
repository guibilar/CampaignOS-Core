import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { EntityFormWindow } from "./EntityFormWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TYPE_LENGTH,
} from "../lib/fieldLimits";
import { CampaignDocument, CreateEntityDocument } from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const members = [
  {
    userId: "user-1",
    role: "PLAYER",
    user: { id: "user-1", displayName: "player" },
  },
  {
    userId: "user-2",
    role: "OWNER",
    user: { id: "user-2", displayName: "owner" },
  },
];

// The mutation's full selection set — it is handed straight to onCreated as
// the EntitySummary the caller opens a window from, so a bare {} would no
// longer be a realistic stand-in.
const CREATED_ENTITY = {
  id: "ent-1",
  name: "Tobin Reed",
  type: "Ranger",
  category: "CHARACTER",
  description: null,
  image: null,
  color: null,
  visibility: "PUBLIC",
  hiddenFromGraph: false,
  isPlayerCharacter: false,
  ownerUserId: null,
  tags: [],
};

function setupMocks({
  createEntity = vi
    .fn()
    .mockResolvedValue({ data: { createEntity: CREATED_ENTITY } }),
  fetching = false,
  // Matches the real LANTERN plugin's manifest id by default, so the
  // "Wayfarer" datalist suggestion — now scoped to the campaign's own
  // declared system — stays available in tests that predate the
  // campaign-system gate. Override to test the gate itself.
  systemId = "lanternfall" as string | null,
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === CampaignDocument) {
      return [
        {
          data: { campaign: { id: "camp-1", members, systemId } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateEntityDocument) {
      return [{ fetching, error: undefined, stale: false }, createEntity];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createEntity };
}

function renderWindow(onCreated = vi.fn(), onClose = vi.fn()) {
  render(
    <EntityFormWindow
      campaignId="camp-1"
      onCreated={onCreated}
      onClose={onClose}
    />,
  );
  return { onCreated, onClose };
}

// The Type field's own datalist, reached through its `list` attribute — the
// id is per instance now, so it can't be spelled out here.
function typeSuggestion(value: string): Element | null {
  const listId = screen.getByLabelText("Type").getAttribute("list");
  const datalist = listId ? document.getElementById(listId) : null;
  return datalist?.querySelector(`option[value="${value}"]`) ?? null;
}

describe("EntityFormWindow", () => {
  it("creates an entity and hands it to onCreated", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    const { onCreated, onClose } = renderWindow();

    await user.type(screen.getByLabelText("Name"), "Tobin Reed");
    await user.type(screen.getByLabelText("Type"), "Ranger");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createEntity).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        type: "Ranger",
        category: "CHARACTER",
        name: "Tobin Reed",
        description: null,
        visibility: "PUBLIC",
        isPlayerCharacter: false,
        color: null,
      },
    });
    // The whole entity, not a bare notification: the caller opens its window
    // straight from this, without a second round trip for what the mutation
    // already returned.
    expect(onCreated).toHaveBeenCalledWith(CREATED_ENTITY);
    // Closing on success is the caller's job now — only it knows the window
    // this form lives in, and it has to close that before opening the entity.
    expect(onClose).not.toHaveBeenCalled();
  });

  it("submits isPlayerCharacter when checked on a CHARACTER entity", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Name"), "Tobin Reed");
    await user.type(screen.getByLabelText("Type"), "Ranger");
    await user.click(screen.getByLabelText("Player Character"));
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createEntity).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        type: "Ranger",
        category: "CHARACTER",
        name: "Tobin Reed",
        description: null,
        visibility: "PUBLIC",
        isPlayerCharacter: true,
        color: null,
      },
    });
  });

  it("hides the Owner field until Player Character is checked", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderWindow();

    expect(screen.queryByLabelText("Owner")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Player Character"));

    expect(screen.getByLabelText("Owner")).toBeInTheDocument();
  });

  it("offers only players as a Player Character's owner", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByLabelText("Player Character"));
    const options = Array.from(
      (screen.getByLabelText("Owner") as HTMLSelectElement).options,
    ).map((option) => option.textContent);

    expect(options).toEqual(["Unassigned", "player"]);
  });

  it("says why a whitespace-only name or type isn't created", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Name"), "   ");
    await user.type(screen.getByLabelText("Type"), "  ");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createEntity).not.toHaveBeenCalled();
    expect(screen.getByText("Name cannot be empty.")).toBeInTheDocument();
    expect(screen.getByText("Type cannot be empty.")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "Tobin");
    expect(screen.queryByText("Name cannot be empty.")).toBeNull();
  });

  it("submits the selected Owner for a Player Character", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Name"), "Tobin Reed");
    await user.type(screen.getByLabelText("Type"), "Ranger");
    await user.click(screen.getByLabelText("Player Character"));
    await user.selectOptions(screen.getByLabelText("Owner"), "user-1");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createEntity).toHaveBeenCalledWith({
      input: expect.objectContaining({
        isPlayerCharacter: true,
        ownerUserId: "user-1",
      }),
    });
  });

  it("unchecking Player Character clears the selected Owner from submission", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Name"), "Tobin Reed");
    await user.type(screen.getByLabelText("Type"), "Ranger");
    await user.click(screen.getByLabelText("Player Character"));
    await user.selectOptions(screen.getByLabelText("Owner"), "user-1");
    await user.click(screen.getByLabelText("Player Character"));
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createEntity).toHaveBeenCalledWith({
      input: expect.objectContaining({
        isPlayerCharacter: false,
        ownerUserId: undefined,
      }),
    });
  });

  it("hides the Player Character checkbox for non-CHARACTER categories", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("radio", { name: "Location" }));

    expect(screen.queryByLabelText("Player Character")).not.toBeInTheDocument();
  });

  it("marks the chosen category and submits it", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    expect(screen.getByRole("radio", { name: "Character" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Organization" }));
    await user.type(screen.getByLabelText("Name"), "The Cabal");
    await user.type(screen.getByLabelText("Type"), "Guild");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(screen.getByRole("radio", { name: "Organization" })).toBeChecked();
    expect(createEntity).toHaveBeenCalledWith({
      input: expect.objectContaining({ category: "ORGANIZATION" }),
    });
  });

  it("hides the Map Color field for a non-map-linkable category", () => {
    renderWindow();

    expect(screen.queryByLabelText("Map Color")).not.toBeInTheDocument();
  });

  it("shows and submits a Map Color for a LOCATION entity", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("radio", { name: "Location" }));
    await user.type(screen.getByLabelText("Name"), "Thornwood");
    await user.type(screen.getByLabelText("Type"), "Forest");
    fireEvent.change(screen.getByLabelText("Map Color"), {
      target: { value: "#4287f5" },
    });
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createEntity).toHaveBeenCalledWith({
      input: expect.objectContaining({
        category: "LOCATION",
        color: "#4287f5",
      }),
    });
  });

  // The picker shows blue before it is touched; saving nothing left the pin
  // on its hash-of-type colour while the form had promised blue.
  it("saves the Map Color the picker shows when it was never touched", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("radio", { name: "Location" }));
    await user.type(screen.getByLabelText("Name"), "Thornwood");
    await user.type(screen.getByLabelText("Type"), "Forest");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(screen.getByLabelText("Map Color")).toHaveValue("#3388ff");
    expect(createEntity).toHaveBeenCalledWith({
      input: expect.objectContaining({
        category: "LOCATION",
        color: "#3388ff",
      }),
    });
  });

  it("clears a set Map Color when the category moves away from LOCATION/ORGANIZATION", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("radio", { name: "Location" }));
    fireEvent.change(screen.getByLabelText("Map Color"), {
      target: { value: "#4287f5" },
    });
    await user.click(screen.getByRole("radio", { name: "Item" }));
    await user.type(screen.getByLabelText("Name"), "Amulet");
    await user.type(screen.getByLabelText("Type"), "Relic");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createEntity).toHaveBeenCalledWith({
      input: expect.objectContaining({ category: "ITEM", color: null }),
    });
  });

  it("does not submit without a name or type", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    const form = screen
      .getByRole("button", { name: "Create" })
      .closest("form")!;
    // required fields block native submission via userEvent.click too, but
    // guard explicitly since the handler also checks name/type itself.
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(form).toBeInTheDocument();
    expect(createEntity).not.toHaveBeenCalled();
  });

  // The campaign's system decides which createOnly fields the form asks for;
  // submitting before it loads would skip a question that can't be asked
  // again later.
  it("keeps Create disabled until the campaign has loaded", async () => {
    const { createEntity } = setupMocks();
    vi.mocked(useQuery).mockImplementation((() => [
      { data: undefined, fetching: true, stale: false },
      vi.fn(),
    ]) as never);
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Name"), "Marla");
    await user.type(screen.getByLabelText("Type"), "NPC");
    const create = screen.getByRole("button", { name: "Create" });

    expect(create).toBeDisabled();
    await user.click(create);
    expect(createEntity).not.toHaveBeenCalled();
  });

  it("calls onClose without creating when Cancel is clicked", async () => {
    const { createEntity } = setupMocks();
    const user = userEvent.setup();
    const { onClose, onCreated } = renderWindow();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(createEntity).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("suggests known plugin entity types matching the selected category (CHARACTER default)", () => {
    setupMocks();
    renderWindow();

    expect(typeSuggestion("Lantern Wayfarer")).not.toBeNull();
    expect(typeSuggestion("Lantern NPC")).not.toBeNull();
  });

  // The reported leak this whole gate exists to close: the datalist used to
  // suggest "Wayfarer" in every campaign regardless of its declared
  // system, which is exactly how a LANTERN-only type ended up creatable in a
  // non-LANTERN campaign.
  it("does not suggest Wayfarer or NPC when the campaign has no declared system", () => {
    setupMocks({ systemId: null });
    renderWindow();

    expect(typeSuggestion("Lantern Wayfarer")).toBeNull();
    expect(typeSuggestion("Lantern NPC")).toBeNull();
  });

  it("does not suggest Wayfarer when the campaign declares a different system", () => {
    setupMocks({ systemId: "other-system" });
    renderWindow();

    expect(typeSuggestion("Lantern Wayfarer")).toBeNull();
  });

  it("stops suggesting Wayfarer and NPC once the category moves away from CHARACTER", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("radio", { name: "Location" }));

    expect(typeSuggestion("Lantern Wayfarer")).toBeNull();
    expect(typeSuggestion("Lantern NPC")).toBeNull();
  });

  // The datalist above is invisible until someone starts typing, and renders
  // differently in every browser — these are the same suggestions as buttons.
  it("fills the Type field from a suggestion chip", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Lantern Wayfarer" }));

    expect(screen.getByLabelText("Type")).toHaveValue("Lantern Wayfarer");
    expect(
      screen.getByRole("button", { name: "Lantern Wayfarer" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("caps Name, Type and Description at the shared field limits", () => {
    setupMocks();
    renderWindow();

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "maxLength",
      String(MAX_NAME_LENGTH),
    );
    expect(screen.getByLabelText("Type")).toHaveAttribute(
      "maxLength",
      String(MAX_TYPE_LENGTH),
    );
    expect(screen.getByLabelText("Description")).toHaveAttribute(
      "maxLength",
      String(MAX_DESCRIPTION_LENGTH),
    );
  });

  it("reports a typed draft to the window chrome so closing can be guarded", async () => {
    setupMocks();
    const user = userEvent.setup();
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <EntityFormWindow
          campaignId="camp-1"
          onCreated={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.type(screen.getByLabelText("Name"), "L");

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  // Clicking past a preselected dropdown is not a draft worth nagging about —
  // only the freeform fields count as unsaved work.
  it("does not report a draft for merely picking a category", async () => {
    setupMocks();
    const user = userEvent.setup();
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <EntityFormWindow
          campaignId="camp-1"
          onCreated={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    await user.click(screen.getByRole("radio", { name: "Item" }));

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);
  });

  it("reports loading to the window chrome while a save is in flight", () => {
    setupMocks({ fetching: true });
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <EntityFormWindow
          campaignId="camp-1"
          onCreated={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setLoading).toHaveBeenCalledWith(true);
  });

  // A plugin marks a field createOnly when it can only be answered here (see
  // EntityFieldSchema); Lanternfall's NPC Common/Monster split is the one in the tree.
  // Core never names the type or the field — it renders whatever the matched
  // extension declares.
  describe("create-only plugin fields", () => {
    it("offers the field once the type matches an extension that declares one", async () => {
      setupMocks();
      const user = userEvent.setup();
      renderWindow();

      expect(screen.queryByLabelText("Beast")).not.toBeInTheDocument();

      await user.type(screen.getByLabelText("Type"), "Lantern NPC");

      expect(screen.getByLabelText("Beast")).toBeInTheDocument();
    });

    it("offers nothing for a type whose extension declares no create-only field", async () => {
      setupMocks();
      const user = userEvent.setup();
      renderWindow();

      await user.type(screen.getByLabelText("Type"), "Lantern Wayfarer");

      expect(screen.queryByLabelText("Beast")).not.toBeInTheDocument();
    });

    it("offers nothing for a freeform type no plugin registered", async () => {
      setupMocks();
      const user = userEvent.setup();
      renderWindow();

      await user.type(screen.getByLabelText("Type"), "Bandit Chief");

      expect(screen.queryByLabelText("Beast")).not.toBeInTheDocument();
    });

    it("submits a ticked box as the entity's extensionValues", async () => {
      const { createEntity } = setupMocks();
      const user = userEvent.setup();
      renderWindow();

      await user.type(screen.getByLabelText("Name"), "Mudcaller");
      await user.type(screen.getByLabelText("Type"), "Lantern NPC");
      await user.click(screen.getByLabelText("Beast"));
      await user.click(screen.getByRole("button", { name: "Create" }));

      expect(createEntity.mock.calls[0][0].input).toMatchObject({
        type: "Lantern NPC",
        extensionValues: { isBeast: true },
      });
    });

    it("submits an untouched box as a deliberate answer, not an absent one", async () => {
      const { createEntity } = setupMocks();
      const user = userEvent.setup();
      renderWindow();

      await user.type(screen.getByLabelText("Name"), "Silas Marsh");
      await user.type(screen.getByLabelText("Type"), "Lantern NPC");
      await user.click(screen.getByRole("button", { name: "Create" }));

      expect(createEntity.mock.calls[0][0].input).toMatchObject({
        extensionValues: { isBeast: false },
      });
    });
  });
});

describe("EntityFormWindow alongside another New Entity window", () => {
  it("binds each window's Type field to its own suggestions", async () => {
    setupMocks();
    const user = userEvent.setup();
    render(
      <>
        <EntityFormWindow
          campaignId="camp-1"
          onCreated={vi.fn()}
          onClose={vi.fn()}
        />
        <EntityFormWindow
          campaignId="camp-1"
          onCreated={vi.fn()}
          onClose={vi.fn()}
        />
      </>,
    );

    // Move only the second window off CHARACTER.
    await user.click(screen.getAllByRole("radio", { name: "Location" })[1]!);

    const [firstType, secondType] = screen.getAllByLabelText("Type");
    expect(firstType!.getAttribute("list")).not.toBe(
      secondType!.getAttribute("list"),
    );
    const secondList = document.getElementById(
      secondType!.getAttribute("list")!,
    );
    expect(
      secondList!.querySelector('option[value="Lantern Wayfarer"]'),
    ).toBeNull();
  });
});
