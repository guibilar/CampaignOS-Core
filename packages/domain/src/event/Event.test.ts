import { describe, expect, it } from "vitest";
import { Event } from "./Event";
import { EventId } from "./EventId";
import { EventVisibility } from "./EventVisibility";

const validProps = {
  campaignId: "campaign-1",
  sessionId: "session-1",
  title: "Goblin ambush",
  description: "The party was ambushed on the road.",
  occurredAt: "Day 1, before the storm",
  sortOrder: 1,
};

describe("Event", () => {
  it("creates an event with defaults", () => {
    const event = Event.create(validProps);

    expect(event.CampaignId).toBe(validProps.campaignId);
    expect(event.SessionId).toBe(validProps.sessionId);
    expect(event.Title).toBe(validProps.title);
    expect(event.Description).toBe(validProps.description);
    expect(event.OccurredAt).toBe(validProps.occurredAt);
    expect(event.SortOrder).toBe(validProps.sortOrder);
  });

  it("defaults sessionId and description to null when omitted", () => {
    const event = Event.create({
      campaignId: "campaign-1",
      title: "Goblin ambush",
      occurredAt: "Day 1, before the storm",
      sortOrder: 1,
    });

    expect(event.SessionId).toBeNull();
    expect(event.Description).toBeNull();
  });

  it("defaults visibility to PUBLIC when omitted", () => {
    expect(Event.create(validProps).Visibility).toBe(EventVisibility.PUBLIC);
  });

  it("creates an event with an explicit visibility", () => {
    const event = Event.create({
      ...validProps,
      visibility: EventVisibility.STORYTELLER,
    });

    expect(event.Visibility).toBe(EventVisibility.STORYTELLER);
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = EventId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const event = Event.rehydrate({
      id,
      campaignId: validProps.campaignId,
      sessionId: null,
      title: validProps.title,
      description: null,
      occurredAt: validProps.occurredAt,
      visibility: EventVisibility.STORYTELLER,
      sortOrder: 4,
      image: null,
      createdAt,
      updatedAt,
    });

    expect(event.Id.equals(id)).toBe(true);
    expect(event.CreatedAt).toBe(createdAt);
    expect(event.UpdatedAt).toBe(updatedAt);
    expect(event.Visibility).toBe(EventVisibility.STORYTELLER);
    expect(event.SortOrder).toBe(4);
  });

  it.each(["", "   "])("rejects an empty title %j", (title) => {
    expect(() => Event.create({ ...validProps, title })).toThrow(
      "Event title cannot be empty.",
    );
  });

  it("rejects a title longer than 255 characters", () => {
    expect(() =>
      Event.create({ ...validProps, title: "a".repeat(256) }),
    ).toThrow("Event title cannot exceed 255 characters.");
  });

  it("rejects a description longer than 1000 characters", () => {
    expect(() =>
      Event.create({ ...validProps, description: "a".repeat(1001) }),
    ).toThrow("Event description cannot exceed 1000 characters.");
  });

  it("changes title, description, occurredAt and session", () => {
    const event = Event.create(validProps);
    const newOccurredAt = "Day 3, after the parley";

    event.changeTitle("Renamed event");
    event.changeDescription("New description");
    event.changeOccurredAt(newOccurredAt);
    event.changeSession("session-2");

    expect(event.Title).toBe("Renamed event");
    expect(event.Description).toBe("New description");
    expect(event.OccurredAt).toBe(newOccurredAt);
    expect(event.SessionId).toBe("session-2");
  });

  it("changes sortOrder and touches updatedAt", () => {
    const event = Event.create(validProps);
    const before = event.UpdatedAt;

    event.changeSortOrder(9);

    expect(event.SortOrder).toBe(9);
    expect(event.UpdatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });

  it.each([0, -1])("rejects a sortOrder below 1 (%i)", (sortOrder) => {
    expect(() => Event.create({ ...validProps, sortOrder })).toThrow(
      "Event sortOrder must be at least 1.",
    );
  });

  it.each([1.5, Number.NaN])(
    "rejects a non-integer sortOrder (%p)",
    (sortOrder) => {
      expect(() => Event.create({ ...validProps, sortOrder })).toThrow(
        "Event sortOrder must be an integer.",
      );
    },
  );

  it("changes visibility and touches updatedAt", () => {
    const event = Event.create(validProps);
    const before = event.UpdatedAt;

    event.changeVisibility(EventVisibility.STORYTELLER);

    expect(event.Visibility).toBe(EventVisibility.STORYTELLER);
    expect(event.UpdatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });

  describe("image", () => {
    const uploaded = "/uploads/11111111/portrait.png";

    it("defaults to null and accepts an uploads path", () => {
      expect(Event.create(validProps).Image).toBeNull();
      expect(Event.create({ ...validProps, image: uploaded }).Image).toBe(
        uploaded,
      );
    });

    it("changes the image and touches updatedAt", () => {
      const event = Event.create(validProps);
      const before = event.UpdatedAt;

      event.changeImage(uploaded);

      expect(event.Image).toBe(uploaded);
      expect(event.UpdatedAt.getTime()).toBeGreaterThanOrEqual(
        before.getTime(),
      );

      event.changeImage(null);
      expect(event.Image).toBeNull();
    });

    // An arbitrary URL here would beacon every viewer of the timeline back to
    // a host the writer controls — see shared/uploadedFileUrl.
    it.each([
      "https://attacker.tld/px.gif",
      "//attacker.tld/px.gif",
      "/other/path.png",
    ])("rejects %s", (image) => {
      expect(() => Event.create({ ...validProps, image })).toThrow(
        "Event image must be an uploaded image path.",
      );
    });

    it("rejects a traversal segment", () => {
      expect(() =>
        Event.create({ ...validProps, image: "/uploads/../../etc/passwd" }),
      ).toThrow("Event image URL must not contain '..'.");
    });

    it("rejects an over-long path", () => {
      expect(() =>
        Event.create({ ...validProps, image: `/uploads/${"a".repeat(2048)}` }),
      ).toThrow("Event image URL is too long.");
    });

    it("drops an unservable image on rehydrate rather than failing the load", () => {
      const event = Event.rehydrate({
        id: EventId.create(),
        campaignId: "campaign-1",
        sessionId: null,
        title: "Goblin ambush",
        description: null,
        occurredAt: "Day 1",
        visibility: EventVisibility.PUBLIC,
        sortOrder: 1,
        image: "https://attacker.tld/px.gif",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      expect(event.Image).toBeNull();
    });
  });

  it.each(["", "   "])("rejects an empty occurredAt %j", (occurredAt) => {
    expect(() => Event.create({ ...validProps, occurredAt })).toThrow(
      "Event occurredAt cannot be empty.",
    );
  });

  it("rejects an occurredAt longer than 255 characters", () => {
    expect(() =>
      Event.create({ ...validProps, occurredAt: "a".repeat(256) }),
    ).toThrow("Event occurredAt cannot exceed 255 characters.");
  });

  it("clears the session when changeSession is called with null", () => {
    const event = Event.create(validProps);

    event.changeSession(null);

    expect(event.SessionId).toBeNull();
  });

  it("rejects renaming to an empty title", () => {
    const event = Event.create(validProps);

    expect(() => event.changeTitle("  ")).toThrow(
      "Event title cannot be empty.",
    );
  });
});
