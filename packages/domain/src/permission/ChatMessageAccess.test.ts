import { describe, expect, it } from "vitest";
import {
  canAuthorChatMessageVisibility,
  canDeleteChatMessage,
  canEditChatMessage,
  canViewChatMessage,
  filterChatMessagesByVisibility,
} from "./ChatMessageAccess";
import { ChatMessage, ChatMessageVisibility } from "../chatMessage";
import type { CampaignRole } from "../campaignMember";

const AUTHOR = "author-1";
const RECIPIENT = "recipient-1";
const BYSTANDER = "bystander-1";

const ROLES: CampaignRole[] = [
  "OWNER",
  "STORYTELLER",
  "CO_STORYTELLER",
  "PLAYER",
  "OBSERVER",
];

function message(
  visibility: ChatMessageVisibility,
  recipientUserIds: string[] = [],
) {
  return ChatMessage.send({
    campaignId: "campaign-1",
    authorUserId: AUTHOR,
    body: "the bolt is warm",
    visibility,
    recipientUserIds,
  });
}

describe("canViewChatMessage — PARTY", () => {
  it.each(ROLES)("is readable by %s", (role) => {
    expect(
      canViewChatMessage(message(ChatMessageVisibility.PARTY), BYSTANDER, role),
    ).toBe(true);
  });
});

describe("canViewChatMessage — STORYTELLER", () => {
  it.each([
    ["OWNER", true],
    ["STORYTELLER", true],
    ["CO_STORYTELLER", true],
    ["PLAYER", false],
    ["OBSERVER", false],
  ] satisfies Array<[CampaignRole, boolean]>)(
    "is readable by %s: %s",
    (role, expected) => {
      expect(
        canViewChatMessage(
          message(ChatMessageVisibility.STORYTELLER),
          BYSTANDER,
          role,
        ),
      ).toBe(expected);
    },
  );

  // The reason this is a role check and not a recipient list: demotion has to
  // take the history away too, not just the future.
  it("stops being readable once a Co-Storyteller is demoted", () => {
    const storytellerMessage = message(ChatMessageVisibility.STORYTELLER);

    expect(
      canViewChatMessage(storytellerMessage, BYSTANDER, "CO_STORYTELLER"),
    ).toBe(true);
    expect(canViewChatMessage(storytellerMessage, BYSTANDER, "PLAYER")).toBe(
      false,
    );
  });
});

describe("canViewChatMessage — WHISPER", () => {
  it("is readable by a recipient", () => {
    expect(
      canViewChatMessage(
        message(ChatMessageVisibility.WHISPER, [RECIPIENT]),
        RECIPIENT,
        "PLAYER",
      ),
    ).toBe(true);
  });

  it.each(ROLES)("is not readable by a non-recipient %s", (role) => {
    expect(
      canViewChatMessage(
        message(ChatMessageVisibility.WHISPER, [RECIPIENT]),
        BYSTANDER,
        role,
      ),
    ).toBe(false);
  });

  // Deliberate: a Storyteller-tier role gets no override on a whisper between
  // players. "I quietly tell only Marcus" is a sentence a player is entitled
  // to say.
  it("is not readable by the Owner when they are not a recipient", () => {
    expect(
      canViewChatMessage(
        message(ChatMessageVisibility.WHISPER, [RECIPIENT]),
        BYSTANDER,
        "OWNER",
      ),
    ).toBe(false);
  });
});

describe("canViewChatMessage — the author", () => {
  it.each([
    ChatMessageVisibility.PARTY,
    ChatMessageVisibility.STORYTELLER,
    ChatMessageVisibility.WHISPER,
  ])("always sees their own %s message", (visibility) => {
    const recipients =
      visibility === ChatMessageVisibility.WHISPER ? [RECIPIENT] : [];

    // Role PLAYER even for the STORYTELLER message: an author demoted after
    // writing it still sees what they themselves typed.
    expect(
      canViewChatMessage(message(visibility, recipients), AUTHOR, "PLAYER"),
    ).toBe(true);
  });
});

