import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useClient, useMutation, useQuery } from "urql";

import { NoteFormWindow } from "./NoteFormWindow";
import type { NoteRow } from "./NoteFormWindow";
import { NOTE_CHANGED_MESSAGE } from "@campaignos/domain";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CampaignDocument,
  CreateNoteDocument,
  EntitiesDocument,
  MeDocument,
  NotesDocument,
  UpdateNoteDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useClient: vi.fn(),
    useMutation: vi.fn(),
    useQuery: vi.fn(),
  };
});

const CURRENT_USER_ID = "user-1";

const ownerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "OWNER",
    user: { id: CURRENT_USER_ID, displayName: "owner" },
  },
];

const tableMembers = [
  ...ownerMembers,
  {
    userId: "player-1",
    role: "PLAYER",
    user: { id: "player-1", displayName: "player1" },
  },
  {
    userId: "player-2",
    role: "PLAYER",
    user: { id: "player-2", displayName: "player2" },
  },
];

const playerMembers = tableMembers.map((member) =>
  member.userId === CURRENT_USER_ID ? { ...member, role: "PLAYER" } : member,
);

// Targets offered by the [[link]] pickers above the editor.
const LINKABLE_ENTITIES = [
  { id: "e-1", name: "Carlos Mendoza", type: "Character" },
  { id: "e-2", name: "Downtown", type: "Location" },
];

const LINKABLE_NOTES = [{ id: "note-9", title: "Session 1 recap" }];

