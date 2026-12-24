import { describe, expect, it, vi } from "vitest";
import { CampaignMember, SearchResultType, User } from "@campaignos/domain";

import {
  Query,
  SEARCH_IP_RATE_LIMIT,
  SEARCH_RATE_LIMIT,
  SEARCH_RATE_WINDOW_MS,
} from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import type { SearchService } from "../../application/SearchService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";
import { RequestCache } from "../../../../graphql/requestCache";

const CAMPAIGN = "campaign-1";

const member = User.create({
  email: "member@example.com",
  password: "hashed-password-placeholder",
});

const playerMembership = CampaignMember.create({
  campaignId: CAMPAIGN,
  userId: member.Id,
  role: "PLAYER",
});

const emptyResults = { query: "", groups: [], totalCount: 0 };

function makeContext(options: {
  membership?: CampaignMember | null;
  currentUser?: User | null;
  search?: SearchService["search"];
  rateLimiter?: { consume: ReturnType<typeof vi.fn> };
}): { context: GraphQLContext; search: SearchService["search"] } {
  const search =
    options.search ?? (vi.fn().mockResolvedValue(emptyResults) as never);
  const campaignMemberService = {
    getMembership: vi
      .fn()
      .mockResolvedValue(
        options.membership === undefined
          ? playerMembership
          : options.membership,
      ),
  } as unknown as CampaignMemberService;

  return {
    search,
    context: {
      searchService: { search } as unknown as SearchService,
      campaignMemberService,
      clientIp: "203.0.113.7",
      rateLimiter: options.rateLimiter ?? {
        consume: vi.fn().mockResolvedValue({ allowed: true }),
      },
      currentUser:
        options.currentUser === undefined ? member : options.currentUser,
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        campaignMemberService,
      ),
    } as unknown as GraphQLContext,
  };
}

describe("searchCampaign", () => {
  it("passes the query through with the viewer resolved from the membership", async () => {
    const { context, search } = makeContext({});

    await Query.searchCampaign(
      null,
      { campaignId: CAMPAIGN, query: "quicksilver" },
      context,
    );

    expect(search).toHaveBeenCalledWith(
      CAMPAIGN,
      "quicksilver",
      // Never the raw request's user id — the *membership's*, which is what
      // ties the viewer to this campaign's role.
      { userId: member.Id.toString(), role: "PLAYER" },
      { types: undefined, limit: undefined },
    );
  });

  it("passes types and limit through", async () => {
    const { context, search } = makeContext({});

    await Query.searchCampaign(
      null,
      {
        campaignId: CAMPAIGN,
        query: "cult",
        types: [SearchResultType.NOTE],
        limit: 25,
      },
      context,
    );

    expect(search).toHaveBeenCalledWith(CAMPAIGN, "cult", expect.anything(), {
      types: [SearchResultType.NOTE],
      limit: 25,
    });
  });

  it("normalises explicit nulls to undefined so the service applies its defaults", async () => {
    const { context, search } = makeContext({});

    await Query.searchCampaign(
      null,
      { campaignId: CAMPAIGN, query: "cult", types: null, limit: null },
      context,
    );

    expect(search).toHaveBeenCalledWith(CAMPAIGN, "cult", expect.anything(), {
      types: undefined,
      limit: undefined,
    });
  });

  it("returns whatever the service produced", async () => {
    const results = { query: "cult", groups: [], totalCount: 0 };
    const { context } = makeContext({
      search: vi.fn().mockResolvedValue(results) as never,
    });

    await expect(
      Query.searchCampaign(
        null,
        { campaignId: CAMPAIGN, query: "cult" },
        context,
      ),
    ).resolves.toBe(results);
  });

  it("refuses a non-member with FORBIDDEN, without searching", async () => {
    const { context, search } = makeContext({ membership: null });

    await expect(
      Query.searchCampaign(
        null,
        { campaignId: CAMPAIGN, query: "cult" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(search).not.toHaveBeenCalled();
  });

  it("refuses an unauthenticated caller with UNAUTHENTICATED", async () => {
    const { context, search } = makeContext({ currentUser: null });

    await expect(
      Query.searchCampaign(
        null,
        { campaignId: CAMPAIGN, query: "cult" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(search).not.toHaveBeenCalled();
  });
});

describe("searchCampaign rate limit", () => {
  it("refuses a member over the per-user budget before searching", async () => {
    const consume = vi
      .fn()
      .mockResolvedValue({ allowed: false, retryAfterMs: 1000 });
    const { context, search } = makeContext({ rateLimiter: { consume } });

    await expect(
      Query.searchCampaign(
        undefined,
        { campaignId: CAMPAIGN, query: "x" },
        context,
      ),
    ).rejects.toThrow();
    expect(search).not.toHaveBeenCalled();
    expect(consume).toHaveBeenCalledWith(
      expect.stringContaining("searchCampaign:user"),
      expect.anything(),
      expect.anything(),
    );
  });

  it("gives the shared address a bigger bucket than one member", async () => {
    const consume = vi.fn().mockResolvedValue({ allowed: true });
    const { context } = makeContext({ rateLimiter: { consume } });

    await Query.searchCampaign(
      undefined,
      { campaignId: CAMPAIGN, query: "x" },
      context,
    );

    expect(SEARCH_IP_RATE_LIMIT).toBe(SEARCH_RATE_LIMIT * 5);
    expect(consume).toHaveBeenCalledWith(
      expect.stringContaining("searchCampaign:user"),
      SEARCH_RATE_LIMIT,
      SEARCH_RATE_WINDOW_MS,
    );
    expect(consume).toHaveBeenCalledWith(
      expect.stringContaining("searchCampaign:ip"),
      SEARCH_IP_RATE_LIMIT,
      SEARCH_RATE_WINDOW_MS,
    );
  });
});
