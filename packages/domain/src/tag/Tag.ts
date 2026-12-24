import { normalizeDisplayText } from "../shared/displayName";
import { ValidationError } from "../shared";
import { TagId } from "./TagId";

export interface CreateTagProps {
  campaignId: string;
  name: string;
}

export interface RehydrateTagProps {
  id: TagId;
  campaignId: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export class Tag {
  private constructor(
    private readonly idValue: TagId,
    private readonly campaignIdValue: string,
    private nameValue: string,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {}

  static create(props: CreateTagProps): Tag {
    return new Tag(
      TagId.create(),
      props.campaignId,
      Tag.normalize(props.name),
      new Date(),
      new Date(),
    );
  }

  /**
   * Trusts the stored name as-is. Re-normalizing here meant every change to
   * `normalize` silently rewrote what old rows read back as — or, for a name
   * the new rule empties (one made only of a zero-width space), threw on read
   * and broke every query that lists the campaign's tags. Normalization is a
   * write-time rule; existing rows are brought in line by a data fix
   * (packages/database's `backfill:tag-names`), never by the read path.
   */
  static rehydrate(props: RehydrateTagProps): Tag {
    return new Tag(
      props.id,
      props.campaignId,
      props.name,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): TagId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get Name(): string {
    return this.nameValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  rename(name: string): void {
    this.nameValue = Tag.normalize(name);
    this.updatedAtValue = new Date();
  }

  /**
   * Cleans a tag name the same way Tag storage does — `normalizeDisplayText`,
   * every internal whitespace run collapsed to one space, then lowercased —
   * so callers can look up an existing tag by a not-yet-normalized name (e.g.
   * user input) before deciding whether to create a new one. "Red  Herring",
   * "red\therring" and "red herring" are one tag.
   *
   * Changing this rule changes which stored names a lookup can find, so it
   * needs a matching data fix (see packages/database's
   * `backfill:tag-names`).
   */
  static normalize(name: string): string {
    const trimmed = Tag.cleanName(name);

    if (!trimmed) {
      throw new ValidationError("Tag name cannot be empty.");
    }

    if (trimmed.length > 255) {
      throw new ValidationError("Tag name cannot exceed 255 characters.");
    }

    return trimmed;
  }

  /**
   * The cleaning half of `normalize`, without its validation: may return ""
   * or an over-long name. For a data fix that must decide what to do with a
   * stored row the current rule rejects, rather than throw on it.
   */
  static cleanName(name: string): string {
    return normalizeDisplayText(name).replace(/\s+/gu, " ").toLocaleLowerCase();
  }
}
