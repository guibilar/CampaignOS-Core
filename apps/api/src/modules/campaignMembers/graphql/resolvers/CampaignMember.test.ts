import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember as DomainCampaignMember,
  User,
} from "@campaignos/domain";
import { CampaignMember } from "./CampaignMember";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EntityService } from "../../../entities/application/EntityService";
import type { CampaignMemberService } from "../../application/CampaignMemberService";

describe("CampaignMember.user", () => {
  it("resolves the member's user via the user repository", async () => {
    const user = User.create({
      email: "owner@example.com",
      password: "hashed-password-placeholder",
    });
    const member = DomainCampaignMember.create({
      campaignId: "campaign-1",
      userId: user.Id,
      role: "OWNER",
    });
    const findById = vi.fn().mockResolvedValue(user);
    const context = {
      userRepository: { findById, findByIds: vi.fn() },
      requestCache: new RequestCache(
        {} as EntityService,
        {} as CampaignMemberService,
      ),
    } as unknown as GraphQLContext;

    const result = await CampaignMember.user(member, {}, context);

    expect(findById).toHaveBeenCalledWith(member.UserId);
    expect(result).toBe(user);
  });

  it("resolves a whole roster's users with one batched read", async () => {
    const users = [0, 1, 2].map((index) =>
      User.create({
        email: `member${index}@example.com`,
        password: "hashed-password-placeholder",
      }),
    );
    const members = users.map((user) =>
      DomainCampaignMember.create({
        campaignId: "campaign-1",
        userId: user.Id,
        role: "PLAYER",
      }),
    );
    const findById = vi.fn();
    const findByIds = vi.fn().mockResolvedValue([users[2], users[0]]);
    const context = {
      userRepository: { findById, findByIds },
      requestCache: new RequestCache(
        {} as EntityService,
        {} as CampaignMemberService,
      ),
    } as unknown as GraphQLContext;

    const results = await Promise.all(
      members.map((member) => CampaignMember.user(member, {}, context)),
    );

    expect(findByIds).toHaveBeenCalledTimes(1);
    expect(findById).not.toHaveBeenCalled();
    // Matched back by id, whatever order the batch read returned them in;
    // a user the read didn't return resolves to null.
    expect(results).toEqual([users[0], null, users[2]]);
  });
});
