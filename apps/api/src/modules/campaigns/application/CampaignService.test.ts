import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Campaign,
  CampaignMember,
  CampaignMemberRepository,
  CampaignRepository,
  NotFoundError,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { CampaignService, type UpdateCampaignDTO } from "./CampaignService";

function makeRepository(): CampaignRepository {
  return {
    findById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    listCampaigns: vi.fn(),
    listScenarios: vi.fn(),
  };
}

function makeCampaignMemberRepository(): CampaignMemberRepository {
  return {
    listByCampaign: vi.fn(),
    findByCampaignAndUser: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    transferOwnership: vi.fn(),
  };
}

describe("CampaignService", () => {
  let repository: CampaignRepository;
  let campaignMemberRepository: CampaignMemberRepository;
  let service: CampaignService;

  beforeEach(() => {
    repository = makeRepository();
    campaignMemberRepository = makeCampaignMemberRepository();
    service = new CampaignService(repository, campaignMemberRepository);
  });

  describe("createCampaign", () => {
    it("creates the campaign when the name is free", async () => {
      vi.mocked(repository.create).mockImplementation(async (c) => c);
      const ownerId = UserId.create().toString();

      const campaign = await service.createCampaign({
        input: { name: "New Campaign", description: "desc" },
        ownerId,
      });

      expect(campaign.Name).toBe("New Campaign");
      expect(repository.create).toHaveBeenCalledTimes(1);
    });

    it("adds the requesting user as the campaign owner", async () => {
      vi.mocked(repository.create).mockImplementation(async (c) => c);
      const ownerId = UserId.create().toString();

      const campaign = await service.createCampaign({
        input: { name: "New Campaign", description: "desc" },
        ownerId,
      });

      // One write: the OWNER row travels with the campaign, so a failure
      // can't leave a campaign without the owner who created it.
      expect(repository.create).toHaveBeenCalledTimes(1);
      const [created, options] = vi.mocked(repository.create).mock.calls[0]!;
      expect(created).toBe(campaign);
      expect(options?.ownerUserId?.toString()).toBe(ownerId);
      expect(campaignMemberRepository.create).not.toHaveBeenCalled();
    });

    it("passes through disabledWindows and combatMode when provided", async () => {
      vi.mocked(repository.create).mockImplementation(async (c) => c);
      const ownerId = UserId.create().toString();

      const campaign = await service.createCampaign({
        input: {
          name: "New Campaign",
          description: "desc",
          disabledWindows: ["timeline", "notes"],
          combatMode: "MANUAL",
        },
        ownerId,
      });

      expect(campaign.DisabledWindows).toEqual(["timeline", "notes"]);
      expect(campaign.CombatMode).toBe("MANUAL");
    });

    it("defaults disabledWindows and combatMode when omitted", async () => {
      vi.mocked(repository.create).mockImplementation(async (c) => c);
      const ownerId = UserId.create().toString();

      const campaign = await service.createCampaign({
        input: { name: "New Campaign", description: "desc" },
        ownerId,
      });

      expect(campaign.DisabledWindows).toEqual([]);
      expect(campaign.CombatMode).toBe("AUTOMATED");
    });
  });

  describe("getCampaignById", () => {
    it("returns null when the repository finds nothing", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.getCampaignById("00000000-0000-0000-0000-000000000000"),
      ).resolves.toBeNull();
    });
  });

  describe("updateCampaign", () => {
    describe("changing the game system", () => {
      function serviceWithCensus(stranded: number) {
        const census = {
          countEntitiesOfOtherSystems: vi.fn().mockResolvedValue(stranded),
        };
        return {
          census,
          service: new CampaignService(
            repository,
            campaignMemberRepository,
            new Set(["lanternfall2", "otherworld"]),
            census,
          ),
        };
      }

      it("refuses while entities use another system's types", async () => {
        const campaign = Campaign.create({
          name: "C",
          systemId: "lanternfall2",
        });
        vi.mocked(repository.findById).mockResolvedValue(campaign);
        const { census, service: guarded } = serviceWithCensus(3);

        await expect(
          guarded.updateCampaign({
            input: { id: campaign.Id.toString(), systemId: "otherworld" },
          }),
        ).rejects.toThrow(/3 entities use types from the current system/);
        expect(census.countEntitiesOfOtherSystems).toHaveBeenCalledWith(
          campaign.Id.toString(),
          "otherworld",
        );
        expect(repository.update).not.toHaveBeenCalled();
      });

      it("allows it when nothing would be stranded", async () => {
        const campaign = Campaign.create({
          name: "C",
          systemId: "lanternfall2",
        });
        vi.mocked(repository.findById).mockResolvedValue(campaign);
        vi.mocked(repository.update).mockImplementation(async (c) => c);
        const { service: guarded } = serviceWithCensus(0);

        const updated = await guarded.updateCampaign({
          input: { id: campaign.Id.toString(), systemId: null },
        });

        expect(updated.SystemId).toBeNull();
      });

      it("does not count when the system is unchanged", async () => {
        const campaign = Campaign.create({
          name: "C",
          systemId: "lanternfall2",
        });
        vi.mocked(repository.findById).mockResolvedValue(campaign);
        vi.mocked(repository.update).mockImplementation(async (c) => c);
        const { census, service: guarded } = serviceWithCensus(5);

        await guarded.updateCampaign({
          input: { id: campaign.Id.toString(), systemId: "lanternfall2" },
        });

        expect(census.countEntitiesOfOtherSystems).not.toHaveBeenCalled();
      });

      function serviceWithCatalog() {
        // A stand-in catalog: each system offers keys prefixed with its id.
        const catalog = {
          offersThemePresetKey: (key: string, systemId: string | null) =>
            systemId !== null && key.startsWith(`${systemId}-`),
          offersTimerSoundKey: (key: string, systemId: string | null) =>
            systemId !== null && key.startsWith(`${systemId}-`),
        };
        return new CampaignService(
          repository,
          campaignMemberRepository,
          new Set(["lanternfall2", "otherworld"]),
          { countEntitiesOfOtherSystems: vi.fn().mockResolvedValue(0) },
          catalog,
        );
      }

      it("asks the repository to reset theme keys the new system doesn't offer", async () => {
        const campaign = Campaign.create({
          name: "C",
          systemId: "lanternfall2",
        });
        vi.mocked(repository.findById).mockResolvedValue(campaign);
        vi.mocked(repository.update).mockImplementation(async (c) => c);

        await serviceWithCatalog().updateCampaign({
          input: { id: campaign.Id.toString(), systemId: "otherworld" },
        });

        const options = vi.mocked(repository.update).mock.calls[0][1];
        const change = options?.systemChange;
        expect(change).toBeDefined();
        expect(change!.keepsThemePresetKey("lanternfall2-dusk")).toBe(false);
        expect(change!.keepsThemePresetKey("otherworld-gothic")).toBe(true);
        expect(change!.keepsThemePresetKey("midnight")).toBe(true);
        expect(change!.keepsTimerSoundKey("lanternfall2-bells")).toBe(false);
        expect(change!.keepsTimerSoundKey("default")).toBe(true);
      });

      it("keeps only built-in keys on a change to core only", async () => {
        const campaign = Campaign.create({
          name: "C",
          systemId: "lanternfall2",
        });
        vi.mocked(repository.findById).mockResolvedValue(campaign);
        vi.mocked(repository.update).mockImplementation(async (c) => c);

        await serviceWithCatalog().updateCampaign({
          input: { id: campaign.Id.toString(), systemId: null },
        });

        const change = vi.mocked(repository.update).mock.calls[0][1]
          ?.systemChange;
        expect(change!.keepsThemePresetKey("lanternfall2-dusk")).toBe(false);
        expect(change!.keepsThemePresetKey("default")).toBe(true);
      });

      it("resets nothing when the system is unchanged", async () => {
        const campaign = Campaign.create({
          name: "C",
          systemId: "lanternfall2",
        });
        vi.mocked(repository.findById).mockResolvedValue(campaign);
        vi.mocked(repository.update).mockImplementation(async (c) => c);

        await serviceWithCatalog().updateCampaign({
          input: {
            id: campaign.Id.toString(),
            systemId: "lanternfall2",
            name: "D",
          },
        });

        expect(vi.mocked(repository.update).mock.calls[0][1]).toBeUndefined();
      });
    });

    it("throws NotFoundError when the campaign does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.updateCampaign({ input: { id: "missing" } }),
      ).rejects.toThrow(NotFoundError);
    });

    it("renames and updates the description", async () => {
      const campaign = Campaign.create({ name: "Old Name" });
      vi.mocked(repository.findById).mockResolvedValue(campaign);
      vi.mocked(repository.update).mockImplementation(async (c) => c);

      const updated = await service.updateCampaign({
        input: {
          id: campaign.Id.toString(),
          name: "New Name",
          description: "New desc",
        },
      });

      expect(updated.Name).toBe("New Name");
      expect(updated.Description).toBe("New desc");
    });

    it("sets disabledWindows when provided", async () => {
      const campaign = Campaign.create({ name: "Old Name" });
      vi.mocked(repository.findById).mockResolvedValue(campaign);
      vi.mocked(repository.update).mockImplementation(async (c) => c);

      const updated = await service.updateCampaign({
        input: {
          id: campaign.Id.toString(),
          disabledWindows: ["timeline", "notes"],
        },
      });

      expect(updated.DisabledWindows).toEqual(["timeline", "notes"]);
    });

    it("rejects disabling a non-toggleable window", async () => {
      const campaign = Campaign.create({ name: "Old Name" });
      vi.mocked(repository.findById).mockResolvedValue(campaign);

      await expect(
        service.updateCampaign({
          input: { id: campaign.Id.toString(), disabledWindows: ["theme"] },
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("sets combatMode when provided", async () => {
      const campaign = Campaign.create({ name: "Old Name" });
      vi.mocked(repository.findById).mockResolvedValue(campaign);
      vi.mocked(repository.update).mockImplementation(async (c) => c);

      const updated = await service.updateCampaign({
        input: { id: campaign.Id.toString(), combatMode: "MANUAL" },
      });

      expect(updated.CombatMode).toBe("MANUAL");
    });

    it("rejects renaming to an empty string instead of silently ignoring it", async () => {
      const campaign = Campaign.create({ name: "Old Name" });
      vi.mocked(repository.findById).mockResolvedValue(campaign);

      await expect(
        service.updateCampaign({
          input: { id: campaign.Id.toString(), name: "" },
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it.each([
      ["name"],
      ["disabledWindows"],
      ["requireSheetApproval"],
      ["combatMode"],
      ["combatTurnSeconds"],
    ])(
      "rejects an explicit null %s as a ValidationError, not a 500",
      async (field) => {
        const campaign = Campaign.create({ name: "Old Name" });
        vi.mocked(repository.findById).mockResolvedValue(campaign);

        await expect(
          service.updateCampaign({
            input: {
              id: campaign.Id.toString(),
              [field]: null,
            } as unknown as UpdateCampaignDTO,
          }),
        ).rejects.toThrow(ValidationError);
        expect(repository.update).not.toHaveBeenCalled();
      },
    );

    it("still clears the description and system on an explicit null", async () => {
      const campaign = Campaign.create({ name: "C", description: "d" });
      vi.mocked(repository.findById).mockResolvedValue(campaign);
      vi.mocked(repository.update).mockImplementation(async (c) => c);

      const updated = await service.updateCampaign({
        input: {
          id: campaign.Id.toString(),
          description: null,
          systemId: null,
        },
      });

      expect(updated.Description).toBeNull();
      expect(updated.SystemId).toBeNull();
    });
  });

  describe("archiveCampaign", () => {
    it("throws NotFoundError when the campaign does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.archiveCampaign("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("throws when the campaign is already archived", async () => {
      const campaign = Campaign.create({ name: "Old Name" });
      campaign.addMember(
        CampaignMember.create({
          campaignId: campaign.Id.toString(),
          userId: UserId.create(),
          role: "OWNER",
        }),
      );
      campaign.archive();
      vi.mocked(repository.findById).mockResolvedValue(campaign);

      await expect(
        service.archiveCampaign(campaign.Id.toString()),
      ).rejects.toThrow(ValidationError);
    });

    it("throws when the campaign has no owner", async () => {
      const campaign = Campaign.create({ name: "Old Name" });
      vi.mocked(repository.findById).mockResolvedValue(campaign);

      await expect(
        service.archiveCampaign(campaign.Id.toString()),
      ).rejects.toThrow("because it has no owner");
      expect(repository.archive).not.toHaveBeenCalled();
    });

    it("archives when the campaign has an owner", async () => {
      const campaign = Campaign.create({ name: "Old Name" });
      campaign.addMember(
        CampaignMember.create({
          campaignId: campaign.Id.toString(),
          userId: UserId.create(),
          role: "OWNER",
        }),
      );
      vi.mocked(repository.findById).mockResolvedValue(campaign);

      await service.archiveCampaign(campaign.Id.toString());

      expect(repository.archive).toHaveBeenCalledWith(campaign);
      expect(campaign.ArchivedAt).toBeInstanceOf(Date);
    });
  });

  describe("listCampaigns", () => {
    it("delegates to the repository, scoped to the given user", async () => {
      const campaigns = [Campaign.create({ name: "A" })];
      vi.mocked(repository.listCampaigns).mockResolvedValue(campaigns);
      const userId = UserId.create().toString();

      await expect(service.listCampaigns(userId)).resolves.toBe(campaigns);
      expect(repository.listCampaigns).toHaveBeenCalledWith(userId);
    });
  });
});