describe("filterChatMessagesByVisibility", () => {
  it("keeps only what the viewer may read, in order", () => {
    const messages = [
      message(ChatMessageVisibility.PARTY),
      message(ChatMessageVisibility.STORYTELLER),
      message(ChatMessageVisibility.WHISPER, [RECIPIENT]),
      message(ChatMessageVisibility.WHISPER, [BYSTANDER]),
    ];

    const visible = filterChatMessagesByVisibility(
      messages,
      BYSTANDER,
      "PLAYER",
    );

    expect(visible.map((m) => m.Visibility)).toEqual([
      ChatMessageVisibility.PARTY,
      ChatMessageVisibility.WHISPER,
    ]);
    expect(visible[1].RecipientUserIds).toEqual([BYSTANDER]);
  });
});

describe("canAuthorChatMessageVisibility", () => {
  it.each([
    ["OWNER", true],
    ["STORYTELLER", true],
    ["CO_STORYTELLER", true],
    ["PLAYER", false],
    ["OBSERVER", false],
  ] satisfies Array<[CampaignRole, boolean]>)(
    "%s may author a STORYTELLER message: %s",
    (role, expected) => {
      expect(
        canAuthorChatMessageVisibility(role, ChatMessageVisibility.STORYTELLER),
      ).toBe(expected);
    },
  );

  // The divergence from canAuthorNoteVisibility, which reserves TARGETED
  // notes for the Storyteller tier. A handout is a Storyteller tool; a
  // whisper is ordinary play.
  it.each(ROLES)("%s may author a WHISPER", (role) => {
    expect(
      canAuthorChatMessageVisibility(role, ChatMessageVisibility.WHISPER),
    ).toBe(true);
  });

  it.each(ROLES)("%s may author a PARTY message", (role) => {
    expect(
      canAuthorChatMessageVisibility(role, ChatMessageVisibility.PARTY),
    ).toBe(true);
  });
});

describe("canEditChatMessage", () => {
  it("lets the author correct their own message", () => {
    expect(
      canEditChatMessage(message(ChatMessageVisibility.PARTY), AUTHOR),
    ).toBe(true);
  });

  // No role can edit someone else's words. Deleting a message removes a line
  // from the log; editing one replaces it, and a Storyteller who can put words in a
  // player's mouth is a different product.
  it("refuses everyone else, whatever their role", () => {
    expect(
      canEditChatMessage(message(ChatMessageVisibility.PARTY), BYSTANDER),
    ).toBe(false);
  });
});

describe("canDeleteChatMessage", () => {
  it.each(ROLES)("lets the author retract their own message as %s", (role) => {
    expect(
      canDeleteChatMessage(message(ChatMessageVisibility.PARTY), AUTHOR, role),
    ).toBe(true);
  });

  it.each([
    ["OWNER", true],
    ["STORYTELLER", true],
    ["CO_STORYTELLER", true],
    ["PLAYER", false],
    ["OBSERVER", false],
  ] satisfies Array<[CampaignRole, boolean]>)(
    "%s may retract someone else's PARTY message: %s",
    (role, expected) => {
      expect(
        canDeleteChatMessage(
          message(ChatMessageVisibility.PARTY),
          BYSTANDER,
          role,
        ),
      ).toBe(expected);
    },
  );

  // The conjunction with canViewChatMessage, which is the half that matters:
  // the Storyteller tier cannot read others' whispers, so it cannot moderate
  // them either — and cannot use the attempt to learn that one exists.
  it.each(ROLES)("refuses %s a whisper they are not part of", (role) => {
    expect(
      canDeleteChatMessage(
        message(ChatMessageVisibility.WHISPER, [RECIPIENT]),
        BYSTANDER,
        role,
      ),
    ).toBe(false);
  });

  // A recipient can read it, but reading is not moderating: only the author
  // and a Storyteller who was actually addressed may retract it.
  it("refuses a plain recipient of a whisper", () => {
    expect(
      canDeleteChatMessage(
        message(ChatMessageVisibility.WHISPER, [RECIPIENT]),
        RECIPIENT,
        "PLAYER",
      ),
    ).toBe(false);
  });

  it("allows a Storyteller who was addressed by the whisper", () => {
    expect(
      canDeleteChatMessage(
        message(ChatMessageVisibility.WHISPER, [RECIPIENT]),
        RECIPIENT,
        "STORYTELLER",
      ),
    ).toBe(true);
  });
});
