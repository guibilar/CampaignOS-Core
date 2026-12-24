import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { RelationshipFormWindow } from "./RelationshipFormWindow";
import type { RelationshipRow } from "./RelationshipFormWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CampaignDocument,
  CreateRelationshipDocument,
  DeleteRelationshipDocument,
  MeDocument,
  RelationshipsDocument,
  UpdateRelationshipDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const entities = [
  { id: "ent-1", name: "Tobin", type: "Ranger", category: "CHARACTER" },
  {
    id: "ent-2",
    name: "River Council",
    type: "Sect",
    category: "ORGANIZATION",
  },
  { id: "ent-3", name: "The Rack", type: "District", category: "LOCATION" },
];

const members = [
  { userId: "me", role: "OWNER", user: { id: "me", displayName: "gm" } },
  {
    userId: "player-1",
    role: "PLAYER",
    user: { id: "player-1", displayName: "player1" },
  },
];

function setupMocks({
  createRelationship = vi
    .fn()
    .mockResolvedValue({ data: { createRelationship: { id: "rel-2" } } }),
  updateRelationship = vi
    .fn()
    .mockResolvedValue({ data: { updateRelationship: {} } }),
  deleteRelationship = vi
    .fn()
    .mockResolvedValue({ data: { deleteRelationship: true } }),
  createFetching = false,
  // Types already authored in the campaign, which the form offers back as
  // suggestions and folds a differently-cased entry onto.
  campaignRelationships = [] as { id: string; type: string }[],
  // Matches the real LANTERN plugin's manifest id by default (see below);
  // override to test the campaign-system gate on the suggestion list.
  systemId = "lanternfall" as string | null,
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: "me", email: "gm@example.com" } },
          fetching: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === CampaignDocument) {
      return [
        {
          data: { campaign: { id: "camp-1", members, systemId } },
          fetching: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === RelationshipsDocument) {
      return [
        {
          data: { relationships: campaignRelationships },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    return [{ data: { entities }, fetching: false, stale: false }, vi.fn()];
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateRelationshipDocument) {
      return [
        { fetching: createFetching, error: undefined, stale: false },
        createRelationship,
      ];
    }
    if (document === UpdateRelationshipDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        updateRelationship,
      ];
    }
    if (document === DeleteRelationshipDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        deleteRelationship,
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createRelationship, updateRelationship, deleteRelationship };
}

// Source/Target are now a searchable Combobox (KAN-157), not a native
// <select> — user.selectOptions no longer applies. Typing the entity's full
// name filters the listbox down to a single match to click.
async function pickEntity(user: UserEvent, label: string, entityName: string) {
  const input = screen.getByLabelText(label);
  await user.click(input);
  await user.type(input, entityName);
  await user.click(screen.getByRole("option", { name: entityName }));
}

function renderCreate(onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <RelationshipFormWindow
      campaignId="camp-1"
      mode={{ mode: "create" }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

function renderEdit(
  relationship: RelationshipRow,
  onSaved = vi.fn(),
  onClose = vi.fn(),
) {
  render(
    <RelationshipFormWindow
      campaignId="camp-1"
      mode={{ mode: "edit", item: relationship }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

describe("RelationshipFormWindow", () => {
  it("creates a relationship between the chosen source and target", async () => {
    const { createRelationship } = setupMocks();
    const user = userEvent.setup();
    const { onSaved, onClose } = renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");
    await user.type(screen.getByLabelText("Type"), "MemberOf");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createRelationship).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        sourceEntityId: "ent-1",
        targetEntityId: "ent-2",
        type: "MemberOf",
        description: null,
        visibility: "PUBLIC",
        concealedEndpoint: null,
      },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  function suggestedTypes(): (string | null)[] {
    return [
      ...document.querySelectorAll("#relationship-type-suggestions option"),
    ].map((option) => option.getAttribute("value"));
  }

  it("suggests category-appropriate types first once source and target are chosen", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");

    // The category-pair match leads; the loaded plugins' vocabulary follows.
    expect(suggestedTypes()[0]).toBe("MemberOf");
    expect(suggestedTypes()).toEqual(
      expect.arrayContaining(["LEADS", "KEEPS_LAMP_FOR", "TRAVELS_WITH"]),
    );
    // The plugin's MEMBER_OF normalizes to the same type as the pair table's
    // MemberOf, so only the one that ranked first is offered.
    expect(suggestedTypes()).not.toContain("MEMBER_OF");
  });

  // Same reasoning as EntityFormWindow's type-suggestion gate: a plugin's
  // relationship vocabulary shouldn't be offered in a campaign that hasn't
  // declared that plugin as its system.
  it("does not suggest the plugin's relationship types when the campaign has no declared system", async () => {
    setupMocks({ systemId: null });
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");

    expect(suggestedTypes()).not.toEqual(
      expect.arrayContaining(["LEADS", "KEEPS_LAMP_FOR", "TRAVELS_WITH"]),
    );
  });

  it("offers types the campaign already uses, ahead of the plugin vocabulary", async () => {
    setupMocks({
      campaignRelationships: [
        { id: "rel-9", type: "Blackmails" },
        { id: "rel-10", type: "Blackmails" },
      ],
    });
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");

    const options = suggestedTypes();
    // Listed once despite two relationships using it.
    expect(options.filter((option) => option === "Blackmails")).toHaveLength(1);
    expect(options.indexOf("Blackmails")).toBeLessThan(
      options.indexOf("LEADS"),
    );
  });

  it("folds a differently-cased type onto the campaign's existing spelling", async () => {
    const { createRelationship } = setupMocks({
      campaignRelationships: [{ id: "rel-9", type: "Blackmails" }],
    });
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");
    await user.type(screen.getByLabelText("Type"), "blackmails");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createRelationship).toHaveBeenCalledWith({
      input: expect.objectContaining({ type: "Blackmails" }),
    });
  });

  // A plugin's spelling is a suggestion, never a rename: MEMBER_OF and
  // MemberOf normalize alike, and folding onto the plugin's would rewrite the
  // type of a relationship the user only opened to edit the description.
  it("does not rewrite a type onto a plugin's spelling", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
    };
    renderEdit(relationship);

    await user.type(screen.getByLabelText("Description"), "Sworn in.");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // A description-only save leaves the type out entirely, so no fold can
    // touch it, and sends only the description it changed.
    expect(updateRelationship).toHaveBeenCalledWith({
      input: { id: "rel-1", description: "Sworn in." },
    });
  });

  // The edge being edited used to be the "existing spelling" its own recasing
  // folded back onto, so correcting "ally" to "Ally" saved "ally" again.
  it("lets an edit recase the relationship's own type", async () => {
    const { updateRelationship } = setupMocks({
      campaignRelationships: [{ id: "rel-1", type: "ally" }],
    });
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "ally",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
    };
    renderEdit(relationship);

    await user.clear(screen.getByLabelText("Type"));
    await user.type(screen.getByLabelText("Type"), "Ally");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateRelationship).toHaveBeenCalledWith({
      input: expect.objectContaining({ type: "Ally" }),
    });
  });

  it("still accepts a type nobody has used before", async () => {
    const { createRelationship } = setupMocks({
      campaignRelationships: [{ id: "rel-9", type: "Blackmails" }],
    });
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");
    await user.type(screen.getByLabelText("Type"), "Resents");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createRelationship).toHaveBeenCalledWith({
      input: expect.objectContaining({ type: "Resents" }),
    });
  });

  it("rejects source and target being the same entity", async () => {
    const { createRelationship } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "Tobin");
    await user.type(screen.getByLabelText("Type"), "Ally");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      screen.getByText("Source and target must be different entities."),
    ).toBeInTheDocument();
    expect(createRelationship).not.toHaveBeenCalled();
  });

  it("shows a validation error instead of silently no-opping when Type is whitespace-only", async () => {
    // `required` alone doesn't stop a whitespace-only value (the browser
    // only checks the raw value is non-empty) — a genuinely empty value is
    // blocked by the browser's own constraint validation before the submit
    // handler ever runs, so this has to type whitespace to exercise the
    // handler's own trimmed check.
    const { createRelationship } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");
    await user.type(screen.getByLabelText("Type"), "   ");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByText("Type is required.")).toBeInTheDocument();
    expect(createRelationship).not.toHaveBeenCalled();
  });

  it("swaps source and target when the swap button is clicked", async () => {
    const { createRelationship } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");
    await user.click(
      screen.getByRole("button", { name: "Swap source and target" }),
    );
    await user.type(screen.getByLabelText("Type"), "MemberOf");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByLabelText("Source")).toHaveValue("River Council");
    expect(screen.getByLabelText("Target")).toHaveValue("Tobin");
    expect(createRelationship).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        sourceEntityId: "ent-2",
        targetEntityId: "ent-1",
        type: "MemberOf",
        description: null,
        visibility: "PUBLIC",
        concealedEndpoint: null,
      },
    });
  });

  it("disables the swap button until both source and target are picked", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderCreate();

    expect(
      screen.getByRole("button", { name: "Swap source and target" }),
    ).toBeDisabled();

    await pickEntity(user, "Source", "Tobin");

    expect(
      screen.getByRole("button", { name: "Swap source and target" }),
    ).toBeDisabled();

    await pickEntity(user, "Target", "River Council");

    expect(
      screen.getByRole("button", { name: "Swap source and target" }),
    ).toBeEnabled();
  });

  it("swaps source and target in edit mode too", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
    };
    renderEdit(relationship);

    await user.click(
      screen.getByRole("button", { name: "Swap source and target" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateRelationship).toHaveBeenCalledWith({
      input: expect.objectContaining({
        id: "rel-1",
        sourceEntityId: "ent-2",
        targetEntityId: "ent-1",
      }),
    });
  });

  it("starts the Visibility & concealment disclosure collapsed in create mode", () => {
    setupMocks();
    renderCreate();

    expect(
      screen.getByText("Visibility & concealment").closest("details"),
    ).not.toHaveAttribute("open");
  });

  it("starts the Visibility & concealment disclosure collapsed in edit mode when nothing is non-default", () => {
    setupMocks();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
      concealedEndpoint: null,
    };
    renderEdit(relationship);

    expect(
      screen.getByText("Visibility & concealment").closest("details"),
    ).not.toHaveAttribute("open");
  });

  it("auto-expands the Visibility & concealment disclosure in edit mode when visibility is non-default", () => {
    setupMocks();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "STORYTELLER",
      recipientIds: [],
    };
    renderEdit(relationship);

    expect(
      screen.getByText("Visibility & concealment").closest("details"),
    ).toHaveAttribute("open");
  });

  it("auto-expands the Visibility & concealment disclosure in edit mode when an endpoint is concealed", () => {
    setupMocks();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "Blackmails",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
      concealedEndpoint: "SOURCE",
    };
    renderEdit(relationship);

    expect(
      screen.getByText("Visibility & concealment").closest("details"),
    ).toHaveAttribute("open");
  });

  it("auto-expands the Visibility & concealment disclosure in edit mode when there are recipients", () => {
    setupMocks();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "TARGETED",
      recipientIds: ["player-1"],
    };
    renderEdit(relationship);

    expect(
      screen.getByText("Visibility & concealment").closest("details"),
    ).toHaveAttribute("open");
  });

  it("shows the current endpoints in edit mode and sends neither when they don't move", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: "Sworn in.",
      visibility: "PUBLIC",
      recipientIds: [],
    };
    renderEdit(relationship);

    expect(screen.getByLabelText("Source")).toHaveValue("Tobin");
    expect(screen.getByLabelText("Source")).toBeEnabled();
    expect(screen.getByLabelText("Target")).toHaveValue("River Council");
    expect(screen.getByLabelText("Type")).toHaveValue("MemberOf");

    await user.clear(screen.getByLabelText("Type"));
    await user.type(screen.getByLabelText("Type"), "FormerMemberOf");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // An unmoved endpoint is left out entirely, so the service can tell
    // "leave it alone" from "put it here".
    expect(updateRelationship).toHaveBeenCalledWith({
      input: {
        id: "rel-1",
        type: "FormerMemberOf",
      },
    });
  });

  it("repoints one endpoint without touching the other", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: "Sworn in.",
      visibility: "PUBLIC",
      recipientIds: [],
    };
    renderEdit(relationship);

    await pickEntity(user, "Target", "The Rack");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // A repoint always restates the concealment as the form shows it, so the
    // service cannot carry an old one onto the wrong side.
    expect(updateRelationship).toHaveBeenCalledWith({
      input: {
        id: "rel-1",
        targetEntityId: "ent-3",
        concealedEndpoint: null,
      },
    });
  });

  it("sends the shown concealment when the ends are reversed by re-picking", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "LeaderOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
      concealedEndpoint: "SOURCE",
    };
    renderEdit(relationship);

    // No swap button: the Storyteller re-picks both ends by hand, leaving
    // "Hide source identity" selected — which now means the new source.
    await pickEntity(user, "Source", "River Council");
    await pickEntity(user, "Target", "Tobin");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateRelationship).toHaveBeenCalledWith({
      input: expect.objectContaining({
        sourceEntityId: "ent-2",
        targetEntityId: "ent-1",
        concealedEndpoint: "SOURCE",
      }),
    });
  });

  it("sends the re-chosen concealment after a swap, even when it matches the original side", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "LeaderOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
      concealedEndpoint: "SOURCE",
    };
    renderEdit(relationship);

    await user.click(
      screen.getByRole("button", { name: "Swap source and target" }),
    );
    // The swap moved the concealment to TARGET (ent-1); the Storyteller then
    // decides to hide the new source (ent-2) instead.
    await user.selectOptions(
      screen.getByLabelText("Concealment"),
      "Hide source identity",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateRelationship).toHaveBeenCalledWith({
      input: expect.objectContaining({
        sourceEntityId: "ent-2",
        targetEntityId: "ent-1",
        concealedEndpoint: "SOURCE",
      }),
    });
  });

  it("rejects repointing an endpoint onto the relationship's own other end", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
    };
    renderEdit(relationship);

    await pickEntity(user, "Target", "Tobin");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      screen.getByText("Source and target must be different entities."),
    ).toBeInTheDocument();
    expect(updateRelationship).not.toHaveBeenCalled();
  });

  it("targets a relationship at a specific player", async () => {
    const { createRelationship } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");
    await user.type(screen.getByLabelText("Type"), "MemberOf");
    await user.selectOptions(screen.getByLabelText("Visibility"), "TARGETED");
    // Recipients checkboxes only appear for TARGETED; self is excluded.
    await user.click(screen.getByLabelText("player1"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createRelationship).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        sourceEntityId: "ent-1",
        targetEntityId: "ent-2",
        type: "MemberOf",
        description: null,
        visibility: "TARGETED",
        concealedEndpoint: null,
        recipientIds: ["player-1"],
      },
    });
  });

  it("blocks saving a targeted relationship with no recipients", async () => {
    const { createRelationship } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");
    await user.type(screen.getByLabelText("Type"), "MemberOf");
    await user.selectOptions(screen.getByLabelText("Visibility"), "TARGETED");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createRelationship).not.toHaveBeenCalled();
  });

  it("creates a relationship with a concealed endpoint", async () => {
    const { createRelationship } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await pickEntity(user, "Source", "Tobin");
    await pickEntity(user, "Target", "River Council");
    await user.type(screen.getByLabelText("Type"), "Blackmails");
    await user.selectOptions(
      screen.getByLabelText("Concealment"),
      "Hide target identity",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createRelationship).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        sourceEntityId: "ent-1",
        targetEntityId: "ent-2",
        type: "Blackmails",
        description: null,
        visibility: "PUBLIC",
        concealedEndpoint: "TARGET",
      },
    });
  });

  it("renders the concealment control in edit mode, and reveals a concealed endpoint", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "Blackmails",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
      concealedEndpoint: "TARGET",
    };
    renderEdit(relationship);

    expect(screen.getByLabelText("Concealment")).toHaveValue("TARGET");

    await user.selectOptions(
      screen.getByLabelText("Concealment"),
      "Fully revealed",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateRelationship).toHaveBeenCalledWith({
      input: {
        id: "rel-1",
        concealedEndpoint: null,
      },
    });
  });

  it("keeps the concealment on the same entity when the endpoints are swapped", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "LeaderOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
      concealedEndpoint: "SOURCE",
    };
    renderEdit(relationship);

    await user.click(
      screen.getByRole("button", { name: "Swap source and target" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    // ent-1 was the hidden source; after the swap it is the target, so the
    // concealment has to follow it there.
    expect(updateRelationship).toHaveBeenCalledWith({
      input: expect.objectContaining({
        sourceEntityId: "ent-2",
        targetEntityId: "ent-1",
        concealedEndpoint: "TARGET",
      }),
    });
  });

  it("keeps a stored recipient who isn't offered as a checkbox (the editor) on save", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "TARGETED",
      recipientIds: ["me"],
    };
    renderEdit(relationship);

    await user.type(screen.getByLabelText("Description"), "Sworn in");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.queryByText("Select at least one recipient.")).toBeNull();
    // Unchanged visibility, recipients and type, so none is resent at all.
    expect(updateRelationship).toHaveBeenCalledWith({
      input: {
        id: "rel-1",
        description: "Sworn in",
      },
    });
  });

  it("omits concealedEndpoint from an update when it's unchanged", async () => {
    const { updateRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "Blackmails",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
      concealedEndpoint: "SOURCE",
    };
    renderEdit(relationship);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateRelationship).toHaveBeenCalledWith({
      input: {
        id: "rel-1",
      },
    });
  });

  it("deletes the relationship from edit mode once the delete is confirmed", async () => {
    const { deleteRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
    };
    const { onSaved, onClose } = renderEdit(relationship);

    await user.click(screen.getByRole("button", { name: "Delete" }));

    // First click only arms it — the same action from the entity's
    // Relationships tab has always asked first.
    expect(deleteRelationship).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm delete" }));

    expect(deleteRelationship).toHaveBeenCalledWith({ id: "rel-1" });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("backs out of a delete without touching the relationship", async () => {
    const { deleteRelationship } = setupMocks();
    const user = userEvent.setup();
    const relationship: RelationshipRow = {
      id: "rel-1",
      sourceEntityId: "ent-1",
      targetEntityId: "ent-2",
      type: "MemberOf",
      description: null,
      visibility: "PUBLIC",
      recipientIds: [],
    };
    renderEdit(relationship);

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Never mind" }));

    expect(deleteRelationship).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("calls onClose without saving when Cancel is clicked", async () => {
    const { createRelationship } = setupMocks();
    const user = userEvent.setup();
    const { onClose, onSaved } = renderCreate();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(createRelationship).not.toHaveBeenCalled();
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
        <RelationshipFormWindow
          campaignId="camp-1"
          mode={{ mode: "create" }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setLoading).toHaveBeenCalledWith(true);
  });
});

describe("RelationshipFormWindow unsaved changes", () => {
  it("reports unsaved work once something is typed, so Escape/X can ask first", async () => {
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
        <RelationshipFormWindow
          campaignId="camp-1"
          mode={{ mode: "create" }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.type(screen.getByLabelText("Description"), "Old debt");

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  it("reports unsaved work after a swap, which a button click alone doesn't signal", async () => {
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
        <RelationshipFormWindow
          campaignId="camp-1"
          mode={{
            mode: "edit",
            item: {
              id: "rel-1",
              sourceEntityId: "ent-1",
              targetEntityId: "ent-2",
              type: "MemberOf",
              description: null,
              visibility: "PUBLIC",
              recipientIds: [],
            },
          }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.click(
      screen.getByRole("button", { name: "Swap source and target" }),
    );

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });
  // Repointing an endpoint by mouse alone fired no DOM change event, so the
  // form never counted it as unsaved and Escape dropped it without asking.
  it("reports picking a new endpoint as unsaved", async () => {
    setupMocks();
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    const user = userEvent.setup();
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <RelationshipFormWindow
          campaignId="camp-1"
          mode={{
            mode: "edit",
            item: {
              id: "rel-1",
              sourceEntityId: "ent-1",
              targetEntityId: "ent-2",
              type: "MemberOf",
              description: null,
              visibility: "PUBLIC",
              recipientIds: [],
            },
          }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );
    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.click(screen.getByLabelText("Target"));
    await user.click(screen.getByRole("option", { name: "The Rack" }));

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });
});
