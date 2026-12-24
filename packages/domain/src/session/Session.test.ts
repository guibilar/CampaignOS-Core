import { describe, expect, it } from "vitest";
import { Session } from "./Session";
import { SessionId } from "./SessionId";
import { SessionStatus } from "./SessionStatus";
import { SessionVisibility } from "./SessionVisibility";

const validProps = {
  campaignId: "campaign-1",
  sessionNumber: 1,
  date: new Date("2024-01-01T00:00:00Z"),
  summary: "The party arrived in town.",
};

describe("Session", () => {
  it("creates a session with defaults", () => {
    const session = Session.create(validProps);

    expect(session.CampaignId).toBe(validProps.campaignId);
    expect(session.SessionNumber).toBe(validProps.sessionNumber);
    expect(session.Date).toBe(validProps.date);
    expect(session.Summary).toBe(validProps.summary);
    expect(session.Status).toBe(SessionStatus.NEW);
    expect(session.Visibility).toBe(SessionVisibility.PUBLIC);
  });

  it("defaults summary to null when omitted", () => {
    const session = Session.create({
      campaignId: "campaign-1",
      sessionNumber: 1,
      date: new Date("2024-01-01T00:00:00Z"),
    });

    expect(session.Summary).toBeNull();
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = SessionId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const session = Session.rehydrate({
      id,
      campaignId: validProps.campaignId,
      sessionNumber: validProps.sessionNumber,
      date: validProps.date,
      summary: null,
      status: SessionStatus.IN_PROGRESS,
      visibility: SessionVisibility.PRIVATE,
      createdAt,
      updatedAt,
    });

    expect(session.Id.equals(id)).toBe(true);
    expect(session.CreatedAt).toBe(createdAt);
    expect(session.UpdatedAt).toBe(updatedAt);
    expect(session.Status).toBe(SessionStatus.IN_PROGRESS);
    expect(session.Visibility).toBe(SessionVisibility.PRIVATE);
  });

  it.each([0, -1, 1.5])(
    "rejects a non-positive-integer session number %j",
    (sessionNumber) => {
      expect(() => Session.create({ ...validProps, sessionNumber })).toThrow(
        "Session number must be a positive integer.",
      );
    },
  );

  it("rejects a summary longer than 1000 characters", () => {
    expect(() =>
      Session.create({ ...validProps, summary: "a".repeat(1001) }),
    ).toThrow("Session summary cannot exceed 1000 characters.");
  });

  it("changes date and summary", () => {
    const session = Session.create(validProps);
    const newDate = new Date("2024-03-01T00:00:00Z");

    session.changeDate(newDate);
    session.changeSummary("Updated summary");

    expect(session.Date).toBe(newDate);
    expect(session.Summary).toBe("Updated summary");
  });

  it("rejects changing summary to one longer than 1000 characters", () => {
    const session = Session.create(validProps);

    expect(() => session.changeSummary("a".repeat(1001))).toThrow(
      "Session summary cannot exceed 1000 characters.",
    );
  });

  describe("start", () => {
    it.each([SessionStatus.NEW, SessionStatus.PAUSED])(
      "transitions from %s to IN_PROGRESS",
      (status) => {
        const session = makeSessionWithStatus(status);

        session.start();

        expect(session.Status).toBe(SessionStatus.IN_PROGRESS);
      },
    );

    it.each([SessionStatus.IN_PROGRESS, SessionStatus.FINALIZED])(
      "rejects starting from %s",
      (status) => {
        const session = makeSessionWithStatus(status);

        expect(() => session.start()).toThrow(
          "Only a new or paused session can be started.",
        );
      },
    );
  });

  describe("pause", () => {
    it("transitions from IN_PROGRESS to PAUSED", () => {
      const session = makeSessionWithStatus(SessionStatus.IN_PROGRESS);

      session.pause();

      expect(session.Status).toBe(SessionStatus.PAUSED);
    });

    it.each([SessionStatus.NEW, SessionStatus.PAUSED, SessionStatus.FINALIZED])(
      "rejects pausing from %s",
      (status) => {
        const session = makeSessionWithStatus(status);

        expect(() => session.pause()).toThrow(
          "Only a session in progress can be paused.",
        );
      },
    );
  });

  describe("finalize", () => {
    it.each([
      SessionStatus.NEW,
      SessionStatus.IN_PROGRESS,
      SessionStatus.PAUSED,
    ])("transitions from %s to FINALIZED", (status) => {
      const session = makeSessionWithStatus(status);

      session.finalize();

      expect(session.Status).toBe(SessionStatus.FINALIZED);
    });

    it("rejects finalizing an already finalized session", () => {
      const session = makeSessionWithStatus(SessionStatus.FINALIZED);

      expect(() => session.finalize()).toThrow(
        "A finalized session cannot be reopened.",
      );
    });
  });

  describe("changeVisibility", () => {
    it("changes visibility", () => {
      const session = Session.create(validProps);

      session.changeVisibility(SessionVisibility.PRIVATE);

      expect(session.Visibility).toBe(SessionVisibility.PRIVATE);
    });

    it("allows changing visibility on a finalized session", () => {
      const session = makeSessionWithStatus(SessionStatus.FINALIZED);

      session.changeVisibility(SessionVisibility.PRIVATE);

      expect(session.Visibility).toBe(SessionVisibility.PRIVATE);
      expect(session.Status).toBe(SessionStatus.FINALIZED);
    });
  });
});

function makeSessionWithStatus(status: SessionStatus): Session {
  return Session.rehydrate({
    id: SessionId.create(),
    campaignId: validProps.campaignId,
    sessionNumber: validProps.sessionNumber,
    date: validProps.date,
    summary: validProps.summary,
    status,
    visibility: SessionVisibility.PUBLIC,
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-01T00:00:00Z"),
  });
}
