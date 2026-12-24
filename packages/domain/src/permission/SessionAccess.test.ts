import { describe, expect, it } from "vitest";
import { canViewSession } from "./SessionAccess";
import { Session, SessionVisibility } from "../session";
import { UserId } from "../user";
import type { CampaignRole } from "../campaignMember";

const attendee = UserId.create();
const outsider = UserId.create();

function makeSession(visibility: SessionVisibility): Session {
  const session = Session.create({
    campaignId: "campaign-1",
    sessionNumber: 1,
    date: new Date("2024-01-01T00:00:00Z"),
  });

  session.changeVisibility(visibility);

  return session;
}

describe("canViewSession", () => {
  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] satisfies CampaignRole[])(
    "%s can always view a PRIVATE session, attendee or not",
    (role) => {
      expect(
        canViewSession(
          makeSession(SessionVisibility.PRIVATE),
          outsider,
          role,
          [],
        ),
      ).toBe(true);
    },
  );

  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "everyone can view a PUBLIC session, %s included",
    (role) => {
      expect(
        canViewSession(
          makeSession(SessionVisibility.PUBLIC),
          outsider,
          role,
          [],
        ),
      ).toBe(true);
    },
  );

  it("an attendee can view a PRIVATE session", () => {
    expect(
      canViewSession(
        makeSession(SessionVisibility.PRIVATE),
        attendee,
        "PLAYER",
        [attendee.toString()],
      ),
    ).toBe(true);
  });

  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "a non-attendee %s cannot view a PRIVATE session",
    (role) => {
      expect(
        canViewSession(makeSession(SessionVisibility.PRIVATE), outsider, role, [
          attendee.toString(),
        ]),
      ).toBe(false);
    },
  );
});
