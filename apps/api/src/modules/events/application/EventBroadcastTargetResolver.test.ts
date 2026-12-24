import { describe, expect, it } from "vitest";
import { CampaignMember, User } from "@campaignos/domain";
import { resolveEventBroadcastTargets } from "./EventBroadcastTargetResolver";

const storyteller = User.create({
  email: "storyteller@example.com",
  password: "hashed-password-placeholder",
});
const player = User.create({
  email: "player@example.com",
  password: "hashed-password-placeholder",
});
const observer = User.create({
  email: "observer@example.com",
  password: "hashed-password-placeholder",
});

const members = [
  CampaignMember.create({
    campaignId: "campaign-1",
    userId: storyteller.Id,
    role: "STORYTELLER",
  }),
  CampaignMember.create({
    campaignId: "campaign-1",
    userId: player.Id,
    role: "PLAYER",
  }),
  CampaignMember.create({
    campaignId: "campaign-1",
    userId: observer.Id,
    role: "OBSERVER",
  }),
];

describe("resolveEventBroadcastTargets", () => {
  it("targets every player and observer for allPlayers, excluding the Storyteller", () => {
    expect(
      resolveEventBroadcastTargets(members, { allPlayers: true, userIds: [] }),
    ).toEqual([player.Id.toString(), observer.Id.toString()]);
  });

  it("honours an explicit single target", () => {
    expect(
      resolveEventBroadcastTargets(members, {
        allPlayers: false,
        userIds: [player.Id.toString()],
      }),
    ).toEqual([player.Id.toString()]);
  });

  // A stale or invented id must never become a "target" — otherwise a caller
  // could name anyone at all and have the server treat them as a recipient.
  it("drops ids that aren't campaign members", () => {
    expect(
      resolveEventBroadcastTargets(members, {
        allPlayers: false,
        userIds: [player.Id.toString(), "not-a-member"],
      }),
    ).toEqual([player.Id.toString()]);
  });
});
