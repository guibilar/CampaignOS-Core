import { describe, expect, it, vi } from "vitest";
import {
  ApiTokenScope,
  AuthenticationError,
  CampaignMember,
  CampaignRole,
  ForbiddenError,
  User,
} from "@campaignos/domain";
import {
  requireCampaignBroadcaster,
  requireCampaignMember,
  requireCampaignRole,
  requireCampaignWriter,
  requirePlayableCampaign,
} from "./guards";
import type { GraphQLContext } from "../../../graphql/context";
import type { CampaignMemberService } from "../application/CampaignMemberService";
import type { EntityService } from "../../entities/application/EntityService";
import { RequestCache } from "../../../graphql/requestCache";

function makeContext(
  currentUser: User | null,
  campaignMemberService: Partial<CampaignMemberService>,
): GraphQLContext {
  return {
    currentUser,
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService as CampaignMemberService,
    ),
  } as GraphQLContext;
}

function makeMembership(role: CampaignRole): CampaignMember {
  return CampaignMember.create({
    campaignId,
    userId: user.Id,
    role,
  });
}

const campaignId = "campaign-1";
const user = User.create({
  email: "owner@example.com",
  password: "hashed-password-placeholder",
});

describe("requireCampaignMember", () => {
  it("throws AuthenticationError when logged out", async () => {
    const context = makeContext(null, { getMembership: vi.fn() });

    await expect(requireCampaignMember(context, campaignId)).rejects.toThrow(
      AuthenticationError,
    );
  });

  it("throws ForbiddenError when the user has no membership", async () => {
    const context = makeContext(user, {
      getMembership: vi.fn().mockResolvedValue(null),
    });

    await expect(requireCampaignMember(context, campaignId)).rejects.toThrow(
      ForbiddenError,
    );
  });

  it("resolves with the membership for any role", async () => {
    const membership = makeMembership("PLAYER");
    const getMembership = vi.fn().mockResolvedValue(membership);
    const context = makeContext(user, { getMembership });

    await expect(requireCampaignMember(context, campaignId)).resolves.toBe(
      membership,
    );
    expect(getMembership).toHaveBeenCalledWith(campaignId, user.Id.toString());
  });

  describe("API token campaign restriction", () => {
    function makeScopedContext(
      campaignIds: string[],
      membership: CampaignMember | null = makeMembership("OWNER"),
    ): GraphQLContext {
      return {
        ...makeContext(user, {
          getMembership: vi.fn().mockResolvedValue(membership),
        }),
        tokenKind: "API_TOKEN",
        tokenScope: { scope: ApiTokenScope.READ_WRITE, campaignIds },
      } as GraphQLContext;
    }

    it("refuses a campaign outside the token's scope even when the owner is a member", async () => {
      const context = makeScopedContext(["some-other-campaign"]);

      await expect(requireCampaignMember(context, campaignId)).rejects.toThrow(
        ForbiddenError,
      );
    });

    it("does not reveal that the out-of-scope campaign exists", async () => {
      const context = makeScopedContext(["some-other-campaign"]);

      // Same wording as a genuine non-membership: a restricted token
      // distinguishing "not yours" from "not in scope" would leak exactly
      // what the restriction hides.
      await expect(requireCampaignMember(context, campaignId)).rejects.toThrow(
        "You are not a member of this campaign.",
      );
    });

    it("allows a campaign the token lists", async () => {
      const context = makeScopedContext([campaignId]);

      await expect(
        requireCampaignMember(context, campaignId),
      ).resolves.toBeInstanceOf(CampaignMember);
    });

    it("treats an empty campaignIds list as unrestricted", async () => {
      const context = makeScopedContext([]);

      await expect(
        requireCampaignMember(context, campaignId),
      ).resolves.toBeInstanceOf(CampaignMember);
    });

    it("still requires membership for an in-scope campaign", async () => {
      // Scope narrows; it never grants. A token listing a campaign its owner
      // was removed from reaches nothing.
      const context = makeScopedContext([campaignId], null);

      await expect(requireCampaignMember(context, campaignId)).rejects.toThrow(
        ForbiddenError,
      );
    });
  });
});

