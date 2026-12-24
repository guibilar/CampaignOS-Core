import { Campaign, NotFoundError, ValidationError } from "@campaignos/domain";
import { describe, expect, it, vi } from "vitest";
import type { CampaignService } from "../../campaigns/application/CampaignService";
import type { CampaignCloner } from "./CampaignCloner";
import { ScenarioService } from "./ScenarioService";

function setup(source: Campaign | null) {
  const campaignService = {
    getCampaignById: vi.fn(async () => source),
  } as unknown as CampaignService;
  const cloneCampaign = vi.fn(async () => "new-id");
  const cloneService = { cloneCampaign } as unknown as CampaignCloner;
  return {
    service: new ScenarioService(campaignService, cloneService),
    cloneCampaign,
  };
}

describe("ScenarioService clone target validation", () => {
  const source = Campaign.create({ name: "Masks" });

  it("refuses a blank name before cloning anything", async () => {
    const { service, cloneCampaign } = setup(source);
    await expect(
      service.copyCampaignAsScenario(
        { campaignId: source.Id.toString(), name: "   " },
        "user-1",
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(cloneCampaign).not.toHaveBeenCalled();
  });

  it("refuses a name over 255 characters before cloning anything", async () => {
    const { service, cloneCampaign } = setup(source);
    await expect(
      service.copyCampaignAsScenario(
        { campaignId: source.Id.toString(), name: "x".repeat(256) },
        "user-1",
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(cloneCampaign).not.toHaveBeenCalled();
  });

  it("passes the normalized name to the clone", async () => {
    const { service, cloneCampaign } = setup(source);
    await service.copyCampaignAsScenario(
      { campaignId: source.Id.toString(), name: "  Masks scenario  " },
      "user-1",
    );
    expect(cloneCampaign).toHaveBeenCalledWith(
      expect.objectContaining({ targetName: "Masks scenario" }),
    );
  });

  it("refuses an over-long description for a campaign made from a scenario", async () => {
    const scenario = Campaign.create({ name: "Prep", kind: "SCENARIO" });
    const { service, cloneCampaign } = setup(scenario);
    // Ownership is checked first; this scenario has no owner, so it reads as
    // missing — make the owner check pass by stubbing Members.
    Object.defineProperty(scenario, "Members", {
      get: () => [{ Role: "OWNER", UserId: { toString: () => "user-1" } }],
    });
    await expect(
      service.createCampaignFromScenario(
        {
          scenarioId: scenario.Id.toString(),
          name: "Live",
          description: "d".repeat(1001),
        },
        "user-1",
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(cloneCampaign).not.toHaveBeenCalled();
  });

  it.each([
    ["an omitted description inherits the scenario's", undefined, undefined],
    ["a null description inherits the scenario's", null, undefined],
    ["an empty description is respected as none", "", null],
    ["a blank description is respected as none", "   ", null],
    ["a typed description is used", "  Tuesday table ", "Tuesday table"],
  ])("%s", async (_label, description, expected) => {
    const scenario = Campaign.create({
      name: "Prep",
      description: "The scenario's own blurb",
      kind: "SCENARIO",
    });
    Object.defineProperty(scenario, "Members", {
      get: () => [{ Role: "OWNER", UserId: { toString: () => "user-1" } }],
    });
    const { service, cloneCampaign } = setup(scenario);

    await service.createCampaignFromScenario(
      { scenarioId: scenario.Id.toString(), name: "Live", description },
      "user-1",
    );

    const calls = cloneCampaign.mock.calls as unknown as [
      { targetDescription?: string | null },
    ][];
    expect(calls[0][0].targetDescription).toBe(expected);
  });

  it("refuses to start a campaign from an archived scenario, as if it were missing", async () => {
    const scenario = Campaign.create({ name: "Old prep", kind: "SCENARIO" });
    Object.defineProperty(scenario, "Members", {
      get: () => [{ Role: "OWNER", UserId: { toString: () => "user-1" } }],
    });
    scenario.archive();
    const { service, cloneCampaign } = setup(scenario);
    await expect(
      service.createCampaignFromScenario(
        { scenarioId: scenario.Id.toString(), name: "Live" },
        "user-1",
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(cloneCampaign).not.toHaveBeenCalled();
  });
});
