import { describe, expect, it, vi } from "vitest";
import { CampaignMember, UserId } from "@campaignos/domain";

import { resolveCampaignRecipients } from "./campaignRecipients";

const options = {
  max: 3,
  tooManyMessage: "too many",
  notMemberMessage: "not a member",
};

function memberRepo(members: CampaignMember[]) {
  return { findByCampaignAndUsers: vi.fn().mockResolvedValue(members) };
}

const member = (id: string) =>
  CampaignMember.create({
    campaignId: "c",
    userId: UserId.fromString(id),
    role: "PLAYER",
  });

describe("resolveCampaignRecipients", () => {
  it("dedupes before counting and resolves the set in one read", async () => {
    const repo = memberRepo([member("a"), member("b")]);

    const ids = await resolveCampaignRecipients(
      repo,
      "c",
      ["a", "b", "a", "a", "b"],
      options,
    );

    expect(ids.map(String)).toEqual(["a", "b"]);
    expect(repo.findByCampaignAndUsers).toHaveBeenCalledTimes(1);
  });

  it("refuses an over-long list without querying", async () => {
    const repo = memberRepo([]);

    await expect(
      resolveCampaignRecipients(repo, "c", ["a", "b", "c", "d"], options),
    ).rejects.toThrow("too many");
    expect(repo.findByCampaignAndUsers).not.toHaveBeenCalled();
  });

  it("refuses when any id is not a member", async () => {
    await expect(
      resolveCampaignRecipients(
        memberRepo([member("a")]),
        "c",
        ["a", "x"],
        options,
      ),
    ).rejects.toThrow("not a member");
  });

  it("makes no read for an empty list", async () => {
    const repo = memberRepo([]);
    await expect(
      resolveCampaignRecipients(repo, "c", [], options),
    ).resolves.toEqual([]);
    expect(repo.findByCampaignAndUsers).not.toHaveBeenCalled();
  });
});
