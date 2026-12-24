import { describe, expect, it, vi } from "vitest";
import { ValidationError } from "@campaignos/domain";
import type { GraphQLContext } from "../../../graphql/context";
import {
  ARCHIVED_CAMPAIGN_MESSAGE,
  requireCampaignWritable,
} from "./archivedCampaign";

function contextFor(
  query: string | undefined,
  archivedAt: Date | null,
  operationName?: string,
) {
  const getCampaignById = vi.fn().mockResolvedValue({ ArchivedAt: archivedAt });
  const context = {
    params: query === undefined ? undefined : { query, operationName },
    campaignService: { getCampaignById },
  } as unknown as GraphQLContext;
  return { context, getCampaignById };
}

const ARCHIVED = new Date("2026-01-01T00:00:00Z");

describe("requireCampaignWritable", () => {
  it("lets a query read an archived campaign without looking it up", async () => {
    const { context, getCampaignById } = contextFor(
      "query { campaign(id: 1) { id } }",
      ARCHIVED,
    );

    await expect(requireCampaignWritable(context, "c1")).resolves.toBe(
      undefined,
    );
    expect(getCampaignById).not.toHaveBeenCalled();
  });

  it("refuses a mutation on an archived campaign", async () => {
    const { context } = contextFor(
      "mutation { createNote(input: {}) { id } }",
      ARCHIVED,
    );

    const error = await requireCampaignWritable(context, "c1").catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as Error).message).toBe(ARCHIVED_CAMPAIGN_MESSAGE);
  });

  it("refuses opening a subscription on an archived campaign", async () => {
    const { context } = contextFor(
      "subscription { campaignChatMessage(campaignId: 1) { id } }",
      ARCHIVED,
    );

    await expect(requireCampaignWritable(context, "c1")).rejects.toThrow(
      ARCHIVED_CAMPAIGN_MESSAGE,
    );
  });

  it("allows a mutation on a live campaign", async () => {
    const { context } = contextFor(
      "mutation { createNote(input: {}) { id } }",
      null,
    );

    await expect(requireCampaignWritable(context, "c1")).resolves.toBe(
      undefined,
    );
  });

  it("allows per-viewer mutations on an archived campaign", async () => {
    for (const field of [
      "saveWorkspaceState",
      "markChatRead",
      "leaveCampaign",
    ]) {
      const { context } = contextFor(`mutation { ${field} }`, ARCHIVED);
      await expect(requireCampaignWritable(context, "c1")).resolves.toBe(
        undefined,
      );
    }
  });

  it("refuses a document pairing an allowed mutation with a write", async () => {
    const { context } = contextFor(
      "mutation { markChatRead sendChatMessage(input: {}) { id } }",
      ARCHIVED,
    );

    await expect(requireCampaignWritable(context, "c1")).rejects.toThrow(
      ARCHIVED_CAMPAIGN_MESSAGE,
    );
  });

  it.each([
    [
      "an inline fragment at the root",
      "mutation { __typename ... on Mutation { createEntity(input: {}) { id } } }",
    ],
    [
      "a fragment spread at the root",
      "mutation { saveWorkspaceState ...F } fragment F on Mutation { deleteEntity(id: 1) }",
    ],
    [
      "a nested fragment at the root",
      "mutation { markChatRead ...F } fragment F on Mutation { ...G } fragment G on Mutation { ... on Mutation { createNote(input: {}) { id } } }",
    ],
    [
      "an inline fragment holding only an allowed field",
      "mutation { ... on Mutation { leaveCampaign } }",
    ],
    ["a mutation selecting only __typename", "mutation { __typename }"],
  ])("refuses %s on an archived campaign", async (_label, query) => {
    const { context, getCampaignById } = contextFor(query, ARCHIVED);

    await expect(requireCampaignWritable(context, "c1")).rejects.toThrow(
      ARCHIVED_CAMPAIGN_MESSAGE,
    );
    expect(getCampaignById).toHaveBeenCalled();
  });

  it("allows an allowed mutation alongside __typename", async () => {
    const { context, getCampaignById } = contextFor(
      "mutation { __typename saveWorkspaceState markChatRead }",
      ARCHIVED,
    );

    await expect(requireCampaignWritable(context, "c1")).resolves.toBe(
      undefined,
    );
    expect(getCampaignById).not.toHaveBeenCalled();
  });

  it("allows a fragment-shaped mutation on a live campaign", async () => {
    const { context } = contextFor(
      "mutation { ...F } fragment F on Mutation { createEntity(input: {}) { id } }",
      null,
    );

    await expect(requireCampaignWritable(context, "c1")).resolves.toBe(
      undefined,
    );
  });

  it("judges the operation the request names", async () => {
    const document =
      "query Read { campaign(id: 1) { id } } mutation Write { deleteNote(id: 1) }";

    await expect(
      requireCampaignWritable(
        contextFor(document, ARCHIVED, "Read").context,
        "c1",
      ),
    ).resolves.toBe(undefined);
    await expect(
      requireCampaignWritable(
        contextFor(document, ARCHIVED, "Write").context,
        "c1",
      ),
    ).rejects.toThrow(ARCHIVED_CAMPAIGN_MESSAGE);
  });

  it("looks the campaign up once per request", async () => {
    const { context, getCampaignById } = contextFor(
      "mutation { a: createNote(input: {}) { id } }",
      null,
    );

    await requireCampaignWritable(context, "c1");
    await requireCampaignWritable(context, "c1");
    expect(getCampaignById).toHaveBeenCalledTimes(1);
  });

  it.each([
    "mutation { transferCampaignOwnership(campaignId: 1, userId: 2) { userId } }",
    "mutation { removeCampaignMember(campaignId: 1, userId: 2) }",
    "mutation { copyCampaignAsScenario(input: {}) { id } }",
  ])(
    "lets membership and copy-out mutations through on an archived campaign: %s",
    async (document) => {
      // Without transfer, the owner of an archived campaign could never
      // delete their account (assertNotSoleOwner still counts it, and there
      // is no unarchive); remove and copy don't change the archived content.
      await expect(
        requireCampaignWritable(contextFor(document, ARCHIVED).context, "c1"),
      ).resolves.toBe(undefined);
    },
  );

  it("re-reads archive state when a subscription's request cache is replaced", async () => {
    const { context, getCampaignById } = contextFor(
      "mutation { a: createNote(input: {}) { id } }",
      null,
    );
    const withCache = context as unknown as { requestCache: object };
    withCache.requestCache = {};
    await requireCampaignWritable(context, "c1");
    withCache.requestCache = {};
    await requireCampaignWritable(context, "c1");
    expect(getCampaignById).toHaveBeenCalledTimes(2);
  });
});
