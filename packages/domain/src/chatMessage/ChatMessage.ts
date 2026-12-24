import { ValidationError } from "../shared";
import { ChatMessageId } from "./ChatMessageId";
import type { ChatMessageCursor } from "./ChatMessageCursor";
import { encodeChatMessageCursor } from "./ChatMessageCursor";
import { ChatMessageVisibility } from "./ChatMessageVisibility";

// Long enough for a paragraph of in-character description, short enough that
// one message can't be used to push a megabyte through every open subscriber's
// stream at once. Note bodies are the place for long-form text; chat is not.
const MAX_BODY_LENGTH = 2000;
// A whisper is addressed to people at one table; past a handful it is a
// channel, and the recipient rows are written per message. High enough that no
// real table hits it, low enough to bound the join a single send produces.
const MAX_RECIPIENTS = 20;

export interface SendChatMessageProps {
  campaignId: string;
  authorUserId: string;
  body: string;
  visibility?: ChatMessageVisibility;
  // Only meaningful for WHISPER; see the constructor's invariant.
  recipientUserIds?: string[];
  // See the `InCharacter` getter. Defaults false, and has no invariant
  // against `visibility` — deliberately.
  inCharacter?: boolean;
}

export interface RehydrateChatMessageProps {
  id: ChatMessageId;
  campaignId: string;
  authorUserId: string;
  body: string;
  visibility: ChatMessageVisibility;
  recipientUserIds: string[];
  inCharacter: boolean;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
}

/**
 * One message in a campaign's party chat.
 *
 * Mutable in exactly two ways, and no further: an author may correct their own
 * wording (`edit`), and an author or a Storyteller-tier role may retract it
 * (`delete`). Everything else — who said it, when, and which channel it went
 * to — is fixed at send time, because those are the facts every reader's
 * visibility check is decided against and rewriting one retroactively would
 * change who was allowed to have read a message that has already been read.
 *
 * A delete is a **tombstone**, not a removal. The row keeps its position, its
 * `visibility` and its recipients, and loses only its body. Three things
 * depend on that: the `(createdAt, id)` cursor stays dense, so a paginating
 * client cannot mistake a retraction for a dropped event; the catch-up query
 * has a row to hand back at all, which a hard delete would leave it no way to
 * express; and the retraction event is filtered by the same
 * `canViewChatMessage` as the message was, so news that a whisper was deleted
 * reaches exactly the people who could read the whisper.
 */
export class ChatMessage {
  private constructor(
    private readonly idValue: ChatMessageId,
    private readonly campaignIdValue: string,
    private readonly authorUserIdValue: string,
    private bodyValue: string,
    private readonly visibilityValue: ChatMessageVisibility,
    private readonly recipientUserIdsValue: string[],
    private readonly inCharacterValue: boolean,
    private readonly createdAtValue: Date,
    private editedAtValue: Date | null,
    private deletedAtValue: Date | null,
  ) {
    this.validateId(campaignIdValue, "Campaign id");
    this.validateId(authorUserIdValue, "Author user id");
    // A tombstone's body is empty by design, so the non-empty rule is asserted
    // only where it is a rule: on a message that still has something to say.
    if (deletedAtValue === null) {
      this.validateBody(bodyValue);
    }
    this.validateRecipients(visibilityValue, recipientUserIdsValue);
  }

  static send(props: SendChatMessageProps): ChatMessage {
    return new ChatMessage(
      ChatMessageId.create(),
      props.campaignId,
      props.authorUserId,
      // Trimmed at the boundary so "   " is rejected as empty rather than
      // stored as whitespace, and so a body's length limit can't be dodged by
      // padding. Rehydration deliberately does not re-trim: what was stored is
      // what was said.
      props.body.trim(),
      props.visibility ?? ChatMessageVisibility.PARTY,
      // Deduplicated on the way in so a client sending the same recipient
      // twice cannot write two rows for one person, and so the "at least one
      // recipient" invariant counts people rather than entries.
      [...new Set(props.recipientUserIds ?? [])],
      props.inCharacter ?? false,
      new Date(),
      null,
      null,
    );
  }

  static rehydrate(props: RehydrateChatMessageProps): ChatMessage {
    return new ChatMessage(
      props.id,
      props.campaignId,
      props.authorUserId,
      props.body,
      props.visibility,
      props.recipientUserIds,
      props.inCharacter,
      props.createdAt,
      props.editedAt,
      props.deletedAt,
    );
  }

  get Id(): ChatMessageId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get AuthorUserId(): string {
    return this.authorUserIdValue;
  }

  get Body(): string {
    return this.bodyValue;
  }

  get Visibility(): ChatMessageVisibility {
    return this.visibilityValue;
  }

  get RecipientUserIds(): string[] {
    return [...this.recipientUserIdsValue];
  }

