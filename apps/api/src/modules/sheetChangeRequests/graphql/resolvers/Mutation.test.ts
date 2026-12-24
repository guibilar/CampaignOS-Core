import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  Entity,
  EntityCategory,
  EntityVisibility,
  SheetChangeRequest,
  User,
} from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EntityService } from "../../../entities/application/EntityService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { SheetChangeRequestService } from "../../application/SheetChangeRequestService";

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

function makeRequest() {
  return SheetChangeRequest.create({
    campaignId: "campaign-1",
    entityId: "entity-1",
    requesterUserId: authenticatedUser.Id.toString(),
    proposedExtensionValues: { str: 60 },
  });
}

function makeEntity() {
  return Entity.create({
    campaignId: "campaign-1",
    type: "Wayfarer",
    category: EntityCategory.CHARACTER,
    name: "Alice's PC",
    visibility: EntityVisibility.PUBLIC,
    isPlayerCharacter: true,
    ownerUserId: authenticatedUser.Id.toString(),
  });
}

function membershipWithRole(role: CampaignMember["Role"]) {
  return CampaignMember.create({
    campaignId: "campaign-1",
    userId: authenticatedUser.Id,
    role,
  });
}

function makeContext(overrides: {
  role: CampaignMember["Role"] | null;
  service?: Partial<SheetChangeRequestService>;
  entity?: Entity;
  currentUser?: User | null;
}): GraphQLContext {
  const entityService = {
    getEntity: vi.fn().mockResolvedValue(overrides.entity ?? makeEntity()),
  } as unknown as EntityService;
  const campaignMemberService = {
    getMembership: vi
      .fn()
      .mockResolvedValue(
        overrides.role === null ? null : membershipWithRole(overrides.role),
      ),
  } as unknown as CampaignMemberService;

  return {
    currentUser:
      overrides.currentUser === undefined
        ? authenticatedUser
        : overrides.currentUser,
    entityService,
    campaignMemberService,
    requestCache: new RequestCache(entityService, campaignMemberService),
    sheetChangeRequestService: {
      submit: vi.fn(),
      approve: vi.fn(),
      reject: vi.fn(),
      getRequest: vi.fn().mockResolvedValue(makeRequest()),
      listForCampaign: vi.fn(),
      getPendingForEntity: vi.fn(),
      ...overrides.service,
    } as unknown as SheetChangeRequestService,
  } as GraphQLContext;
}

describe("submitSheetChangeRequest", () => {
  const input = { entityId: "entity-1", extensionValues: { str: 60 } };

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext({ role: "PLAYER", currentUser: null });

    await expect(
      Mutation.submitSheetChangeRequest(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("rejects with FORBIDDEN for a non-member", async () => {
    const context = makeContext({ role: null });

    await expect(
      Mutation.submitSheetChangeRequest(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(context.sheetChangeRequestService.submit).not.toHaveBeenCalled();
  });

  it("delegates to the service with the caller's user id", async () => {
    const request = makeRequest();
    const context = makeContext({
      role: "PLAYER",
      service: { submit: vi.fn().mockResolvedValue(request) },
    });

    const result = await Mutation.submitSheetChangeRequest(
      undefined,
      { input },
      context,
    );

    expect(context.sheetChangeRequestService.submit).toHaveBeenCalledWith(
      "entity-1",
      { str: 60 },
      authenticatedUser.Id.toString(),
    );
    expect(result).toBe(request);
  });
});

describe.each([
  ["approveSheetChangeRequest", "approve"],
  ["rejectSheetChangeRequest", "reject"],
] as const)("%s", (mutationName, serviceMethod) => {
  it("rejects with FORBIDDEN for a Player", async () => {
    const context = makeContext({ role: "PLAYER" });

    await expect(
      Mutation[mutationName](undefined, { id: "request-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(
      context.sheetChangeRequestService[serviceMethod],
    ).not.toHaveBeenCalled();
  });

  it("delegates for a writer role with the reviewer's user id", async () => {
    const reviewed = makeRequest();
    const context = makeContext({
      role: "CO_STORYTELLER",
      service: { [serviceMethod]: vi.fn().mockResolvedValue(reviewed) },
    });

    const result = await Mutation[mutationName](
      undefined,
      { id: "request-1" },
      context,
    );

    expect(
      context.sheetChangeRequestService[serviceMethod],
    ).toHaveBeenCalledWith(
      "request-1",
      authenticatedUser.Id.toString(),
      undefined,
    );
    expect(result).toBe(reviewed);
  });

  it("passes the version the reviewer saw through as a Date", async () => {
    const context = makeContext({
      role: "OWNER",
      service: { [serviceMethod]: vi.fn().mockResolvedValue(makeRequest()) },
    });

    await Mutation[mutationName](
      undefined,
      { id: "request-1", expectedUpdatedAt: "2024-03-01T10:00:00.000Z" },
      context,
    );

    expect(
      context.sheetChangeRequestService[serviceMethod],
    ).toHaveBeenCalledWith(
      "request-1",
      authenticatedUser.Id.toString(),
      new Date("2024-03-01T10:00:00.000Z"),
    );
  });

  it("rejects an unparseable expectedUpdatedAt as bad input", async () => {
    const context = makeContext({ role: "OWNER" });

    await expect(
      Mutation[mutationName](
        undefined,
        { id: "request-1", expectedUpdatedAt: "not a date" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(
      context.sheetChangeRequestService[serviceMethod],
    ).not.toHaveBeenCalled();
  });
});
