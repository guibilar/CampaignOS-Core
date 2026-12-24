import { describe, expect, it } from "vitest";
import {
  canAuthorNoteVisibility,
  canEditNote,
  canViewNote,
  canViewNoteRecord,
  filterNotesByVisibility,
} from "./NoteAccess";
import { Note, NoteVisibility } from "../note";
import { UserId } from "../user";
import type { CampaignRole } from "../campaignMember";

const author = UserId.create();
const recipient = UserId.create();
const outsider = UserId.create();

function makeNote(visibility: NoteVisibility): Note {
  return Note.create({
    campaignId: "campaign-1",
    authorId: author,
    title: `${visibility} note`,
    visibility,
    recipientIds: visibility === NoteVisibility.TARGETED ? [recipient] : [],
  });
}

describe("canViewNote", () => {
  it.each([
    NoteVisibility.SHARED,
    NoteVisibility.PRIVATE,
    NoteVisibility.TARGETED,
  ])("the author can always view their %s note", (visibility) => {
    expect(canViewNote(makeNote(visibility), author, "PLAYER")).toBe(true);
  });

  it("everyone can view a SHARED note", () => {
    expect(
      canViewNote(makeNote(NoteVisibility.SHARED), outsider, "OBSERVER"),
    ).toBe(true);
  });

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] satisfies CampaignRole[])(
    "%s can view a PRIVATE note they did not author",
    (role) => {
      expect(
        canViewNote(makeNote(NoteVisibility.PRIVATE), outsider, role),
      ).toBe(true);
    },
  );

  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "%s cannot view a PRIVATE note they did not author",
    (role) => {
      expect(
        canViewNote(makeNote(NoteVisibility.PRIVATE), outsider, role),
      ).toBe(false);
    },
  );

  it("a named recipient can view a TARGETED note", () => {
    expect(
      canViewNote(makeNote(NoteVisibility.TARGETED), recipient, "PLAYER"),
    ).toBe(true);
  });

  it.each(["OWNER", "STORYTELLER", "PLAYER"] satisfies CampaignRole[])(
    "a %s who is neither author nor recipient cannot view a TARGETED note",
    (role) => {
      expect(
        canViewNote(makeNote(NoteVisibility.TARGETED), outsider, role),
      ).toBe(false);
    },
  );
});

describe("filterNotesByVisibility", () => {
  const notes = [
    makeNote(NoteVisibility.SHARED),
    makeNote(NoteVisibility.PRIVATE),
    makeNote(NoteVisibility.TARGETED),
  ];

  it("keeps everything for the author", () => {
    expect(filterNotesByVisibility(notes, author, "STORYTELLER")).toHaveLength(
      3,
    );
  });

  it("keeps SHARED and TARGETED for a recipient player", () => {
    const visible = filterNotesByVisibility(notes, recipient, "PLAYER");

    expect(visible.map((note) => note.Visibility)).toEqual([
      NoteVisibility.SHARED,
      NoteVisibility.TARGETED,
    ]);
  });

  it("keeps only SHARED for an unrelated player", () => {
    const visible = filterNotesByVisibility(notes, outsider, "PLAYER");

    expect(visible.map((note) => note.Visibility)).toEqual([
      NoteVisibility.SHARED,
    ]);
  });
});

describe("canEditNote", () => {
  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] satisfies CampaignRole[])(
    "%s can edit any note they can view",
    (role) => {
      expect(canEditNote(makeNote(NoteVisibility.SHARED), outsider, role)).toBe(
        true,
      );
      expect(
        canEditNote(makeNote(NoteVisibility.PRIVATE), outsider, role),
      ).toBe(true);
    },
  );

  it("a storyteller cannot edit a TARGETED note they cannot view", () => {
    expect(
      canEditNote(makeNote(NoteVisibility.TARGETED), outsider, "STORYTELLER"),
    ).toBe(false);
  });

  it("a PLAYER can edit their own note at any visibility", () => {
    expect(canEditNote(makeNote(NoteVisibility.SHARED), author, "PLAYER")).toBe(
      true,
    );
    expect(
      canEditNote(makeNote(NoteVisibility.PRIVATE), author, "PLAYER"),
    ).toBe(true);
  });

  it("a PLAYER cannot edit a note they did not author, even a viewable one", () => {
    expect(
      canEditNote(makeNote(NoteVisibility.SHARED), outsider, "PLAYER"),
    ).toBe(false);
    expect(
      canEditNote(makeNote(NoteVisibility.TARGETED), recipient, "PLAYER"),
    ).toBe(false);
  });

  it("an OBSERVER can never edit", () => {
    expect(
      canEditNote(makeNote(NoteVisibility.SHARED), outsider, "OBSERVER"),
    ).toBe(false);
    expect(
      canEditNote(makeNote(NoteVisibility.SHARED), author, "OBSERVER"),
    ).toBe(false);
  });
});

