import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Campaign,
  CampaignRepository,
  Entity,
  EntityCategory,
  EntityRepository,
  EntityVisibility,
  ForbiddenError,
  NotFoundError,
  SheetChangeRequest,
  SheetChangeRequestRepository,
  SheetChangeRequestStatus,
  ValidationError,
} from "@campaignos/domain";
import { EntityService } from "../../entities/application/EntityService";
import { SheetChangeRequestService } from "./SheetChangeRequestService";

function makeRequestRepository(): SheetChangeRequestRepository {
  return {
    findById: vi.fn(),
    findPendingByEntity: vi.fn(),
    findByCampaign: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateIfUnchanged: vi.fn().mockResolvedValue(true),
  };
}

function makeEntityRepository(): EntityRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    existsByName: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
}

function makeCampaignRepository(): CampaignRepository {
  return {
    findById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    listCampaigns: vi.fn(),
    listScenarios: vi.fn(),
  };
}

// Only the two members this service calls — a full EntityService would drag
// in seven repositories for no assertion value here.
function makeEntityService() {
  return {
    validateSheetValues: vi.fn(),
    updateEntity: vi.fn(),
    // The real check also requires the PLAYER role; here every owner is one
    // unless a test overrides it.
    requireCharacterOwner: vi.fn(async (entity: Entity, userId: string) => {
      if (!entity.IsPlayerCharacter || entity.OwnerUserId !== userId) {
        throw new ForbiddenError(
          "Only the owning player may edit this character.",
        );
      }
    }),
  } as unknown as EntityService;
}

function makeOwnedPc(ownerUserId: string | null = "user-1") {
  return Entity.create({
    campaignId: "campaign-1",
    type: "Wayfarer",
    category: EntityCategory.CHARACTER,
    name: "Alice's PC",
    visibility: EntityVisibility.PUBLIC,
    isPlayerCharacter: true,
    ownerUserId,
  });
}

function makePendingRequest(entityId: string, requesterUserId = "user-1") {
  return SheetChangeRequest.create({
    campaignId: "campaign-1",
    entityId,
    requesterUserId,
    proposedExtensionValues: { str: 60 },
  });
}