function setupMocks({
  members = ownerMembers,
  entities = LINKABLE_ENTITIES,
  notes = LINKABLE_NOTES,
  createNote = vi.fn().mockResolvedValue({ data: { createNote: {} } }),
  updateNote = vi.fn().mockResolvedValue({ data: { updateNote: {} } }),
  createFetching = false,
  updateError = undefined as unknown,
  freshNote = null as unknown,
} = {}) {
  const clientQuery = vi.fn(() => ({
    toPromise: () => Promise.resolve({ data: { note: freshNote } }),
  }));
  vi.mocked(useClient).mockReturnValue({ query: clientQuery } as never);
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
          data: { campaign: { id: "camp-1", name: "Campaign", members } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === EntitiesDocument) {
      return [{ data: { entities }, fetching: false, stale: false }, vi.fn()];
    }

    if (args.query === NotesDocument) {
      return [{ data: { notes }, fetching: false, stale: false }, vi.fn()];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateNoteDocument) {
      return [
        { fetching: createFetching, error: undefined, stale: false },
        createNote,
      ];
    }
    if (document === UpdateNoteDocument) {
      return [
        { fetching: false, error: updateError, stale: false },
        updateNote,
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createNote, updateNote, clientQuery };
}

function renderCreate(onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <NoteFormWindow
      campaignId="camp-1"
      mode={{ mode: "create" }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

function renderCreateWithSeed(
  initial: Partial<NoteRow>,
  onSaved = vi.fn(),
  onClose = vi.fn(),
) {
  render(
    <NoteFormWindow
      campaignId="camp-1"
      mode={{ mode: "create", key: "seeded", initial }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

function renderEdit(note: NoteRow, onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <NoteFormWindow
      campaignId="camp-1"
      mode={{ mode: "edit", item: note }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

describe("NoteFormWindow editor", () => {
  it("offers a [[link]] toolbar button alongside the markdown basics", () => {
    setupMocks();
    renderCreate();

    expect(
      screen.getByRole("button", { name: "Insert a [[link]]" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Add bold text/)).toBeInTheDocument();
    // Trimmed from the stock toolbar: images are attachments on the view
    // window, so a markdown image button would promise an upload path that
    // doesn't exist here.
    expect(screen.queryByLabelText(/image/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/table/i)).not.toBeInTheDocument();
  });

  it("wraps the caret in brackets when the [[link]] button is used", async () => {
    const { createNote } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Title"), "Ambush");
    await user.click(screen.getByRole("button", { name: "Insert a [[link]]" }));

    const textarea = screen.getByLabelText("Content") as HTMLTextAreaElement;
    expect(textarea.value).toBe("[[]]");
    // Caret parked between the brackets, ready for the target's name.
    expect(textarea.selectionStart).toBe(2);
    expect(textarea.selectionEnd).toBe(2);

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(createNote).toHaveBeenCalledWith({
      input: expect.objectContaining({ content: "[[]]" }),
    });
  });

  it("hints the [[ ]] syntax in the empty editor", () => {
    setupMocks();
    renderCreate();

    expect(
      screen.getByPlaceholderText(
        "Write your note… use [[ ]] to link an entity or another note.",
      ),
    ).toBeInTheDocument();
  });
});

describe("NoteFormWindow create seeds", () => {
  it("files the note under the seeded parent", async () => {
    const { createNote } = setupMocks();
    const user = userEvent.setup();
    renderCreateWithSeed({ parentNoteId: "note-1", visibility: "PRIVATE" });

    await user.type(screen.getByLabelText("Title"), "My theory");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createNote).toHaveBeenCalledWith({
      input: expect.objectContaining({
        parentNoteId: "note-1",
        visibility: "PRIVATE",
      }),
    });
  });

  it("starts a note seeded from an entity with the [[link]] already written", async () => {
    const { createNote } = setupMocks();
    const user = userEvent.setup();
    renderCreateWithSeed({
      content: "[[Carlos Mendoza|entity:e-1]]\n\n",
      visibility: "PRIVATE",
    });

    await user.type(screen.getByLabelText("Title"), "What I saw");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createNote).toHaveBeenCalledWith({
      input: expect.objectContaining({
        content: "[[Carlos Mendoza|entity:e-1]]\n\n",
        visibility: "PRIVATE",
      }),
    });
  });

  it("omits parentNoteId entirely for an unseeded create", async () => {
    const { createNote } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Title"), "Loose note");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createNote.mock.calls[0][0].input).not.toHaveProperty(
      "parentNoteId",
    );
  });
});

describe("NoteFormWindow link pickers", () => {
  it("inserts an entity [[link]] with the id pinned — the note's only way to relate to an entity", async () => {
    const { createNote } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Title"), "Ambush");
    const picker = screen.getByLabelText("Insert a link to an entity");
    await user.click(picker);
    await user.type(picker, "Carlos Mendoza");
    await user.click(screen.getByRole("option", { name: "Carlos Mendoza" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createNote).toHaveBeenCalledWith({
      input: expect.objectContaining({
        content: "[[Carlos Mendoza|entity:e-1]]",
      }),
    });
  });

  it("inserts a note link", async () => {
    const { createNote } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Title"), "Ambush");
    const picker = screen.getByLabelText("Insert a link to another note");
    await user.click(picker);
    await user.type(picker, "Session 1 recap");
    await user.click(screen.getByRole("option", { name: "Session 1 recap" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createNote).toHaveBeenCalledWith({
      input: expect.objectContaining({
        content: "[[Session 1 recap|note:note-9]]",
      }),
    });
  });

  it("does not offer the note being edited as a link target", async () => {
    setupMocks({
      notes: [
        { id: "note-1", title: "This note" },
        { id: "note-9", title: "Session 1 recap" },
      ],
    });
    const user = userEvent.setup();
    renderEdit({
      id: "note-1",
      authorId: CURRENT_USER_ID,
      title: "This note",
      content: "",
      visibility: "SHARED",
      recipientIds: [],
    });

    await user.click(screen.getByLabelText("Insert a link to another note"));

    expect(
      screen.queryByRole("option", { name: "This note" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Session 1 recap" }),
    ).toBeInTheDocument();
  });
});

describe("NoteFormWindow preview", () => {
  // The server resolves [[Label]] links as the note's author; the preview
  // resolves them against the editor's own lists, so editing someone else's
  // note it can promise a link that won't survive the save.
  async function openPreview(authorId: string) {
    setupMocks();
    const user = userEvent.setup();
    renderEdit({
      id: "note-1",
      authorId,
      title: "Ambush",
      content: "Met [[Mr. Curwen]].",
      visibility: "SHARED",
      recipientIds: [],
    });
    await user.click(screen.getByRole("button", { name: /preview/i }));
  }

  it("marks the preview approximate when editing someone else's note", async () => {
    await openPreview("player-2");

    expect(
      await screen.findByText(/Preview is approximate/),
    ).toBeInTheDocument();
  });

  it("doesn't when the editor is the author", async () => {
    await openPreview(CURRENT_USER_ID);

    expect(
      screen.queryByText(/Preview is approximate/),
    ).not.toBeInTheDocument();
  });
});

describe("NoteFormWindow", () => {
  it("creates a note and calls onSaved/onClose", async () => {
    const { createNote } = setupMocks();
    const user = userEvent.setup();
    const { onSaved, onClose } = renderCreate();

    await user.type(screen.getByLabelText("Title"), "New note title");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createNote).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        title: "New note title",
        content: "",
        visibility: "SHARED",
      },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("creates a targeted handout with selected recipients", async () => {
    const { createNote } = setupMocks({ members: tableMembers });
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Title"), "Secret clue");
    await user.selectOptions(
      screen.getByLabelText("Visibility"),
      "Handout for specific players",
    );

    const saveButton = screen.getByRole("button", { name: "Save" });
    expect(saveButton).toBeDisabled();
    expect(
      screen.getByText("Select at least one recipient."),
    ).toBeInTheDocument();

    await user.click(screen.getByLabelText("player1"));
    expect(saveButton).toBeEnabled();
    await user.click(saveButton);

    expect(createNote).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        title: "Secret clue",
        content: "",
        visibility: "TARGETED",
        recipientIds: ["player-1"],
      },
    });
  });

  it("does not offer the current user as a recipient", async () => {
    setupMocks({ members: tableMembers });
    const user = userEvent.setup();
    renderCreate();

    await user.selectOptions(
      screen.getByLabelText("Visibility"),
      "Handout for specific players",
    );

    expect(screen.queryByLabelText("owner")).not.toBeInTheDocument();
    expect(screen.getByLabelText("player1")).toBeInTheDocument();
  });

  it("lets a player create a note without the Handout visibility option (KAN-90)", async () => {
    const { createNote } = setupMocks({ members: playerMembers });
    const user = userEvent.setup();
    renderCreate();

    const visibilitySelect = screen.getByLabelText("Visibility");
    expect(visibilitySelect).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Handout for specific players" }),
    ).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Title"), "My journal");
    await user.selectOptions(
      visibilitySelect,
      "Private (you and Storytellers)",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createNote).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        title: "My journal",
        content: "",
        visibility: "PRIVATE",
      },
    });
  });

  it("seeds the edit form with the note's visibility and recipients, and submits them", async () => {
    const targeted: NoteRow = {
      id: "note-3",
      authorId: CURRENT_USER_ID,
      title: "Handout",
      content: "For your eyes only.",
      visibility: "TARGETED",
      recipientIds: ["player-1"],
    };
    const { updateNote } = setupMocks({ members: tableMembers });
    const user = userEvent.setup();
    renderEdit(targeted);

    expect(screen.getByLabelText("Title")).toHaveValue("Handout");
    expect(screen.getByLabelText("Visibility")).toHaveValue("TARGETED");
    expect(screen.getByLabelText("player1")).toBeChecked();

    await user.click(screen.getByLabelText("player2"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Title and body are unchanged, so only the visibility change is sent.
    expect(updateNote).toHaveBeenCalledWith({
      input: {
        id: "note-3",
        visibility: "TARGETED",
        recipientIds: ["player-1", "player-2"],
      },
    });
  });

  it("does not resend a list whose only difference is a departed member", async () => {
    const targeted: NoteRow = {
      id: "note-4",
      authorId: CURRENT_USER_ID,
      title: "Handout",
      content: "psst",
      visibility: "TARGETED",
      recipientIds: ["player-1", "departed-player"],
    };
    const { updateNote } = setupMocks({ members: tableMembers });
    const user = userEvent.setup();
    renderEdit(targeted);

    await user.click(screen.getByRole("button", { name: "Save" }));

    // The departed id has no checkbox and the server already removed it on
    // their way out, so an untouched list is not an edit — sending it would
    // also fail for a Player, who may not set recipients at all.
    expect(updateNote).toHaveBeenCalledWith({ input: { id: "note-4" } });
  });

  it("keeps the editor on a handout they receive when they only fix the title", async () => {
    const targeted: NoteRow = {
      id: "note-6",
      authorId: "player-2",
      title: "Handut",
      content: "psst",
      visibility: "TARGETED",
      recipientIds: [CURRENT_USER_ID, "player-1"],
    };
    const { updateNote } = setupMocks({ members: tableMembers });
    const user = userEvent.setup();
    renderEdit(targeted);

    const you = screen.getByLabelText("You");
    expect(you).toBeChecked();
    expect(you).toBeDisabled();

    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "Handout");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateNote).toHaveBeenCalledWith({
      input: { id: "note-6", title: "Handout" },
    });
  });

  it("lets the only recipient of a handout save an edit", async () => {
    const targeted: NoteRow = {
      id: "note-7",
      authorId: "player-2",
      title: "Handout",
      content: "psst",
      visibility: "TARGETED",
      recipientIds: [CURRENT_USER_ID],
    };
    const { updateNote } = setupMocks({ members: tableMembers });
    const user = userEvent.setup();
    renderEdit(targeted);

    expect(
      screen.queryByText("Select at least one recipient."),
    ).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Title"), "!");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateNote).toHaveBeenCalledWith({
      input: { id: "note-7", title: "Handout!" },
    });
  });

  it("reloads a changed note and keeps the typed draft", async () => {
    const note: NoteRow = {
      id: "note-8",
      authorId: CURRENT_USER_ID,
      title: "Prep",
      content: "draft",
      visibility: "SHARED",
      recipientIds: [],
      updatedAt: "2026-01-02T03:04:05.000Z",
    };
    const { updateNote, clientQuery } = setupMocks({
      members: tableMembers,
      updateError: {
        message: `[GraphQL] ${NOTE_CHANGED_MESSAGE}`,
        graphQLErrors: [{ message: NOTE_CHANGED_MESSAGE }],
        networkError: undefined,
      },
      freshNote: {
        id: "note-8",
        title: "Prep (renamed)",
        content: "draft",
        visibility: "SHARED",
        recipientIds: [],
        updatedAt: "2026-01-02T04:00:00.000Z",
      },
    });
    const user = userEvent.setup();
    renderEdit(note);

    await user.type(screen.getByLabelText("Title"), "!");
    await user.click(
      screen.getByRole("button", { name: "Reload and keep my draft" }),
    );
    expect(clientQuery).toHaveBeenCalled();
    // The title was edited here, so the draft wins over the server's rename.
    expect(screen.getByLabelText("Title")).toHaveValue("Prep!");

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateNote).toHaveBeenLastCalledWith({
      input: {
        id: "note-8",
        title: "Prep!",
        expectedUpdatedAt: "2026-01-02T04:00:00.000Z",
      },
    });
  });

  it("clears the stale-copy banner once the draft is rebased", async () => {
    const note: NoteRow = {
      id: "note-8",
      authorId: CURRENT_USER_ID,
      title: "Prep",
      content: "draft",
      visibility: "SHARED",
      recipientIds: [],
      updatedAt: "2026-01-02T03:04:05.000Z",
    };
    setupMocks({
      members: tableMembers,
      updateError: {
        message: `[GraphQL] ${NOTE_CHANGED_MESSAGE}`,
        graphQLErrors: [{ message: NOTE_CHANGED_MESSAGE }],
        networkError: undefined,
      },
      freshNote: { ...note, updatedAt: "2026-01-02T04:00:00.000Z" },
    });
    const user = userEvent.setup();
    renderEdit(note);

    expect(screen.getByText(NOTE_CHANGED_MESSAGE)).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Reload and keep my draft" }),
    );
    expect(screen.queryByText(NOTE_CHANGED_MESSAGE)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reload and keep my draft" }),
    ).not.toBeInTheDocument();
  });

  it("keeps what was typed while the reload was in flight", async () => {
    const note: NoteRow = {
      id: "note-8",
      authorId: CURRENT_USER_ID,
      title: "Prep",
      content: "draft",
      visibility: "SHARED",
      recipientIds: [],
      updatedAt: "2026-01-02T03:04:05.000Z",
    };
    const { clientQuery } = setupMocks({
      members: tableMembers,
      updateError: {
        message: `[GraphQL] ${NOTE_CHANGED_MESSAGE}`,
        graphQLErrors: [{ message: NOTE_CHANGED_MESSAGE }],
        networkError: undefined,
      },
    });
    let resolveRead: (value: { data: { note: unknown } }) => void = () => {};
    clientQuery.mockImplementation(() => ({
      toPromise: () =>
        new Promise<{ data: { note: unknown } }>((resolve) => {
          resolveRead = resolve;
        }),
    }));
    const user = userEvent.setup();
    renderEdit(note);

    await user.click(
      screen.getByRole("button", { name: "Reload and keep my draft" }),
    );
    // The title is untouched when the reload starts, then edited before the
    // read comes back: the edit must survive the rebase.
    await user.type(screen.getByLabelText("Title"), "!");
    await act(async () => {
      resolveRead({
        data: {
          note: {
            ...note,
            title: "Prep (renamed)",
            updatedAt: "2026-01-02T04:00:00.000Z",
          },
        },
      });
    });
    expect(screen.getByLabelText("Title")).toHaveValue("Prep!");
  });

  it("says so when a reload leaves edited recipients with nowhere to go", async () => {
    const note: NoteRow = {
      id: "note-9",
      authorId: CURRENT_USER_ID,
      title: "Handout",
      content: "psst",
      visibility: "TARGETED",
      recipientIds: ["player-1"],
      updatedAt: "2026-01-02T03:04:05.000Z",
    };
    setupMocks({
      members: tableMembers,
      updateError: {
        message: `[GraphQL] ${NOTE_CHANGED_MESSAGE}`,
        graphQLErrors: [{ message: NOTE_CHANGED_MESSAGE }],
        networkError: undefined,
      },
      freshNote: {
        ...note,
        visibility: "SHARED",
        recipientIds: [],
        updatedAt: "2026-01-02T04:00:00.000Z",
      },
    });
    const user = userEvent.setup();
    renderEdit(note);

    await user.click(screen.getByLabelText("player2"));
    await user.click(
      screen.getByRole("button", { name: "Reload and keep my draft" }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "your recipient changes won't be saved",
    );
  });

  describe("reloading a handout whose recipients changed meanwhile", () => {
    const bigTable = [
      ...tableMembers,
      {
        userId: "player-3",
        role: "PLAYER",
        user: { id: "player-3", displayName: "player3" },
      },
    ];
    const refused = {
      message: `[GraphQL] ${NOTE_CHANGED_MESSAGE}`,
      graphQLErrors: [{ message: NOTE_CHANGED_MESSAGE }],
      networkError: undefined,
    };
    const note: NoteRow = {
      id: "note-10",
      authorId: CURRENT_USER_ID,
      title: "Handout",
      content: "psst",
      visibility: "TARGETED",
      recipientIds: ["player-1", "player-2"],
      updatedAt: "2026-01-02T03:04:05.000Z",
    };

    it("keeps a concurrent removal while applying this editor's addition", async () => {
      const { updateNote } = setupMocks({
        members: bigTable,
        updateError: refused,
        freshNote: {
          ...note,
          recipientIds: ["player-1"],
          updatedAt: "2026-01-02T04:00:00.000Z",
        },
      });
      const user = userEvent.setup();
      renderEdit(note);

      await user.click(screen.getByLabelText("player3"));
      await user.click(
        screen.getByRole("button", { name: "Reload and keep my draft" }),
      );

      expect(screen.getByRole("status")).toHaveTextContent(
        "Someone else changed who receives this handout",
      );
      expect(screen.getByLabelText("player1")).toBeChecked();
      // Removed by the other editor; the stale list must not re-add them.
      expect(screen.getByLabelText("player2")).not.toBeChecked();
      expect(screen.getByLabelText("player3")).toBeChecked();

      await user.click(screen.getByRole("button", { name: "Save" }));
      const input = updateNote.mock.lastCall![0].input;
      expect([...input.recipientIds].sort()).toEqual(["player-1", "player-3"]);
    });

    it("keeps a concurrent addition while applying this editor's removal", async () => {
      setupMocks({
        members: bigTable,
        updateError: refused,
        freshNote: {
          ...note,
          recipientIds: ["player-1", "player-2", "player-3"],
          updatedAt: "2026-01-02T04:00:00.000Z",
        },
      });
      const user = userEvent.setup();
      renderEdit(note);

      await user.click(screen.getByLabelText("player1"));
      await user.click(
        screen.getByRole("button", { name: "Reload and keep my draft" }),
      );

      expect(screen.getByLabelText("player1")).not.toBeChecked();
      expect(screen.getByLabelText("player2")).toBeChecked();
      expect(screen.getByLabelText("player3")).toBeChecked();
    });

    it("says nothing when only this editor touched the list", async () => {
      setupMocks({
        members: bigTable,
        updateError: refused,
        freshNote: {
          ...note,
          content: "psst!",
          updatedAt: "2026-01-02T04:00:00.000Z",
        },
      });
      const user = userEvent.setup();
      renderEdit(note);

      await user.click(screen.getByLabelText("player3"));
      await user.click(
        screen.getByRole("button", { name: "Reload and keep my draft" }),
      );

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByLabelText("player3")).toBeChecked();
    });
  });

  it("treats a title only padded with spaces as untouched on reload", async () => {
    const note: NoteRow = {
      id: "note-8",
      authorId: CURRENT_USER_ID,
      title: "Prep",
      content: "draft",
      visibility: "SHARED",
      recipientIds: [],
      updatedAt: "2026-01-02T03:04:05.000Z",
    };
    setupMocks({
      members: tableMembers,
      updateError: {
        message: `[GraphQL] ${NOTE_CHANGED_MESSAGE}`,
        graphQLErrors: [{ message: NOTE_CHANGED_MESSAGE }],
        networkError: undefined,
      },
      freshNote: {
        ...note,
        title: "Prep (renamed)",
        updatedAt: "2026-01-02T04:00:00.000Z",
      },
    });
    const user = userEvent.setup();
    renderEdit(note);

    await user.type(screen.getByLabelText("Title"), " ");
    await user.click(
      screen.getByRole("button", { name: "Reload and keep my draft" }),
    );
    expect(screen.getByLabelText("Title")).toHaveValue("Prep (renamed)");
  });

  it("sends only the changed body, conditional on the copy it opened", async () => {
    const note: NoteRow = {
      id: "note-5",
      authorId: CURRENT_USER_ID,
      title: "Prep",
      content: "draft",
      visibility: "SHARED",
      recipientIds: [],
      updatedAt: "2026-01-02T03:04:05.000Z",
    };
    const { updateNote } = setupMocks({ members: tableMembers });
    const user = userEvent.setup();
    renderEdit(note);

    await user.type(screen.getByLabelText("Content"), " more");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateNote).toHaveBeenCalledWith({
      input: {
        id: "note-5",
        content: "draft more",
        expectedUpdatedAt: "2026-01-02T03:04:05.000Z",
      },
    });
  });

  it("omits visibility from the update when it is unchanged", async () => {
    const targeted: NoteRow = {
      id: "note-7",
      authorId: CURRENT_USER_ID,
      title: "Handout",
      content: "psst",
      visibility: "TARGETED",
      recipientIds: ["player-1"],
    };
    const { updateNote } = setupMocks({ members: tableMembers });
    const user = userEvent.setup();
    renderEdit(targeted);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateNote).toHaveBeenCalledWith({
      input: { id: "note-7" },
    });
  });

  it("calls onClose without saving when Cancel is clicked", async () => {
    const { createNote } = setupMocks();
    const user = userEvent.setup();
    const { onClose, onSaved } = renderCreate();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(createNote).not.toHaveBeenCalled();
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
        <NoteFormWindow
          campaignId="camp-1"
          mode={{ mode: "create" }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setLoading).toHaveBeenCalledWith(true);
    // Forms don't register a refresh callback — the updater resolves to
    // undefined since NoteFormWindow calls useWindowChromeSync(isLoading)
    // with no second argument.
    const registered = chromeApi.setOnRefresh.mock.calls.at(-1)?.[0]() as
      (() => void) | undefined;
    expect(registered).toBeUndefined();
  });
});

