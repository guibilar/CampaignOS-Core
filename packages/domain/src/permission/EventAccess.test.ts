import { describe, expect, it } from "vitest";
import {
  canViewEventVisibility,
  filterEventsByVisibility,
  readableEventVisibilities,
} from "./EventAccess";
import { Event, EventVisibility } from "../event";
import type { CampaignRole } from "../campaignMember";

function makeEvent(visibility: EventVisibility): Event {
  return Event.create({
    campaignId: "campaign-1",
    title: `${visibility} event`,
    occurredAt: "Day 001",
    visibility,
    sortOrder: 1,
  });
}

describe("canViewEventVisibility", () => {
  it.each([
    ["OWNER", EventVisibility.STORYTELLER, true],
    ["STORYTELLER", EventVisibility.STORYTELLER, true],
    ["CO_STORYTELLER", EventVisibility.STORYTELLER, true],
    ["PLAYER", EventVisibility.STORYTELLER, false],
    ["OBSERVER", EventVisibility.STORYTELLER, false],
    ["OWNER", EventVisibility.PUBLIC, true],
    ["PLAYER", EventVisibility.PUBLIC, true],
    ["OBSERVER", EventVisibility.PUBLIC, true],
  ] satisfies Array<[CampaignRole, EventVisibility, boolean]>)(
    "canViewEventVisibility(%s, %s) === %s",
    (role, visibility, expected) => {
      expect(canViewEventVisibility(visibility, role)).toBe(expected);
    },
  );
});

describe("filterEventsByVisibility", () => {
  const events = [
    makeEvent(EventVisibility.PUBLIC),
    makeEvent(EventVisibility.STORYTELLER),
  ];

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] satisfies CampaignRole[])(
    "leaves the list untouched for %s",
    (role) => {
      expect(filterEventsByVisibility(events, role)).toEqual(events);
    },
  );

  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "drops STORYTELLER events for %s",
    (role) => {
      expect(filterEventsByVisibility(events, role)).toEqual([events[0]]);
    },
  );
});

describe("readableEventVisibilities", () => {
  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] satisfies CampaignRole[])(
    "reads every level (null) for %s",
    (role) => {
      expect(readableEventVisibilities(role)).toBeNull();
    },
  );

  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "reads only PUBLIC for %s",
    (role) => {
      expect(readableEventVisibilities(role)).toEqual([EventVisibility.PUBLIC]);
    },
  );
});
