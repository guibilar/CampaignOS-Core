import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity,
  EntityCategory,
  EntityVisibility,
  NotFoundError,
  SheetChangeRequest,
  User,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EntityService } from "../../../entities/application/EntityService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { SheetChangeRequestService } from "../../application/SheetChangeRequestService";

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

function makeRequest(requesterUserId = authenticatedUser.Id.toString()) {
  return SheetChangeRequest.create({
    campaignId: "campaign-1",
    entityId: "entity-1",
    requesterUserId,
    proposedExtensionValues: { str: 60 },
  });
}

function makeContext(overrides: {
  role: CampaignMember["Role"] | null;
  service?: Partial<SheetChangeRequestService>;
  visibility?: EntityVisibility;
}): GraphQLContext {
  const entityService = {
    getEntity: vi.fn().mockResolvedValue(
      Entity.create({
        campaignId: "campaign-1",
        type: "Wayfarer",
        category: EntityCategory.CHARACTER,
        name: "Alice's PC",
        visibility: overrides.visibility ?? EntityVisibility.PUBLIC,
      }),
    ),
  } as unknown as EntityService;
  const campaignMemberService = {
    getMembership: vi.fn().mockResolvedValue(
      overrides.role === null
        ? null
        : CampaignMember.create({
            campaignId: "campaign-1",
            userId: authenticatedUser.Id,
            role: overrides.role,
          }),
    ),
  } as unknown as CampaignMemberService;

  return {
    currentUser: authenticatedUser,
    entityService,
    campaignMemberService,
    requestCache: new RequestCache(entityService, campaignMemberService),
    sheetChangeRequestService: {
      listForCampaign: vi.fn().mockResolvedValue([]),
      getPendingForEntity: vi.fn().mockResolvedValue(null),
      ...overrides.service,
    } as unknown as SheetChangeRequestService,
  } as GraphQLContext;
}

describe("sheetChangeRequests", () => {
  it("rejects with FORBIDDEN for a Player", async () => {
    const context = makeContext({ role: "PLAYER" });

    await expect(
      Query.sheetChangeRequests(
        undefined,
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("passes the status filter through for a writer", async () => {
    const context = makeContext({ role: "STORYTELLER" });

    await Query.sheetChangeRequests(
      undefined,
      { campaignId: "campaign-1", status: "PENDING" as never },
      context,
    );

    expect(
      context.sheetChangeRequestService.listForCampaign,
    ).toHaveBeenCalledWith("campaign-1", "PENDING");
  });
});

describe("mySheetChangeRequest", () => {
  it("returns the caller's own pending request", async () => {
    const mine = makeRequest();
    const context = makeContext({
      role: "PLAYER",
      service: { getPendingForEntity: vi.fn().mockResolvedValue(mine) },
    });

    await expect(
      Query.mySheetChangeRequest(undefined, { entityId: "entity-1" }, context),
    ).resolves.toBe(mine);
  });

  it("returns null when the pending request belongs to someone else", async () => {
    const theirs = makeRequest("another-user");
    const context = makeContext({
      role: "PLAYER",
      service: { getPendingForEntity: vi.fn().mockResolvedValue(theirs) },
    });

    await expect(
      Query.mySheetChangeRequest(undefined, { entityId: "entity-1" }, context),
    ).resolves.toBeNull();
  });

  it("returns null once the requester can no longer see the character", async () => {
    // The PC was unlinked from them and hidden while their request was
    // pending; the request must not keep showing them the entity.
    const mine = makeRequest();
    const context = makeContext({
      role: "PLAYER",
      visibility: EntityVisibility.STORYTELLER,
      service: { getPendingForEntity: vi.fn().mockResolvedValue(mine) },
    });

    await expect(
      Query.mySheetChangeRequest(undefined, { entityId: "entity-1" }, context),
    ).resolves.toBeNull();
  });

  it("returns null when nothing is pending", async () => {
    const context = makeContext({ role: "PLAYER" });

    await expect(
      Query.mySheetChangeRequest(undefined, { entityId: "entity-1" }, context),
    ).resolves.toBeNull();
  });

  it("rejects with FORBIDDEN for a non-member", async () => {
    const context = makeContext({ role: null });

    await expect(
      Query.mySheetChangeRequest(undefined, { entityId: "entity-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });
});

describe("mySheetChangeRequestById", () => {
  it("returns the caller's own request in its decided state", async () => {
    const request = makeRequest();
    request.reject("reviewer-1");
    const context = makeContext({
      role: "PLAYER",
      service: { getRequest: vi.fn().mockResolvedValue(request) },
    });

    await expect(
      Query.mySheetChangeRequestById(undefined, { id: "request-1" }, context),
    ).resolves.toBe(request);
  });

  it("returns null for someone else's request", async () => {
    const context = makeContext({
      role: "STORYTELLER",
      service: { getRequest: vi.fn().mockResolvedValue(makeRequest("other")) },
    });

    await expect(
      Query.mySheetChangeRequestById(undefined, { id: "request-1" }, context),
    ).resolves.toBeNull();
  });

  it("returns null rather than NOT_FOUND for an unknown id", async () => {
    const context = makeContext({
      role: "PLAYER",
      service: {
        getRequest: vi
          .fn()
          .mockRejectedValue(new NotFoundError("Sheet change request")),
      },
    });

    await expect(
      Query.mySheetChangeRequestById(undefined, { id: "missing" }, context),
    ).resolves.toBeNull();
  });

  it("returns null once the requester can no longer see the character", async () => {
    const context = makeContext({
      role: "PLAYER",
      visibility: EntityVisibility.STORYTELLER,
      service: { getRequest: vi.fn().mockResolvedValue(makeRequest()) },
    });

    await expect(
      Query.mySheetChangeRequestById(undefined, { id: "request-1" }, context),
    ).resolves.toBeNull();
  });
});

describe("who may probe an id", () => {
  it("refuses an anonymous caller before looking anything up", async () => {
    const getRequest = vi.fn();
    const context = {
      ...makeContext({ role: null, service: { getRequest } }),
      currentUser: null,
    } as GraphQLContext;

    await expect(
      Query.mySheetChangeRequestById(undefined, { id: "request-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    await expect(
      Query.mySheetChangeRequest(undefined, { entityId: "entity-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });

    expect(getRequest).not.toHaveBeenCalled();
    expect(context.entityService.getEntity).not.toHaveBeenCalled();
  });

  it("answers another campaign's request like an unknown one", async () => {
    const context = makeContext({
      role: null,
      service: { getRequest: vi.fn().mockResolvedValue(makeRequest()) },
    });

    await expect(
      Query.mySheetChangeRequestById(undefined, { id: "request-1" }, context),
    ).resolves.toBeNull();
  });
});