describe("NoteFormWindow alongside other note windows", () => {
  it("inserts a link at this window's own caret, not another open window's", async () => {
    const { updateNote } = setupMocks();
    const user = userEvent.setup();
    render(
      <>
        <NoteFormWindow
          campaignId="camp-1"
          mode={{ mode: "create" }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
        <NoteFormWindow
          campaignId="camp-1"
          mode={{
            mode: "edit",
            item: {
              id: "note-2",
              authorId: CURRENT_USER_ID,
              title: "Second",
              content: "Met at the docks.",
              visibility: "SHARED",
              recipientIds: [],
            },
          }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </>,
    );

    const titles = screen.getAllByLabelText("Title");
    expect(titles[0]!.id).not.toBe(titles[1]!.id);

    // Caret at the end of the second window's body; the first window's
    // empty editor has its caret at 0.
    const bodies = screen.getAllByRole("textbox", { name: "Content" });
    const secondBody = bodies[1] as HTMLTextAreaElement;
    secondBody.setSelectionRange(
      secondBody.value.length,
      secondBody.value.length,
    );

    const pickers = screen.getAllByLabelText("Insert a link to an entity");
    await user.click(pickers[1]!);
    await user.type(pickers[1]!, "Carlos Mendoza");
    await user.click(screen.getByRole("option", { name: "Carlos Mendoza" }));
    await user.click(screen.getAllByRole("button", { name: "Save" })[1]!);

    expect(updateNote).toHaveBeenCalledWith({
      input: expect.objectContaining({
        content: "Met at the docks.[[Carlos Mendoza|entity:e-1]]",
      }),
    });
  });
});

describe("NoteFormWindow unsaved changes", () => {
  function renderWithChrome(
    mode: Parameters<typeof NoteFormWindow>[0]["mode"],
  ) {
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <NoteFormWindow
          campaignId="camp-1"
          mode={mode}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );
    return chromeApi;
  }

  it("reports a clean form until something is typed, so Escape/X can ask first", async () => {
    setupMocks();
    const user = userEvent.setup();
    const chromeApi = renderWithChrome({ mode: "create" });

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.type(screen.getByLabelText("Title"), "Ambush");

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  it("treats an untouched edit form as clean, and a changed body as dirty", async () => {
    setupMocks();
    const user = userEvent.setup();
    const chromeApi = renderWithChrome({
      mode: "edit",
      item: {
        id: "note-1",
        authorId: CURRENT_USER_ID,
        title: "Recap",
        content: "Body",
        visibility: "SHARED",
        recipientIds: [],
      },
    });

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.type(screen.getByRole("textbox", { name: "Content" }), "!");

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });
});
