import { describe, expect, it, vi } from "vitest";
import { User } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { Mutation } from "./Mutation";

function makeContext(campaignIds: string[] | null): {
  context: GraphQLContext;
  createCampaignFromScenario: ReturnType<typeof vi.fn>;
} {
  const createCampaignFromScenario = vi.fn().mockResolvedValue({});
  const currentUser = User.create({
    email: "owner@example.com",
    password: "hashed-password-placeholder",
  });
  const context = {
    currentUser,
    tokenScope:
      campaignIds === null ? null : { scope: "READ_WRITE", campaignIds },
    scenarioService: { createCampaignFromScenario },
  } as unknown as GraphQLContext;
  return { context, createCampaignFromScenario };
}

describe("scenarios Mutation.createCampaignFromScenario", () => {
  it("holds a campaign-restricted API token to its scope", async () => {
    const { context, createCampaignFromScenario } = makeContext(["campaign-x"]);

    await expect(
      Mutation.createCampaignFromScenario(
        undefined,
        { input: { scenarioId: "scenario-y", name: "Copy" } },
        context,
      ),
    ).rejects.toThrow("limited to specific campaigns");
    expect(createCampaignFromScenario).not.toHaveBeenCalled();
  });

  it("refuses a restricted token even when the scenario is in its scope", async () => {
    // The new campaign is outside the token's scope by definition.
    const { context, createCampaignFromScenario } = makeContext(["scenario-y"]);

    await expect(
      Mutation.createCampaignFromScenario(
        undefined,
        { input: { scenarioId: "scenario-y", name: "Copy" } },
        context,
      ),
    ).rejects.toThrow("limited to specific campaigns");
    expect(createCampaignFromScenario).not.toHaveBeenCalled();
  });
});

describe("scenarios Mutation.createScenario", () => {
  it("refuses a campaign-restricted API token", async () => {
    const { context } = makeContext(["campaign-x"]);
    const createScenario = vi.fn();
    (context as unknown as { scenarioService: object }).scenarioService = {
      createScenario,
    };

    await expect(
      Mutation.createScenario(
        undefined,
        { input: { name: "Prep" } as never },
        context,
      ),
    ).rejects.toThrow("limited to specific campaigns");
    expect(createScenario).not.toHaveBeenCalled();
  });
});
