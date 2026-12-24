import { normalizeDisplayText } from "../shared/displayName";
import {
  assertUploadedFileUrl,
  isServableUploadedFileUrl,
  ValidationError,
} from "../shared";
import { EventId } from "./EventId";
import { EventVisibility } from "./EventVisibility";
import { assertDisplayName, assertOptionalText } from "../shared/textRules";

export interface CreateEventProps {
  campaignId: string;
  sessionId?: string | null;
  title: string;
  description?: string | null;
  occurredAt: string;
  visibility?: EventVisibility;
  image?: string | null;
  // Required rather than defaulted: the position of a new event depends on
  // what is already on the timeline, which only the service can see (it reads
  // EventRepository.findMaxSortOrder). A default here would silently collide
  // every new event onto the same number.
  sortOrder: number;
}

export interface RehydrateEventProps {
  id: EventId;
  campaignId: string;
  sessionId: string | null;
  title: string;
  description: string | null;
  occurredAt: string;
  visibility: EventVisibility;
  sortOrder: number;
  image: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * The most participants one event may carry. Nothing else bounded it, and the
 * timeline reads every event's participants at once, so one event with
 * thousands of them made that read as large as a writer cared to make it.
 */
export const MAX_EVENT_PARTICIPANTS = 100;

export class Event {
  private constructor(
    private readonly idValue: EventId,
    private readonly campaignIdValue: string,
    private sessionIdValue: string | null,
    private titleValue: string,
    private descriptionValue: string | null,
    private occurredAtValue: string,
    private visibilityValue: EventVisibility,
    private sortOrderValue: number,
    private imageValue: string | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    this.validateTitle(titleValue);
    this.validateDescription(descriptionValue);
    this.validateOccurredAt(occurredAtValue);
    this.validateSortOrder(sortOrderValue);
    this.validateImage(imageValue);
  }

  static create(props: CreateEventProps): Event {
    return new Event(
      EventId.create(),
      props.campaignId,
      props.sessionId ?? null,
      normalizeDisplayText(props.title),
      props.description ?? null,
      props.occurredAt,
      props.visibility ?? EventVisibility.PUBLIC,
      props.sortOrder,
      props.image ?? null,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateEventProps): Event {
    return new Event(
      props.id,
      props.campaignId,
      props.sessionId,
      props.title,
      props.description,
      props.occurredAt,
      props.visibility,
      props.sortOrder,
      // Dropped rather than rejected when unservable, mirroring
      // Entity.rehydrate: the value comes straight off a persisted row (the
      // campaign-clone path writes through Prisma), and refusing to load the
      // whole timeline over one bad path would be the worse failure.
      Event.isServableImage(props.image) ? props.image : null,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): EventId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get SessionId(): string | null {
    return this.sessionIdValue;
  }

  get Title(): string {
    return this.titleValue;
  }

  get Description(): string | null {
    return this.descriptionValue;
  }

  get OccurredAt(): string {
    return this.occurredAtValue;
  }

  get Visibility(): EventVisibility {
    return this.visibilityValue;
  }

  /**
   * Where this sits on the campaign's timeline — lower is earlier. The sole
   * sort key; `occurredAt` is a label the Storyteller writes for readers and
   * nothing orders by it (see EventOrdering, and PrismaEventRepository's
   * orderBy).
   */
  get SortOrder(): number {
    return this.sortOrderValue;
  }

  /** A `/uploads/<eventId>/…` path, or null. Never an arbitrary URL. */
  get Image(): string | null {
    return this.imageValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  changeTitle(title: string): void {
    this.validateTitle(title);

    this.titleValue = normalizeDisplayText(title);
    this.updatedAtValue = new Date();
  }

  changeDescription(description: string | null): void {
    this.validateDescription(description);

    this.descriptionValue = description;
    this.updatedAtValue = new Date();
  }

  changeOccurredAt(occurredAt: string): void {
    this.validateOccurredAt(occurredAt);

    this.occurredAtValue = occurredAt;
    this.updatedAtValue = new Date();
  }

  changeSortOrder(sortOrder: number): void {
    this.validateSortOrder(sortOrder);

    this.sortOrderValue = sortOrder;
    this.updatedAtValue = new Date();
  }

  changeVisibility(visibility: EventVisibility): void {
    this.visibilityValue = visibility;
    this.updatedAtValue = new Date();
  }

  changeSession(sessionId: string | null): void {
    this.sessionIdValue = sessionId;
    this.updatedAtValue = new Date();
  }

  changeImage(image: string | null): void {
    this.validateImage(image);

    this.imageValue = image;
    this.updatedAtValue = new Date();
  }

  private validateTitle(title: string): void {
    assertDisplayName(title, "Event title");
  }

  private validateDescription(description: string | null): void {
    assertOptionalText(description, "Event description");
  }

  // 1-based, matching CounterStep.index — there is no "zeroth" event, and a
  // 1-based run reads the same in the database as it does in the UI. The
  // aggregate does not enforce uniqueness or contiguity across the campaign:
  // that spans rows it cannot see, and is EventOrdering's job.
  private validateSortOrder(sortOrder: number): void {
    if (!Number.isInteger(sortOrder)) {
      throw new ValidationError("Event sortOrder must be an integer.");
    }

    if (sortOrder < 1) {
      throw new ValidationError("Event sortOrder must be at least 1.");
    }
  }

  private validateOccurredAt(occurredAt: string): void {
    if (!occurredAt.trim()) {
      throw new ValidationError("Event occurredAt cannot be empty.");
    }

    if (occurredAt.length > 255) {
      throw new ValidationError(
        "Event occurredAt cannot exceed 255 characters.",
      );
    }
  }

  // Only ever a path this API served. See shared/uploadedFileUrl: an
  // arbitrary URL here would turn every campaign member who opens the event
  // into a beacon back to a host the writer controls.
  private validateImage(image: string | null): void {
    assertUploadedFileUrl(image, "Event image");
  }

  private static isServableImage(image: string | null): boolean {
    return image === null || isServableUploadedFileUrl(image);
  }
}