describe("SheetChangeRequestService", () => {
  let repository: SheetChangeRequestRepository;
  let entityRepository: EntityRepository;
  let campaignRepository: CampaignRepository;
  let entityService: EntityService;
  let service: SheetChangeRequestService;

  beforeEach(() => {
    repository = makeRequestRepository();
    entityRepository = makeEntityRepository();
    campaignRepository = makeCampaignRepository();
    entityService = makeEntityService();
    service = new SheetChangeRequestService(
      repository,
      entityRepository,
      campaignRepository,
      entityService,
    );
  });

  function mockApprovalCampaign(
    requireSheetApproval: boolean,
    systemId: string | null = null,
  ) {
    vi.mocked(campaignRepository.findById).mockResolvedValue(
      Campaign.create({ name: "Table", requireSheetApproval, systemId }),
    );
  }

  describe("submit", () => {
    it("creates a pending request for the owning player", async () => {
      const entity = makeOwnedPc();
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);
      mockApprovalCampaign(true, "lanternfall");
      vi.mocked(repository.findPendingByEntity).mockResolvedValue(null);

      const request = await service.submit(
        entity.Id.toString(),
        { str: 70 },
        "user-1",
      );

      expect(request.Status).toBe(SheetChangeRequestStatus.PENDING);
      expect(request.ProposedExtensionValues).toEqual({ str: 70 });
      expect(request.CampaignId).toBe("campaign-1");
      expect(entityService.validateSheetValues).toHaveBeenCalledWith(
        entity,
        { str: 70 },
        "lanternfall",
      );
      expect(repository.create).toHaveBeenCalledWith(request);
    });

    it("supersedes the requester's existing pending request in place", async () => {
      const entity = makeOwnedPc();
      const pending = makePendingRequest(entity.Id.toString());
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);
      mockApprovalCampaign(true);
      vi.mocked(repository.findPendingByEntity).mockResolvedValue(pending);

      const request = await service.submit(
        entity.Id.toString(),
        { str: 75 },
        "user-1",
      );

      expect(request).toBe(pending);
      expect(request.ProposedExtensionValues).toEqual({ str: 75 });
      expect(repository.updateIfUnchanged).toHaveBeenCalledWith(pending, {
        status: SheetChangeRequestStatus.PENDING,
        updatedAt: expect.any(Date),
      });
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("refuses to supersede a request reviewed after it was loaded", async () => {
      const entity = makeOwnedPc();
      const pending = makePendingRequest(entity.Id.toString());
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);
      mockApprovalCampaign(true);
      vi.mocked(repository.findPendingByEntity).mockResolvedValue(pending);
      vi.mocked(repository.updateIfUnchanged).mockResolvedValueOnce(false);

      await expect(
        service.submit(entity.Id.toString(), { str: 75 }, "user-1"),
      ).rejects.toThrow(/just reviewed or updated/);
    });

    it("refuses to supersede a pending request from a previous owner", async () => {
      const entity = makeOwnedPc("user-2");
      const pending = makePendingRequest(entity.Id.toString(), "user-1");
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);
      mockApprovalCampaign(true);
      vi.mocked(repository.findPendingByEntity).mockResolvedValue(pending);

      await expect(
        service.submit(entity.Id.toString(), { str: 75 }, "user-2"),
      ).rejects.toThrow(ForbiddenError);
    });

    it("rejects a non-owner", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(makeOwnedPc());

      await expect(
        service.submit("entity-1", { str: 70 }, "user-2"),
      ).rejects.toThrow(ForbiddenError);
    });

    it("rejects the owner once they are no longer a PLAYER", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(makeOwnedPc());
      // Demoted to OBSERVER: still linked as the owner, no longer allowed.
      vi.mocked(entityService.requireCharacterOwner).mockRejectedValue(
        new ForbiddenError("Only the owning player may edit this character."),
      );

      await expect(
        service.submit("entity-1", { str: 70 }, "user-1"),
      ).rejects.toThrow(
        "Only the owning player may propose changes to this character's sheet.",
      );
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects when the campaign does not require approval", async () => {
      const entity = makeOwnedPc();
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);
      mockApprovalCampaign(false);

      await expect(
        service.submit(entity.Id.toString(), { str: 70 }, "user-1"),
      ).rejects.toThrow(ValidationError);
    });

    it("surfaces validation failures at submit time", async () => {
      const entity = makeOwnedPc();
      vi.mocked(entityRepository.findById).mockResolvedValue(entity);
      mockApprovalCampaign(true);
      vi.mocked(entityService.validateSheetValues).mockImplementation(() => {
        throw new ValidationError("bad value");
      });

      await expect(
        service.submit(entity.Id.toString(), { str: -1 }, "user-1"),
      ).rejects.toThrow("bad value");
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe("approve", () => {
    it("applies the proposal and claims the request in the same write", async () => {
      const pending = makePendingRequest("entity-1");
      const loadedAt = pending.UpdatedAt;
      vi.mocked(repository.findById).mockResolvedValue(pending);
      vi.mocked(entityRepository.findById).mockResolvedValue(makeOwnedPc());

      const request = await service.approve(
        pending.Id.toString(),
        "reviewer-1",
      );

      // The claim travels with the write (EntityRepository.update's
      // `approve` sheet write) rather than being made beforehand, so no
      // writer edit can land between the two.
      expect(entityService.updateEntity).toHaveBeenCalledWith(
        { id: "entity-1", extensionValues: { str: 60 } },
        {
          applyingSheetChangeRequest: expect.objectContaining({
            kind: "approve",
            requestId: pending.Id.toString(),
            expectedUpdatedAt: loadedAt,
            reviewerUserId: "reviewer-1",
          }),
        },
      );
      expect(repository.updateIfUnchanged).not.toHaveBeenCalled();
      expect(request.Status).toBe(SheetChangeRequestStatus.APPROVED);
      expect(request.ReviewerUserId).toBe("reviewer-1");
    });

    it("surfaces a failed apply without a separate claim to undo", async () => {
      const pending = makePendingRequest("entity-1");
      vi.mocked(repository.findById).mockResolvedValue(pending);
      vi.mocked(entityRepository.findById).mockResolvedValue(makeOwnedPc());
      vi.mocked(entityService.updateEntity).mockRejectedValue(
        new ValidationError("createOnly conflict"),
      );

      await expect(
        service.approve(pending.Id.toString(), "reviewer-1"),
      ).rejects.toThrow("createOnly conflict");
      // Claim and apply are one transaction, so nothing was written to
      // restore — the stored request is still PENDING.
      expect(repository.updateIfUnchanged).not.toHaveBeenCalled();
    });

    it("refuses a proposal whose requester no longer owns the character", async () => {
      const pending = makePendingRequest("entity-1", "user-1");
      vi.mocked(repository.findById).mockResolvedValue(pending);
      // Relinked to someone else since the request was filed.
      vi.mocked(entityRepository.findById).mockResolvedValue(
        makeOwnedPc("user-2"),
      );

      await expect(
        service.approve(pending.Id.toString(), "reviewer-1"),
      ).rejects.toThrow(/can no longer change this character's sheet/);
      expect(entityService.updateEntity).not.toHaveBeenCalled();
    });

    it("refuses a request that is no longer pending", async () => {
      const reviewed = makePendingRequest("entity-1");
      reviewed.reject("reviewer-0");
      vi.mocked(repository.findById).mockResolvedValue(reviewed);

      await expect(
        service.approve(reviewed.Id.toString(), "reviewer-1"),
      ).rejects.toThrow(ValidationError);
      expect(entityService.updateEntity).not.toHaveBeenCalled();
    });

    it("throws NotFoundError for an unknown request", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.approve("missing", "reviewer-1")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("refuses when the reviewer saw an older version of the proposal", async () => {
      // A resubmission replaces the proposal under the same id; approving
      // what the reviewer never saw would apply it wholesale.
      const pending = makePendingRequest("entity-1");
      vi.mocked(repository.findById).mockResolvedValue(pending);
      vi.mocked(entityRepository.findById).mockResolvedValue(makeOwnedPc());

      await expect(
        service.approve(
          pending.Id.toString(),
          "reviewer-1",
          new Date(pending.UpdatedAt.getTime() - 1000),
        ),
      ).rejects.toThrow(/changed this request after you opened it/);
      expect(entityService.updateEntity).not.toHaveBeenCalled();
    });

    it("approves when the reviewer saw the current version", async () => {
      const pending = makePendingRequest("entity-1");
      vi.mocked(repository.findById).mockResolvedValue(pending);
      vi.mocked(entityRepository.findById).mockResolvedValue(makeOwnedPc());

      await service.approve(
        pending.Id.toString(),
        "reviewer-1",
        new Date(pending.UpdatedAt.getTime()),
      );

      expect(entityService.updateEntity).toHaveBeenCalled();
    });
  });

  describe("reject", () => {
    it("closes the request without touching the entity", async () => {
      const pending = makePendingRequest("entity-1");
      vi.mocked(repository.findById).mockResolvedValue(pending);

      const request = await service.reject(pending.Id.toString(), "reviewer-1");

      expect(request.Status).toBe(SheetChangeRequestStatus.REJECTED);
      expect(entityService.updateEntity).not.toHaveBeenCalled();
      expect(repository.updateIfUnchanged).toHaveBeenCalledWith(pending, {
        status: SheetChangeRequestStatus.PENDING,
        updatedAt: expect.any(Date),
      });
    });

    it("refuses when the reviewer saw an older version of the proposal", async () => {
      const pending = makePendingRequest("entity-1");
      vi.mocked(repository.findById).mockResolvedValue(pending);

      await expect(
        service.reject(
          pending.Id.toString(),
          "reviewer-1",
          new Date(pending.UpdatedAt.getTime() + 1000),
        ),
      ).rejects.toThrow(/changed this request after you opened it/);
      expect(repository.updateIfUnchanged).not.toHaveBeenCalled();
    });

    it("refuses when the request changed after loading", async () => {
      const pending = makePendingRequest("entity-1");
      vi.mocked(repository.findById).mockResolvedValue(pending);
      vi.mocked(repository.updateIfUnchanged).mockResolvedValueOnce(false);

      await expect(
        service.reject(pending.Id.toString(), "reviewer-1"),
      ).rejects.toThrow(/changed while you were reviewing/);
    });
  });

  describe("reads", () => {
    it("lists requests for a campaign with an optional status", async () => {
      vi.mocked(repository.findByCampaign).mockResolvedValue([]);

      await service.listForCampaign(
        "campaign-1",
        SheetChangeRequestStatus.PENDING,
      );

      expect(repository.findByCampaign).toHaveBeenCalledWith(
        "campaign-1",
        SheetChangeRequestStatus.PENDING,
      );
    });

    it("returns the entity's pending request", async () => {
      const pending = makePendingRequest("entity-1");
      vi.mocked(repository.findPendingByEntity).mockResolvedValue(pending);

      await expect(service.getPendingForEntity("entity-1")).resolves.toBe(
        pending,
      );
    });
  });
});