  /**
   * Whether this was said by a character rather than by the person playing
   * them — "I draw my revolver" against "sorry, I'd never say that".
   *
   * A **rendering flag, and nothing else.** It is a second axis alongside
   * `visibility`, with deliberately no interaction: nothing filters on it,
   * `canViewChatMessage` never reads it, and there is no invariant tying it to
   * a channel. A Storyteller message can be in character (an NPC speaking
   * behind the screen); a whisper can be either. Keeping the two apart is the
   * point — the moment a presentational boolean starts deciding who sees what,
   * it needs the same review as a filter that leaks plot when it is wrong.
   *
   * Defaults false, which is also what every message written before this
   * column existed is backfilled to. That is the reading that changes nothing:
   * out-of-character is the register with no distinct rendering, so history
   * looks exactly as it did.
   *
   * Fixed at send time and not editable. An edit corrects wording; a message
   * that turns out to be in the other register is a message to retract and say
   * again, not one to relabel under readers who have already read it.
   */
  get InCharacter(): boolean {
    return this.inCharacterValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  /**
   * When this message was last corrected, or null if it never was.
   *
   * Exposed rather than kept internal because an edit is shown *as* an edit:
   * a chat log whose lines can change silently is a log nobody can quote, and
   * the honest badge costs one nullable column.
   */
  get EditedAt(): Date | null {
    return this.editedAtValue;
  }

  get DeletedAt(): Date | null {
    return this.deletedAtValue;
  }

  /**
   * When this message last changed in any way, or null if it never has.
   *
   * The sync half of the two timestamps above, which are the *display* halves.
   * A reconnecting client asks "what changed while I was away", and neither
   * `editedAt` nor `deletedAt` answers that alone: a message edited and then
   * retracted has both set, and a query would have to compare against the
   * later of the two — which is not something an index can be built on.
   *
   * Derived rather than stored a third time on the aggregate. A delete always
   * follows an edit (`edit` refuses a tombstone), so the deletion is the later
   * of the two whenever both exist.
   */
  get RevisedAt(): Date | null {
    return this.deletedAtValue ?? this.editedAtValue;
  }

  isDeleted(): boolean {
    return this.deletedAtValue !== null;
  }

  /**
   * Replaces the body, under the same rules a send is held to.
   *
   * Refuses a retracted message: re-filling a tombstone would put text back on
   * every screen that has already been told it was withdrawn, and the author's
   * own client is the one place that would not notice.
   */
  edit(body: string): void {
    if (this.isDeleted()) {
      throw new ValidationError("A deleted message cannot be edited.");
    }

    const trimmed = body.trim();

    this.validateBody(trimmed);

    this.bodyValue = trimmed;
    this.editedAtValue = new Date();
  }

  /**
   * Retracts the message, keeping the row and dropping the text.
   *
   * The body is cleared here, in the domain, rather than redacted on the way
   * out: a per-viewer redaction is one forgotten call site away from serving
   * the withdrawn text to somebody, and "deleted" would then mean different
   * things in the feed, the catch-up query and the subscription.
   *
   * Idempotent — a second delete keeps the original timestamp, so two
   * moderators clicking at once do not race the badge to a later time.
   */
  delete(): void {
    if (this.isDeleted()) {
      return;
    }

    this.bodyValue = "";
    this.deletedAtValue = new Date();
  }

  /**
   * This message's own position in the newest-first feed — what a client sends
   * back as `before` to page past it. Derived from the message rather than
   * assembled by the caller so the two halves can never be mismatched.
   */
  get Cursor(): ChatMessageCursor {
    return { createdAt: this.createdAtValue, id: this.idValue.toString() };
  }

  get EncodedCursor(): string {
    return encodeChatMessageCursor(this.Cursor);
  }

  private validateId(value: string, label: string): void {
    if (!value.trim()) {
      throw new ValidationError(`${label} is required.`);
    }
  }

  /**
   * A WHISPER addressed to nobody is a bug, not a private note — the same rule
   * `Relationship.ts` already applies to a TARGETED relationship with no
   * recipients. The inverse matters just as much: recipients on a PARTY or
   * STORYTELLER message would be rows that no filter ever reads, which is how
   * a later "why is this whisper public" bug starts.
   */
  private validateRecipients(
    visibility: ChatMessageVisibility,
    recipientUserIds: string[],
  ): void {
    if (visibility === ChatMessageVisibility.WHISPER) {
      if (recipientUserIds.length === 0) {
        throw new ValidationError("A whisper needs at least one recipient.");
      }

      if (recipientUserIds.length > MAX_RECIPIENTS) {
        throw new ValidationError(
          `A whisper cannot have more than ${MAX_RECIPIENTS} recipients.`,
        );
      }

      for (const recipient of recipientUserIds) {
        this.validateId(recipient, "Recipient user id");
      }

      return;
    }

    if (recipientUserIds.length > 0) {
      throw new ValidationError("Only a whisper can have recipients.");
    }
  }

  private validateBody(body: string): void {
    if (!body.trim()) {
      throw new ValidationError("Chat message cannot be empty.");
    }

    if (body.length > MAX_BODY_LENGTH) {
      throw new ValidationError(
        `Chat message cannot exceed ${MAX_BODY_LENGTH} characters.`,
      );
    }
  }
}