describe("requireCampaignRole", () => {
  it("throws AuthenticationError when logged out", async () => {
    const context = makeContext(null, { getMembership: vi.fn() });

    await expect(
      requireCampaignRole(context, campaignId, "MANAGE_MEMBERS"),
    ).rejects.toThrow(AuthenticationError);
  });

  it("throws ForbiddenError when the user has no membership", async () => {
    const context = makeContext(user, {
      getMembership: vi.fn().mockResolvedValue(null),
    });

    await expect(
      requireCampaignRole(context, campaignId, "MANAGE_MEMBERS"),
    ).rejects.toThrow(ForbiddenError);
  });

  it.each(["STORYTELLER", "CO_STORYTELLER", "PLAYER", "OBSERVER"] as const)(
    "throws ForbiddenError when a %s attempts an Owner-only action",
    async (role) => {
      const membership = makeMembership(role);
      const context = makeContext(user, {
        getMembership: vi.fn().mockResolvedValue(membership),
      });

      await expect(
        requireCampaignRole(context, campaignId, "MANAGE_CAMPAIGN_SETTINGS"),
      ).rejects.toThrow(ForbiddenError);
    },
  );

  it("resolves with the membership when the Owner performs an Owner-only action", async () => {
    const membership = makeMembership("OWNER");
    const getMembership = vi.fn().mockResolvedValue(membership);
    const context = makeContext(user, { getMembership });

    await expect(
      requireCampaignRole(context, campaignId, "MANAGE_CAMPAIGN_SETTINGS"),
    ).resolves.toBe(membership);
    expect(getMembership).toHaveBeenCalledWith(campaignId, user.Id.toString());
  });

  it.each([
    "OWNER",
    "STORYTELLER",
    "CO_STORYTELLER",
    "PLAYER",
    "OBSERVER",
  ] as const)(
    "resolves for %s on an action every role can perform",
    async (role) => {
      const membership = makeMembership(role);
      const context = makeContext(user, {
        getMembership: vi.fn().mockResolvedValue(membership),
      });

      await expect(
        requireCampaignRole(context, campaignId, "VIEW_ENTITY"),
      ).resolves.toBe(membership);
    },
  );
});

describe("requireCampaignWriter", () => {
  it("throws AuthenticationError when logged out", async () => {
    const context = makeContext(null, { getMembership: vi.fn() });

    await expect(requireCampaignWriter(context, campaignId)).rejects.toThrow(
      AuthenticationError,
    );
  });

  it("throws ForbiddenError when the user has no membership", async () => {
    const context = makeContext(user, {
      getMembership: vi.fn().mockResolvedValue(null),
    });

    await expect(requireCampaignWriter(context, campaignId)).rejects.toThrow(
      ForbiddenError,
    );
  });

  it.each(["PLAYER", "OBSERVER"] as const)(
    "throws ForbiddenError when the user is a %s",
    async (role) => {
      const membership = makeMembership(role);
      const context = makeContext(user, {
        getMembership: vi.fn().mockResolvedValue(membership),
      });

      await expect(requireCampaignWriter(context, campaignId)).rejects.toThrow(
        ForbiddenError,
      );
    },
  );

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] as const)(
    "resolves with the membership when the user is a %s",
    async (role) => {
      const membership = makeMembership(role);
      const getMembership = vi.fn().mockResolvedValue(membership);
      const context = makeContext(user, { getMembership });

      await expect(requireCampaignWriter(context, campaignId)).resolves.toBe(
        membership,
      );
    },
  );
});

describe("requireCampaignBroadcaster", () => {
  it("throws AuthenticationError when logged out", async () => {
    const context = makeContext(null, { getMembership: vi.fn() });

    await expect(
      requireCampaignBroadcaster(context, campaignId),
    ).rejects.toThrow(AuthenticationError);
  });

  it("throws ForbiddenError when the user has no membership", async () => {
    const context = makeContext(user, {
      getMembership: vi.fn().mockResolvedValue(null),
    });

    await expect(
      requireCampaignBroadcaster(context, campaignId),
    ).rejects.toThrow(ForbiddenError);
  });

  it.each(["PLAYER", "OBSERVER"] as const)(
    "throws ForbiddenError when the user is a %s",
    async (role) => {
      const membership = makeMembership(role);
      const context = makeContext(user, {
        getMembership: vi.fn().mockResolvedValue(membership),
      });

      await expect(
        requireCampaignBroadcaster(context, campaignId),
      ).rejects.toThrow(ForbiddenError);
    },
  );

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] as const)(
    "resolves with the membership when the user is a %s",
    async (role) => {
      const membership = makeMembership(role);
      const getMembership = vi.fn().mockResolvedValue(membership);
      const context = makeContext(user, { getMembership });

      await expect(
        requireCampaignBroadcaster(context, campaignId),
      ).resolves.toBe(membership);
    },
  );
});

describe("requirePlayableCampaign", () => {
  function makeKindContext(
    kind: "CAMPAIGN" | "SCENARIO" | null,
  ): GraphQLContext {
    return {
      campaignService: {
        getCampaignById: vi
          .fn()
          .mockResolvedValue(
            kind === null ? null : { IsScenario: kind === "SCENARIO" },
          ),
      },
    } as unknown as GraphQLContext;
  }

  it("throws ForbiddenError for a scenario workspace", async () => {
    await expect(
      requirePlayableCampaign(makeKindContext("SCENARIO"), campaignId),
    ).rejects.toThrow(ForbiddenError);
  });

  it("resolves for a regular campaign", async () => {
    await expect(
      requirePlayableCampaign(makeKindContext("CAMPAIGN"), campaignId),
    ).resolves.toBeUndefined();
  });

  it("passes a missing campaign through to the caller's own handling", async () => {
    await expect(
      requirePlayableCampaign(makeKindContext(null), campaignId),
    ).resolves.toBeUndefined();
  });
});