describe("canAuthorNoteVisibility", () => {
  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] satisfies CampaignRole[])(
    "%s can author every visibility level",
    (role) => {
      expect(canAuthorNoteVisibility(role, NoteVisibility.SHARED)).toBe(true);
      expect(canAuthorNoteVisibility(role, NoteVisibility.PRIVATE)).toBe(true);
      expect(canAuthorNoteVisibility(role, NoteVisibility.TARGETED)).toBe(true);
    },
  );

  it("a PLAYER can author SHARED and PRIVATE but not TARGETED", () => {
    expect(canAuthorNoteVisibility("PLAYER", NoteVisibility.SHARED)).toBe(true);
    expect(canAuthorNoteVisibility("PLAYER", NoteVisibility.PRIVATE)).toBe(
      true,
    );
    expect(canAuthorNoteVisibility("PLAYER", NoteVisibility.TARGETED)).toBe(
      false,
    );
  });

  it("an OBSERVER cannot author any visibility", () => {
    expect(canAuthorNoteVisibility("OBSERVER", NoteVisibility.SHARED)).toBe(
      false,
    );
  });
});

describe("canViewNoteRecord", () => {
  const record = (visibility: NoteVisibility, recipientIds: string[] = []) => ({
    authorId: "author",
    visibility,
    recipientIds,
  });

  it("lets the author read every visibility", () => {
    for (const visibility of Object.values(NoteVisibility)) {
      expect(canViewNoteRecord(record(visibility), "author", "PLAYER")).toBe(
        true,
      );
    }
  });

  it("keeps a PRIVATE note to the Storyteller tier", () => {
    expect(
      canViewNoteRecord(record(NoteVisibility.PRIVATE), "other", "PLAYER"),
    ).toBe(false);
    expect(
      canViewNoteRecord(record(NoteVisibility.PRIVATE), "other", "STORYTELLER"),
    ).toBe(true);
  });

  it("keeps a TARGETED note to its recipients", () => {
    const handout = record(NoteVisibility.TARGETED, ["recipient"]);
    expect(canViewNoteRecord(handout, "recipient", "PLAYER")).toBe(true);
    expect(canViewNoteRecord(handout, "other", "PLAYER")).toBe(false);
    expect(canViewNoteRecord(handout, "other", "STORYTELLER")).toBe(false);
  });

  it("reads a TARGETED note with no recipients left as PRIVATE", () => {
    const orphaned = record(NoteVisibility.TARGETED);
    expect(canViewNoteRecord(orphaned, "other", "PLAYER")).toBe(false);
    expect(canViewNoteRecord(orphaned, "other", "STORYTELLER")).toBe(true);
  });

  it("agrees with canViewNote on the aggregate", () => {
    for (const visibility of Object.values(NoteVisibility)) {
      const note = makeNote(visibility);
      const asRecord = {
        authorId: note.AuthorId.toString(),
        visibility: note.Visibility,
        recipientIds: note.RecipientIds.map((id) => id.toString()),
      };
      for (const viewer of [author, recipient, outsider]) {
        for (const role of ["PLAYER", "STORYTELLER"] as CampaignRole[]) {
          expect(canViewNoteRecord(asRecord, viewer.toString(), role)).toBe(
            canViewNote(note, viewer, role),
          );
        }
      }
    }
  });
});
