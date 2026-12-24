import { describe, expect, it } from "vitest";
import { ChatMessage } from "./ChatMessage";
import { ChatMessageId } from "./ChatMessageId";
import { ChatMessageVisibility } from "./ChatMessageVisibility";

const validProps = {
  campaignId: "campaign-1",
  authorUserId: "user-1",
  body: "The door is unlocked.",
};

describe("ChatMessage", () => {
  it("sends a message with a generated id and createdAt", () => {
    const before = Date.now();
    const message = ChatMessage.send(validProps);

    expect(message.CampaignId).toBe("campaign-1");
    expect(message.AuthorUserId).toBe("user-1");
    expect(message.Body).toBe("The door is unlocked.");
    expect(message.Id.toString()).toBeTruthy();
    expect(message.CreatedAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("trims the body on send", () => {
    const message = ChatMessage.send({
      ...validProps,
      body: "  I ready my revolver.  ",
    });

    expect(message.Body).toBe("I ready my revolver.");
  });

  it.each(["", "   ", "\n\t"])("rejects a blank body (%j)", (body) => {
    expect(() => ChatMessage.send({ ...validProps, body })).toThrow(
      "Chat message cannot be empty.",
    );
  });

  it("rejects a body longer than 2000 characters", () => {
    expect(() =>
      ChatMessage.send({ ...validProps, body: "a".repeat(2001) }),
    ).toThrow("Chat message cannot exceed 2000 characters.");
  });

  it("accepts a body of exactly 2000 characters", () => {
    const message = ChatMessage.send({ ...validProps, body: "a".repeat(2000) });

    expect(message.Body).toHaveLength(2000);
  });

  it.each(["campaignId", "authorUserId"] as const)(
    "rejects an empty %s",
    (field) => {
      expect(() => ChatMessage.send({ ...validProps, [field]: "  " })).toThrow(
        "is required.",
      );
    },
  );

  it("defaults to PARTY with no recipients", () => {
    const sent = ChatMessage.send(validProps);

    expect(sent.Visibility).toBe(ChatMessageVisibility.PARTY);
    expect(sent.RecipientUserIds).toEqual([]);
  });

  it("sends a Storyteller-channel message", () => {
    const sent = ChatMessage.send({
      ...validProps,
      visibility: ChatMessageVisibility.STORYTELLER,
    });

    expect(sent.Visibility).toBe(ChatMessageVisibility.STORYTELLER);
  });

  it("sends a whisper with recipients", () => {
    const sent = ChatMessage.send({
      ...validProps,
      visibility: ChatMessageVisibility.WHISPER,
      recipientUserIds: ["user-2", "user-3"],
    });

    expect(sent.RecipientUserIds).toEqual(["user-2", "user-3"]);
  });

  it("deduplicates recipients so one person cannot be addressed twice", () => {
    const sent = ChatMessage.send({
      ...validProps,
      visibility: ChatMessageVisibility.WHISPER,
      recipientUserIds: ["user-2", "user-2", "user-3"],
    });

    expect(sent.RecipientUserIds).toEqual(["user-2", "user-3"]);
  });

  // A whisper nobody receives is a bug, not a private note.
  it("rejects a whisper with no recipients", () => {
    expect(() =>
      ChatMessage.send({
        ...validProps,
        visibility: ChatMessageVisibility.WHISPER,
      }),
    ).toThrow("A whisper needs at least one recipient.");
  });

  it("rejects more than 20 recipients", () => {
    expect(() =>
      ChatMessage.send({
        ...validProps,
        visibility: ChatMessageVisibility.WHISPER,
        recipientUserIds: Array.from({ length: 21 }, (_, i) => `user-${i}`),
      }),
    ).toThrow("A whisper cannot have more than 20 recipients.");
  });

  // Recipients on a non-whisper are rows no filter ever reads — how a "why is
  // this whisper public" bug starts.
  it.each([ChatMessageVisibility.PARTY, ChatMessageVisibility.STORYTELLER])(
    "rejects recipients on a %s message",
    (visibility) => {
      expect(() =>
        ChatMessage.send({
          ...validProps,
          visibility,
          recipientUserIds: ["user-2"],
        }),
      ).toThrow("Only a whisper can have recipients.");
    },
  );

  it("rejects a blank recipient id", () => {
    expect(() =>
      ChatMessage.send({
        ...validProps,
        visibility: ChatMessageVisibility.WHISPER,
        recipientUserIds: ["  "],
      }),
    ).toThrow("Recipient user id is required.");
  });

  it("rehydrates preserving id, body and createdAt", () => {
    const id = ChatMessageId.create();
    const createdAt = new Date("2024-01-01T00:00:00.000Z");

    const message = ChatMessage.rehydrate({
      id,
      campaignId: "campaign-1",
      authorUserId: "user-1",
      body: "  spacing preserved  ",
      visibility: ChatMessageVisibility.PARTY,
      recipientUserIds: [],
      createdAt,
      inCharacter: false,
      inCharacter: false,
      editedAt: null,
      deletedAt: null,
    });

    expect(message.Id.equals(id)).toBe(true);
    // Rehydration does not re-trim: what was stored is what was said.
    expect(message.Body).toBe("  spacing preserved  ");
    expect(message.CreatedAt).toBe(createdAt);
  });

  it("exposes a cursor pairing its own createdAt with its id", () => {
    const id = ChatMessageId.create();
    const createdAt = new Date("2024-03-04T05:06:07.008Z");

    const message = ChatMessage.rehydrate({
      id,
      campaignId: "campaign-1",
      authorUserId: "user-1",
      body: "hello",
      visibility: ChatMessageVisibility.PARTY,
      recipientUserIds: [],
      createdAt,
      inCharacter: false,
      inCharacter: false,
      editedAt: null,
      deletedAt: null,
    });

    expect(message.Cursor).toEqual({ createdAt, id: id.toString() });
    expect(message.EncodedCursor).toBe(
      `2024-03-04T05:06:07.008Z|${id.toString()}`,
    );
  });
});

describe("ChatMessage editing", () => {
  it("replaces the body and stamps editedAt", () => {
    const message = ChatMessage.send(validProps);

    expect(message.EditedAt).toBeNull();

    message.edit("The door is bolted.");

    expect(message.Body).toBe("The door is bolted.");
    expect(message.EditedAt).toBeInstanceOf(Date);
  });

  it("trims an edited body and holds it to the send rules", () => {
    const message = ChatMessage.send(validProps);

    message.edit("  bolted  ");
    expect(message.Body).toBe("bolted");

    expect(() => message.edit("   ")).toThrow(/cannot be empty/);
    expect(() => message.edit("x".repeat(2001))).toThrow(/2000/);
    // The rejected edits left the last good one standing.
    expect(message.Body).toBe("bolted");
  });

  it("refuses to edit a retracted message", () => {
    const message = ChatMessage.send(validProps);
    message.delete();

    expect(() => message.edit("back from the dead")).toThrow(
      /deleted message cannot be edited/,
    );
  });
});

describe("ChatMessage deletion", () => {
  it("keeps the row and drops the text", () => {
    const message = ChatMessage.send(validProps);
    const cursorBefore = message.EncodedCursor;

    message.delete();

    expect(message.isDeleted()).toBe(true);
    expect(message.Body).toBe("");
    expect(message.DeletedAt).toBeInstanceOf(Date);
    // Its place in the feed is exactly where it was — the whole point of a
    // tombstone over a hole.
    expect(message.EncodedCursor).toBe(cursorBefore);
    expect(message.Visibility).toBe(ChatMessageVisibility.PARTY);
  });

  it("keeps a whisper's recipients, so the delete reaches the same people", () => {
    const whisper = ChatMessage.send({
      ...validProps,
      visibility: ChatMessageVisibility.WHISPER,
      recipientUserIds: ["user-2", "user-3"],
    });

    whisper.delete();

    expect(whisper.RecipientUserIds).toEqual(["user-2", "user-3"]);
    expect(whisper.Visibility).toBe(ChatMessageVisibility.WHISPER);
  });

  it("is idempotent, keeping the first deletion's timestamp", () => {
    const message = ChatMessage.send(validProps);

    message.delete();
    const first = message.DeletedAt;
    message.delete();

    expect(message.DeletedAt).toBe(first);
  });

  it("rehydrates a tombstone despite its empty body", () => {
    const deletedAt = new Date("2024-01-02T00:00:00.000Z");
    const message = ChatMessage.rehydrate({
      id: ChatMessageId.create(),
      campaignId: "campaign-1",
      authorUserId: "user-1",
      body: "",
      visibility: ChatMessageVisibility.PARTY,
      recipientUserIds: [],
      createdAt: new Date("2024-01-01T00:00:00.000Z"),
      inCharacter: false,
      inCharacter: false,
      editedAt: null,
      deletedAt,
    });

    expect(message.isDeleted()).toBe(true);
    expect(message.Body).toBe("");
  });
});

describe("ChatMessage.RevisedAt", () => {
  it("is null until the message changes", () => {
    expect(ChatMessage.send(validProps).RevisedAt).toBeNull();
  });

  it("follows the edit, then the deletion that supersedes it", () => {
    const message = ChatMessage.send(validProps);

    message.edit("corrected");
    expect(message.RevisedAt).toBe(message.EditedAt);

    message.delete();
    // A delete always follows the edits it came after, so the deletion is the
    // later of the two and the one a reconnecting client must compare against.
    expect(message.RevisedAt).toBe(message.DeletedAt);
  });
});

describe("ChatMessage in-character flag", () => {
  it("defaults to out of character", () => {
    expect(ChatMessage.send(validProps).InCharacter).toBe(false);
  });

  it("carries the choice when one is made", () => {
    expect(
      ChatMessage.send({ ...validProps, inCharacter: true }).InCharacter,
    ).toBe(true);
  });

  /**
   * The whole point of the flag: it is a second axis with no interaction with
   * `visibility`. An NPC speaking behind the Storyteller's screen is in
   * character on a Storyteller channel; a character can whisper. If either
   * combination ever starts throwing, a rendering flag has quietly become an
   * access rule.
   */
  it.each([
    ChatMessageVisibility.PARTY,
    ChatMessageVisibility.STORYTELLER,
    ChatMessageVisibility.WHISPER,
  ])("is accepted in character at %s", (visibility) => {
    const message = ChatMessage.send({
      ...validProps,
      visibility,
      inCharacter: true,
      recipientUserIds:
        visibility === ChatMessageVisibility.WHISPER ? ["user-2"] : undefined,
    });

    expect(message.InCharacter).toBe(true);
    expect(message.Visibility).toBe(visibility);
  });

  // Fixed at send time. An edit corrects wording, not which mouth it came
  // from — a message in the wrong register is one to retract and say again.
  it("survives an edit and a retraction unchanged", () => {
    const message = ChatMessage.send({ ...validProps, inCharacter: true });

    message.edit("I draw my revolver instead.");
    expect(message.InCharacter).toBe(true);

    message.delete();
    expect(message.InCharacter).toBe(true);
  });
});
