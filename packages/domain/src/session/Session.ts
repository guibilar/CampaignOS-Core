import { ValidationError } from "../shared";
import { SessionId } from "./SessionId";
import { SessionStatus } from "./SessionStatus";
import { SessionVisibility } from "./SessionVisibility";

export interface CreateSessionProps {
  campaignId: string;
  sessionNumber: number;
  date: Date;
  summary?: string | null;
}

export interface RehydrateSessionProps {
  id: SessionId;
  campaignId: string;
  sessionNumber: number;
  date: Date;
  summary: string | null;
  status: SessionStatus;
  visibility: SessionVisibility;
  createdAt: Date;
  updatedAt: Date;
}

/** The longest recap a session may carry; the web form caps its input at this too. */
export const MAX_SESSION_SUMMARY_LENGTH = 1000;

export class Session {
  private constructor(
    private readonly idValue: SessionId,
    private readonly campaignIdValue: string,
    private readonly sessionNumberValue: number,
    private dateValue: Date,
    private summaryValue: string | null,
    private statusValue: SessionStatus,
    private visibilityValue: SessionVisibility,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    this.validateSessionNumber(sessionNumberValue);
    this.validateSummary(summaryValue);
  }

  static create(props: CreateSessionProps): Session {
    return new Session(
      SessionId.create(),
      props.campaignId,
      props.sessionNumber,
      props.date,
      props.summary ?? null,
      SessionStatus.NEW,
      SessionVisibility.PUBLIC,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateSessionProps): Session {
    return new Session(
      props.id,
      props.campaignId,
      props.sessionNumber,
      props.date,
      props.summary,
      props.status,
      props.visibility,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): SessionId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get SessionNumber(): number {
    return this.sessionNumberValue;
  }

  get Date(): Date {
    return this.dateValue;
  }

  get Summary(): string | null {
    return this.summaryValue;
  }

  get Status(): SessionStatus {
    return this.statusValue;
  }

  get Visibility(): SessionVisibility {
    return this.visibilityValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  changeDate(date: Date): void {
    this.dateValue = date;
    this.updatedAtValue = new Date();
  }

  changeSummary(summary: string | null): void {
    this.validateSummary(summary);

    this.summaryValue = summary;
    this.updatedAtValue = new Date();
  }

  start(): void {
    if (
      this.statusValue !== SessionStatus.NEW &&
      this.statusValue !== SessionStatus.PAUSED
    ) {
      throw new ValidationError("Only a new or paused session can be started.");
    }

    this.statusValue = SessionStatus.IN_PROGRESS;
    this.updatedAtValue = new Date();
  }

  pause(): void {
    if (this.statusValue !== SessionStatus.IN_PROGRESS) {
      throw new ValidationError("Only a session in progress can be paused.");
    }

    this.statusValue = SessionStatus.PAUSED;
    this.updatedAtValue = new Date();
  }

  finalize(): void {
    if (this.statusValue === SessionStatus.FINALIZED) {
      throw new ValidationError("A finalized session cannot be reopened.");
    }

    this.statusValue = SessionStatus.FINALIZED;
    this.updatedAtValue = new Date();
  }

  changeVisibility(visibility: SessionVisibility): void {
    this.visibilityValue = visibility;
    this.updatedAtValue = new Date();
  }

  private validateSessionNumber(sessionNumber: number): void {
    if (!Number.isInteger(sessionNumber) || sessionNumber < 1) {
      throw new ValidationError("Session number must be a positive integer.");
    }
  }

  private validateSummary(summary: string | null): void {
    if (summary === null) {
      return;
    }

    if (summary.length > MAX_SESSION_SUMMARY_LENGTH) {
      throw new ValidationError(
        `Session summary cannot exceed ${MAX_SESSION_SUMMARY_LENGTH} characters.`,
      );
    }
  }
}
