import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Campaign,
  CampaignMember,
  CampaignMemberRepository,
  CampaignRepository,
  Entity,
  EntityCategory,
  EntityRepository,
  EntityVisibility,
  EventRepository,
  ForbiddenError,
  NoteLinkRepository,
  NotFoundError,
  RelationshipRepository,
  TagRepository,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { Plugin } from "@campaignos/plugin-sdk";
import {
  createPluginRegistry,
  PluginRegistry,
} from "@campaignos/plugin-runtime";
import { EntityService, MAX_EXTENSION_VALUES_BYTES } from "./EntityService";

const testPlugin: Plugin = {
  manifest: { id: "test-plugin", name: "Test Plugin", version: "1.0.0" },
  entityExtensions: [
    {
      entityType: "TestExtended",
      category: EntityCategory.CHARACTER,
      fields: [
        { key: "nickname", label: "Nickname", type: "string" },
        // TestOther below deliberately does not declare this one, so a type
        // round-trip drops it and the createOnly lock has to let go with it.
        { key: "sealed", label: "Sealed", type: "boolean", createOnly: true },
        // A one-way progress marker: a player can't wind it back, a writer can.
        { key: "stepDone", label: "Step done", type: "boolean", sticky: true },
        // Shared with TestOther under a tighter bound, the way Lanternfall's
        // Wayfarer caps STR at 99 where its NPC allows 999.
        { key: "power", label: "Power", type: "number", max: 99 },
      ],
    },
    // Overlaps TestExtended on `nickname` and adds one of its own, so a
    // change between the two exercises both halves of the reconciliation.
    {
      entityType: "TestOther",
      category: EntityCategory.CHARACTER,
      fields: [
        { key: "nickname", label: "Nickname", type: "string" },
        { key: "menace", label: "Menace", type: "number" },
        { key: "power", label: "Power", type: "number", max: 999 },
      ],
    },
    // A type with a required field nothing else declares, so a change into
    // it can only succeed when the caller supplies the new sheet.
    {
      entityType: "TestStrict",
      category: EntityCategory.CHARACTER,
      fields: [{ key: "rank", label: "Rank", type: "string", required: true }],
    },
    {
      entityType: "TestPlace",
      category: EntityCategory.LOCATION,
      fields: [{ key: "district", label: "District", type: "string" }],
    },
  ],
};

function makePluginRegistry(): PluginRegistry {
  return createPluginRegistry([testPlugin]);
}

function makeRepository(): EntityRepository {
  return {
    findById: vi.fn(),
    findByIds: vi.fn(),
    findVisiblePage: vi.fn(),
    findVisibleIds: vi.fn(),
    existsByName: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    softDeleteWithCascade: vi.fn(),
  };
}

function makeNoteLinkRepository(): NoteLinkRepository {
  return {
    findByNote: vi.fn(),
    findByTargetEntity: vi.fn(),
    findByTargetNote: vi.fn(),
    replaceForNote: vi.fn(),
    deleteByNote: vi.fn(),
    deleteByTargetEntity: vi.fn(),
  };
}

// deleteEntity clears everything pointing at the soft-deleted entity, so
// the service needs these three even though nothing else on it does.
function makeRelationshipRepository(): RelationshipRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    findByEntity: vi.fn(),
    existsByEdge: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    deleteByEntity: vi.fn().mockResolvedValue(0),
    softDelete: vi.fn().mockResolvedValue(true),
  };
}

function makeTagRepository(): TagRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    findVisibleByCampaign: vi.fn(),
    findByCampaignAndName: vi.fn(),
    findByEntity: vi.fn(),
    create: vi.fn(),
    attachToEntity: vi.fn(),
    detachFromEntity: vi.fn(),
    detachAllFromEntity: vi.fn(),
  };
}

function makeEventRepository(): EventRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    findBySession: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    attachParticipant: vi.fn(),
    detachParticipant: vi.fn(),
    detachParticipantFromAllEvents: vi.fn(),
    findParticipants: vi.fn(),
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

const createDto = {
  campaignId: "campaign-1",
  type: "npc",
  category: EntityCategory.CHARACTER,
  name: "Goblin",
  visibility: EntityVisibility.PUBLIC,
};

describe("EntityService", () => {
  let repository: EntityRepository;
  let noteLinkRepository: NoteLinkRepository;
  let campaignMemberRepository: CampaignMemberRepository;
  let pluginRegistry: PluginRegistry;
  let relationshipRepository: RelationshipRepository;
  let tagRepository: TagRepository;
  let eventRepository: EventRepository;
  let campaignRepository: CampaignRepository;
  let findPendingSheetRequest: ReturnType<typeof vi.fn>;
  let service: EntityService;

  beforeEach(() => {
    repository = makeRepository();
    noteLinkRepository = makeNoteLinkRepository();
    campaignMemberRepository = makeCampaignMemberRepository();
    pluginRegistry = makePluginRegistry();
    relationshipRepository = makeRelationshipRepository();
    tagRepository = makeTagRepository();
    eventRepository = makeEventRepository();
    campaignRepository = makeCampaignRepository();
    // Matches testPlugin's manifest id, so every existing test that exercises
    // TestExtended/TestOther/TestPlace keeps passing under the campaign-system
    // gate added to validateExtensionValues/validateSheetValues — tests that
    // care about a mismatched or absent system override this per-case.
    vi.mocked(campaignRepository.findById).mockResolvedValue(
      Campaign.create({ name: "Table", systemId: "test-plugin" }),
    );
    service = new EntityService(
      repository,
      noteLinkRepository,
      campaignMemberRepository,
      pluginRegistry,
      relationshipRepository,
      tagRepository,
      eventRepository,
      campaignRepository,
      { findPendingByEntity: (findPendingSheetRequest = vi.fn()) },
    );
    findPendingSheetRequest.mockResolvedValue(null);
  });

  describe("sheet lock while a change request is pending", () => {
    function pendingRequest() {
      return { isPending: () => true };
    }

    it("refuses a writer's sheet save", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      findPendingSheetRequest.mockResolvedValue(pendingRequest());

      await expect(
        service.updateEntity({
          id: entity.Id.toString(),
          extensionValues: { nickname: "Hurt" },
        }),
      ).rejects.toThrow(/locked while a change request/);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("refuses a type change, which rewrites the sheet too", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      findPendingSheetRequest.mockResolvedValue(pendingRequest());

      await expect(
        service.updateEntity({ id: entity.Id.toString(), type: "TestOther" }),
      ).rejects.toThrow(/locked/);
    });

    it("still allows edits that leave the sheet alone", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      findPendingSheetRequest.mockResolvedValue(pendingRequest());

      await service.updateEntity({
        id: entity.Id.toString(),
        description: "Seen at the docks",
      });

      expect(entity.Description).toBe("Seen at the docks");
    });

    it("lets the approval itself write through", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      findPendingSheetRequest.mockResolvedValue(pendingRequest());

      await service.updateEntity(
        { id: entity.Id.toString(), extensionValues: { nickname: "Shadow" } },
        { applyingSheetChangeRequest: true },
      );

      expect(entity.ExtensionValues).toEqual({ nickname: "Shadow" });
    });
  });

  describe("createEntity", () => {
    it("creates the entity when the name is free", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      const entity = await service.createEntity(createDto);

      expect(entity.Name).toBe("Goblin");
      expect(repository.create).toHaveBeenCalledWith(entity);
    });

    it("rejects a duplicate name within the campaign", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(true);

      await expect(service.createEntity(createDto)).rejects.toThrow(
        ValidationError,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("validates the trimmed type, so padding can't dodge the extension's category check", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      await expect(
        service.createEntity({
          ...createDto,
          type: "TestPlace ",
          category: EntityCategory.CHARACTER,
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("checks uniqueness against the trimmed name that will be stored", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      await service.createEntity({ ...createDto, name: "Goblin  " });

      expect(repository.existsByName).toHaveBeenCalledWith(
        createDto.campaignId,
        "Goblin",
      );
    });

    it("creates a Player Character with an owner already a member of the campaign", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);
      const member = CampaignMember.create({
        campaignId: "campaign-1",
        userId: UserId.create(),
        role: "PLAYER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(member);

      const entity = await service.createEntity({
        ...createDto,
        isPlayerCharacter: true,
        ownerUserId: member.UserId.toString(),
      });

      expect(entity.OwnerUserId).toBe(member.UserId.toString());
    });

    it("rejects an owner who isn't a member of the entity's campaign", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);

      await expect(
        service.createEntity({
          ...createDto,
          isPlayerCharacter: true,
          ownerUserId: UserId.create().toString(),
        }),
      ).rejects.toThrow(NotFoundError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("persists extensionValues that satisfy a registered plugin's schema", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      const entity = await service.createEntity({
        ...createDto,
        type: "TestExtended",
        extensionValues: { nickname: "Grubby" },
      });

      expect(entity.ExtensionValues).toEqual({ nickname: "Grubby" });
    });

    it("rejects extensionValues that fail a registered plugin's schema", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      await expect(
        service.createEntity({
          ...createDto,
          type: "TestExtended",
          extensionValues: { nickname: 123 as never },
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    // Only the schema's own keys are type-checked, so anything else rides
    // into the Json column unexamined. The size cap is what stops a campaign
    // writer using the row as free storage.
    it("rejects extensionValues past the size cap", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      await expect(
        service.createEntity({
          ...createDto,
          type: "TestExtended",
          extensionValues: {
            nickname: "x".repeat(MAX_EXTENSION_VALUES_BYTES + 1),
          },
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    // JSON.stringify recurses, so measuring a value nested this deep used to
    // throw a RangeError — a masked 500 — instead of a validation error.
    it("rejects deeply nested extensionValues as a validation error", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);
      let deep: unknown = 0;
      for (let i = 0; i < 200_000; i++) deep = [deep];

      await expect(
        service.createEntity({
          ...createDto,
          type: "TestExtended",
          extensionValues: { nickname: deep as never },
        }),
      ).rejects.toThrow("nested too deeply");
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects extensionValues when the type's category doesn't match the registered extension's", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      await expect(
        service.createEntity({
          ...createDto,
          type: "TestExtended",
          category: EntityCategory.LOCATION,
          extensionValues: { nickname: "Grubby" },
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects extensionValues for a type with no registered plugin extension", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      await expect(
        service.createEntity({
          ...createDto,
          extensionValues: { anything: "goes" },
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("creates an entity of an unregistered type with no extensionValues, unaffected", async () => {
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      const entity = await service.createEntity(createDto);

      expect(entity.ExtensionValues).toEqual({});
      expect(repository.create).toHaveBeenCalledWith(entity);
    });

    // The plugin-leak regression: a plugin-owned entity type must only be
    // usable in a campaign that declares that plugin as its system.
    describe("campaign system gating", () => {
      it("rejects a plugin-owned type when the campaign has no declared system", async () => {
        vi.mocked(repository.existsByName).mockResolvedValue(false);
        vi.mocked(campaignRepository.findById).mockResolvedValue(
          Campaign.create({ name: "Table", systemId: null }),
        );

        await expect(
          service.createEntity({ ...createDto, type: "TestExtended" }),
        ).rejects.toThrow(ValidationError);
        expect(repository.create).not.toHaveBeenCalled();
      });

      it("rejects a plugin-owned type when the campaign declares a different system", async () => {
        vi.mocked(repository.existsByName).mockResolvedValue(false);
        vi.mocked(campaignRepository.findById).mockResolvedValue(
          Campaign.create({ name: "Table", systemId: "other-plugin" }),
        );

        await expect(
          service.createEntity({ ...createDto, type: "TestExtended" }),
        ).rejects.toThrow(ValidationError);
        expect(repository.create).not.toHaveBeenCalled();
      });

      it("rejects a plugin-owned type with no extensionValues at all — the type itself is the leak", async () => {
        vi.mocked(repository.existsByName).mockResolvedValue(false);
        vi.mocked(campaignRepository.findById).mockResolvedValue(
          Campaign.create({ name: "Table", systemId: null }),
        );

        await expect(
          service.createEntity({ ...createDto, type: "TestExtended" }),
        ).rejects.toThrow(
          "belongs to a different campaign system and isn't available here",
        );
      });

      it("still allows an unregistered core type when the campaign has no declared system", async () => {
        vi.mocked(repository.existsByName).mockResolvedValue(false);
        vi.mocked(campaignRepository.findById).mockResolvedValue(
          Campaign.create({ name: "Table", systemId: null }),
        );

        const entity = await service.createEntity(createDto);

        expect(entity.Type).toBe(createDto.type);
        expect(repository.create).toHaveBeenCalledWith(entity);
      });

      it("allows a plugin-owned type when the campaign declares that plugin's system", async () => {
        vi.mocked(repository.existsByName).mockResolvedValue(false);
        vi.mocked(campaignRepository.findById).mockResolvedValue(
          Campaign.create({ name: "Table", systemId: "test-plugin" }),
        );

        const entity = await service.createEntity({
          ...createDto,
          type: "TestExtended",
        });

        expect(entity.Type).toBe("TestExtended");
        expect(repository.create).toHaveBeenCalledWith(entity);
      });
    });
  });

  describe("updateEntity", () => {
    it("throws NotFoundError when the entity does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.updateEntity({ id: "missing" })).rejects.toThrow(
        NotFoundError,
      );
    });

    it("updates fields without checking name uniqueness when name is unchanged", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        name: entity.Name,
        description: "New description",
      });

      expect(repository.existsByName).not.toHaveBeenCalled();
      expect(entity.Description).toBe("New description");
    });

    it("rejects renaming to a name already used in the campaign", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);
      vi.mocked(repository.existsByName).mockResolvedValue(true);

      await expect(
        service.updateEntity({ id: entity.Id.toString(), name: "Orc" }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("renames, changes icon and visibility", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);
      vi.mocked(repository.existsByName).mockResolvedValue(false);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        name: "Orc",
        icon: "orc.png",
        visibility: EntityVisibility.PRIVATE,
      });

      expect(updated.Name).toBe("Orc");
      expect(updated.Icon).toBe("orc.png");
      expect(updated.Visibility).toBe(EntityVisibility.PRIVATE);
      expect(repository.update).toHaveBeenCalledWith(entity, {
        sheet: undefined,
      });
    });

    it.each([
      ["name"],
      ["type"],
      ["category"],
      ["visibility"],
      ["isPlayerCharacter"],
      ["hiddenFromGraph"],
      ["sheetPublic"],
    ])(
      "rejects an explicit null %s as invalid input, not an internal error",
      async (field) => {
        const entity = Entity.create(createDto);
        vi.mocked(repository.findById).mockResolvedValue(entity);

        await expect(
          service.updateEntity({
            id: entity.Id.toString(),
            [field]: null,
          } as never),
        ).rejects.toThrow(ValidationError);
        expect(repository.update).not.toHaveBeenCalled();
      },
    );

    it("passes the approval claim through to the repository write", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      const claim = {
        kind: "approve" as const,
        requestId: "request-1",
        expectedUpdatedAt: new Date(0),
        reviewerUserId: "reviewer-1",
        reviewedAt: new Date(1),
        updatedAt: new Date(1),
      };

      await service.updateEntity(
        { id: entity.Id.toString(), extensionValues: { nickname: "Sneak" } },
        { applyingSheetChangeRequest: claim },
      );

      expect(repository.update).toHaveBeenCalledWith(
        entity,
        expect.objectContaining({ sheet: claim }),
      );
    });

    it("changes and clears the color", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        color: "#4287f5",
      });
      expect(updated.Color).toBe("#4287f5");

      const cleared = await service.updateEntity({
        id: entity.Id.toString(),
        color: null,
      });
      expect(cleared.Color).toBeNull();
    });

    it("flags an existing CHARACTER entity as a Player Character", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        isPlayerCharacter: true,
      });

      expect(updated.IsPlayerCharacter).toBe(true);
    });

    it("moves category to CHARACTER and flags Player Character in the same call", async () => {
      const entity = Entity.create({
        ...createDto,
        category: EntityCategory.LOCATION,
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        category: EntityCategory.CHARACTER,
        isPlayerCharacter: true,
      });

      expect(updated.Category).toBe(EntityCategory.CHARACTER);
      expect(updated.IsPlayerCharacter).toBe(true);
    });

    it("un-flags Player Character and moves category away from CHARACTER in the same call", async () => {
      const entity = Entity.create({ ...createDto, isPlayerCharacter: true });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        category: EntityCategory.LOCATION,
        isPlayerCharacter: false,
      });

      expect(updated.Category).toBe(EntityCategory.LOCATION);
      expect(updated.IsPlayerCharacter).toBe(false);
    });

    it("rejects moving category away from CHARACTER while still flagged as a Player Character", async () => {
      const entity = Entity.create({ ...createDto, isPlayerCharacter: true });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await expect(
        service.updateEntity({
          id: entity.Id.toString(),
          category: EntityCategory.LOCATION,
        }),
      ).rejects.toThrow(ValidationError);
    });

    it("hides and un-hides a non-CHARACTER entity from the graph", async () => {
      const entity = Entity.create({
        ...createDto,
        category: EntityCategory.ITEM,
        hiddenFromGraph: false,
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const hidden = await service.updateEntity({
        id: entity.Id.toString(),
        hiddenFromGraph: true,
      });
      expect(hidden.HiddenFromGraph).toBe(true);

      const shown = await service.updateEntity({
        id: entity.Id.toString(),
        hiddenFromGraph: false,
      });
      expect(shown.HiddenFromGraph).toBe(false);
    });

    it("rejects hiding a CHARACTER entity from the graph", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await expect(
        service.updateEntity({
          id: entity.Id.toString(),
          hiddenFromGraph: true,
        }),
      ).rejects.toThrow(ValidationError);
    });

    it("accepts hiddenFromGraph true when demoting out of CHARACTER in the same call", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        category: EntityCategory.ITEM,
        hiddenFromGraph: true,
      });

      expect(updated.Category).toBe(EntityCategory.ITEM);
      expect(updated.HiddenFromGraph).toBe(true);
    });

    it("links an owner already a member of the entity's campaign", async () => {
      const entity = Entity.create({ ...createDto, isPlayerCharacter: true });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      const member = CampaignMember.create({
        campaignId: entity.CampaignId,
        userId: UserId.create(),
        role: "PLAYER",
      });
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(member);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        ownerUserId: member.UserId.toString(),
      });

      expect(updated.OwnerUserId).toBe(member.UserId.toString());
      expect(
        campaignMemberRepository.findByCampaignAndUser,
      ).toHaveBeenCalledWith(entity.CampaignId, member.UserId);
    });

    it("drops an owner link whose member was removed while the request ran", async () => {
      const entity = Entity.create({ ...createDto, isPlayerCharacter: true });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      const member = CampaignMember.create({
        campaignId: entity.CampaignId,
        userId: UserId.create(),
        role: "PLAYER",
      });
      // A member at the pre-write check, gone by the time the write landed.
      vi.mocked(campaignMemberRepository.findByCampaignAndUser)
        .mockResolvedValueOnce(member)
        .mockResolvedValueOnce(null);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        ownerUserId: member.UserId.toString(),
      });

      expect(updated.OwnerUserId).toBeNull();
      expect(repository.update).toHaveBeenCalledTimes(2);
    });

    it("clears the owner when ownerUserId is set to null", async () => {
      const entity = Entity.create({ ...createDto, isPlayerCharacter: true });
      entity.linkOwner("user-1");
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        ownerUserId: null,
      });

      expect(updated.OwnerUserId).toBeNull();
      expect(
        campaignMemberRepository.findByCampaignAndUser,
      ).not.toHaveBeenCalled();
    });

    it("rejects an owner who isn't a member of the entity's campaign", async () => {
      const entity = Entity.create({ ...createDto, isPlayerCharacter: true });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);

      await expect(
        service.updateEntity({
          id: entity.Id.toString(),
          ownerUserId: UserId.create().toString(),
        }),
      ).rejects.toThrow(NotFoundError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("un-flags Player Character and clears its owner in the same call", async () => {
      const entity = Entity.create({ ...createDto, isPlayerCharacter: true });
      entity.linkOwner("user-1");
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        isPlayerCharacter: false,
        ownerUserId: null,
      });

      expect(updated.IsPlayerCharacter).toBe(false);
      expect(updated.OwnerUserId).toBeNull();
    });

    it("replaces extensionValues wholesale", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestExtended",
        extensionValues: { nickname: "Grubby" },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        extensionValues: { nickname: "Sir Grubbington" },
      });

      expect(updated.ExtensionValues).toEqual({ nickname: "Sir Grubbington" });
    });

    describe("extensionValuesPatch", () => {
      function patchOptions() {
        const call = vi.mocked(repository.update).mock.calls.at(-1);
        return call?.[1];
      }

      it("hands the repository a patch merged over the sheet as stored at write time", async () => {
        const entity = Entity.create({
          ...createDto,
          type: "TestExtended",
          extensionValues: { nickname: "Grubby" },
        });
        vi.mocked(repository.findById).mockResolvedValue(entity);

        await service.updateEntity({
          id: entity.Id.toString(),
          extensionValuesPatch: { nickname: "Sir Grubbington" },
        });

        const options = patchOptions();
        expect(options?.sheet).toEqual({ kind: "unlocked" });
        expect(options?.extensionValuesPatch?.patch).toEqual({
          nickname: "Sir Grubbington",
        });
        // The merge itself is the repository's (it needs the stored row);
        // the service must not have replaced the sheet with the patch alone.
        expect(entity.ExtensionValues).toEqual({ nickname: "Grubby" });
      });

      it("validates the merged sheet against the plugin schema", async () => {
        const entity = Entity.create({ ...createDto, type: "TestExtended" });
        vi.mocked(repository.findById).mockResolvedValue(entity);

        await service.updateEntity({
          id: entity.Id.toString(),
          extensionValuesPatch: { nickname: "ok" },
        });
        const validate = patchOptions()!.extensionValuesPatch!.validate;

        expect(() => validate({ nickname: "ok" }, {})).not.toThrow();
        expect(() => validate({ nickname: 123 as never }, {})).toThrow(
          ValidationError,
        );
        // A createOnly answer already stored can't be changed by a patch.
        expect(() => validate({ sealed: false }, { sealed: true })).toThrow(
          ValidationError,
        );
      });

      it("refuses a patch alongside a whole-sheet write", async () => {
        const entity = Entity.create({ ...createDto, type: "TestExtended" });
        vi.mocked(repository.findById).mockResolvedValue(entity);

        await expect(
          service.updateEntity({
            id: entity.Id.toString(),
            extensionValues: { nickname: "a" },
            extensionValuesPatch: { nickname: "b" },
          }),
        ).rejects.toThrow(ValidationError);
        expect(repository.update).not.toHaveBeenCalled();
      });

      it("refuses a patch alongside a type change", async () => {
        const entity = Entity.create({ ...createDto, type: "TestExtended" });
        vi.mocked(repository.findById).mockResolvedValue(entity);

        await expect(
          service.updateEntity({
            id: entity.Id.toString(),
            type: "TestOther",
            extensionValuesPatch: { menace: 3 },
          }),
        ).rejects.toThrow(ValidationError);
        expect(repository.update).not.toHaveBeenCalled();
      });

      it("refuses a null patch", async () => {
        const entity = Entity.create({ ...createDto, type: "TestExtended" });
        vi.mocked(repository.findById).mockResolvedValue(entity);

        await expect(
          service.updateEntity({
            id: entity.Id.toString(),
            extensionValuesPatch: null as never,
          }),
        ).rejects.toThrow(ValidationError);
      });
    });

    it("rejects updateEntity extensionValues that fail the registered schema", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await expect(
        service.updateEntity({
          id: entity.Id.toString(),
          extensionValues: { nickname: 123 as never },
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("validates extensionValues against the entity's own type/category, not any dto override", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        category: EntityCategory.CHARACTER,
        extensionValues: { nickname: "Grubby" },
      });

      expect(updated.ExtensionValues).toEqual({ nickname: "Grubby" });
    });

    it("rejects changing a createOnly field that was answered at creation", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestExtended",
        extensionValues: { sealed: true },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await expect(
        service.updateEntity({
          id: entity.Id.toString(),
          extensionValues: { sealed: false },
        }),
      ).rejects.toThrow("cannot be changed");
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("accepts a save that re-sends the same createOnly value alongside other edits", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestExtended",
        extensionValues: { sealed: true, nickname: "Grubby" },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        extensionValues: { sealed: true, nickname: "Sir Grubbington" },
      });

      expect(updated.ExtensionValues).toEqual({
        sealed: true,
        nickname: "Sir Grubbington",
      });
    });

    it("accepts the first answer on an entity created before the field existed", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        extensionValues: { sealed: true },
      });

      expect(updated.ExtensionValues).toEqual({ sealed: true });
    });

    // The check above runs against the copy this request loaded; a patch
    // landing in between may have answered the field since. The write re-runs
    // it under the row lock against what is stored then.
    it("re-checks createOnly answers against the stored sheet inside the write", async () => {
      const entity = Entity.create({ ...createDto, type: "TestExtended" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        extensionValues: { sealed: false },
      });

      const options = vi.mocked(repository.update).mock.calls.at(-1)?.[1];
      expect(options?.validateAgainstStoredSheet).toBeTypeOf("function");
      expect(() =>
        options!.validateAgainstStoredSheet!({ sealed: true }),
      ).toThrow("cannot be changed");
      expect(() => options!.validateAgainstStoredSheet!({})).not.toThrow();
    });

    it("lets a createOnly field be answered again after a type change dropped it", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestExtended",
        extensionValues: { sealed: true },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestOther",
      });
      expect(entity.ExtensionValues).toEqual({});

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestExtended",
        extensionValues: { sealed: false },
      });

      expect(updated.ExtensionValues).toEqual({ sealed: false });
    });
  });

  describe("sticky fields", () => {
    function withStepDone() {
      const entity = Entity.create({
        ...createDto,
        type: "TestExtended",
        isPlayerCharacter: true,
        ownerUserId: "user-1",
        extensionValues: { stepDone: true, nickname: "Grubby" },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({
          campaignId: "campaign-1",
          userId: UserId.fromString("user-1"),
          role: "PLAYER",
        }),
      );
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({
          name: "Table",
          requireSheetApproval: false,
          systemId: "test-plugin",
        }),
      );
      return entity;
    }

    it("lets a writer reset a settled sticky field", async () => {
      const entity = withStepDone();

      const updated = await service.updateEntity({
        id: entity.Id.toString(),
        extensionValues: { stepDone: false, nickname: "Grubby" },
      });

      expect(updated.ExtensionValues.stepDone).toBe(false);
      const options = vi.mocked(repository.update).mock.calls.at(-1)?.[1];
      expect(() =>
        options!.validateAgainstStoredSheet!({ stepDone: true }),
      ).not.toThrow();
    });

    it("refuses an approved change request that winds a sticky field back", async () => {
      const entity = withStepDone();
      const applying = {
        kind: "approve" as const,
        requestId: "request-1",
        expectedUpdatedAt: new Date(),
        reviewerUserId: "keeper",
        reviewedAt: new Date(),
        updatedAt: new Date(),
      };

      await expect(
        service.updateEntity(
          { id: entity.Id.toString(), extensionValues: { stepDone: false } },
          { applyingSheetChangeRequest: applying },
        ),
      ).rejects.toThrow("only a storyteller can change it");
      expect(repository.update).not.toHaveBeenCalled();

      // Re-checked against the stored sheet inside the write, too.
      vi.mocked(repository.findById).mockResolvedValue(
        Entity.create({ ...createDto, type: "TestExtended" }),
      );
      await service.updateEntity(
        { id: entity.Id.toString(), extensionValues: { stepDone: false } },
        { applyingSheetChangeRequest: applying },
      );
      const options = vi.mocked(repository.update).mock.calls.at(-1)?.[1];
      expect(() =>
        options!.validateAgainstStoredSheet!({ stepDone: true }),
      ).toThrow("only a storyteller can change it");
    });

    it("refuses the owner winding a sticky field back, whole-sheet or patch", async () => {
      const entity = withStepDone();

      await expect(
        service.updateEntityAsOwner(
          { id: entity.Id.toString(), extensionValues: { stepDone: false } },
          "user-1",
        ),
      ).rejects.toThrow("only a storyteller can change it");
      await expect(
        service.updateEntityAsOwner(
          { id: entity.Id.toString(), extensionValues: {} },
          "user-1",
        ),
      ).rejects.toThrow("only a storyteller can change it");
      expect(repository.update).not.toHaveBeenCalled();

      await service.updateEntityAsOwner(
        {
          id: entity.Id.toString(),
          extensionValuesPatch: { stepDone: false },
        },
        "user-1",
      );
      const validate = vi.mocked(repository.update).mock.calls.at(-1)?.[1]
        ?.extensionValuesPatch?.validate;
      expect(() => validate!({ stepDone: false }, { stepDone: true })).toThrow(
        "only a storyteller can change it",
      );
      expect(() => validate!({ stepDone: true }, {})).not.toThrow();
    });

    it("lets the owner set a sticky field and re-send it unchanged", async () => {
      const entity = withStepDone();

      await service.updateEntityAsOwner(
        {
          id: entity.Id.toString(),
          extensionValues: { stepDone: true, nickname: "Sir Grubbington" },
        },
        "user-1",
      );
      const options = vi.mocked(repository.update).mock.calls.at(-1)?.[1];
      // The stored-sheet re-check refuses it only if a writer's write had
      // settled something this one would undo.
      expect(() =>
        options!.validateAgainstStoredSheet!({ stepDone: false }),
      ).not.toThrow();
      expect(() =>
        options!.validateAgainstStoredSheet!({ stepDone: true }),
      ).not.toThrow();
    });

    it("refuses a change request proposal that winds a sticky field back", () => {
      const entity = withStepDone();

      expect(() =>
        service.validateSheetValues(entity, { stepDone: false }, "test-plugin"),
      ).toThrow("only a storyteller can change it");
      expect(() =>
        service.validateSheetValues(
          entity,
          { stepDone: true, nickname: "x" },
          "test-plugin",
        ),
      ).not.toThrow();
    });
  });

  describe("updateEntity type changes", () => {
    function extendedEntity(
      extensionValues: Record<string, string | number> = {},
    ) {
      return Entity.create({
        ...createDto,
        type: "TestExtended",
        extensionValues,
      });
    }

    it("changes the type", async () => {
      const entity = extendedEntity();
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestOther",
      });

      expect(entity.Type).toBe("TestOther");
      expect(repository.update).toHaveBeenCalledWith(entity, {
        sheet: { kind: "unlocked" },
      });
    });

    it("keeps field values the new type also defines and drops the rest", async () => {
      const entity = extendedEntity({ nickname: "Sneak" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestOther",
      });

      expect(entity.ExtensionValues).toEqual({ nickname: "Sneak" });
    });

    it("drops values the new type has no field for", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestOther",
        extensionValues: { nickname: "Sneak", menace: 7 },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestExtended",
      });

      // `menace` exists only on TestOther. Carrying it over would leave a key
      // the new schema rejects on the next save.
      expect(entity.ExtensionValues).toEqual({ nickname: "Sneak" });
    });

    it("clears everything when the new type has no plugin extension", async () => {
      const entity = extendedEntity({ nickname: "Sneak" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "PlainThing",
      });

      expect(entity.ExtensionValues).toEqual({});
    });

    it("rejects a type whose extension belongs to another category", async () => {
      const entity = extendedEntity();
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await expect(
        service.updateEntity({ id: entity.Id.toString(), type: "TestPlace" }),
      ).rejects.toThrow(ValidationError);
    });

    it("rejects a category change alone that the type's extension forbids", async () => {
      const entity = extendedEntity();
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await expect(
        service.updateEntity({
          id: entity.Id.toString(),
          category: EntityCategory.ITEM,
        }),
      ).rejects.toThrow("must be category CHARACTER");
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("still lets a type with no extension change category freely", async () => {
      const entity = Entity.create({ ...createDto, type: "PlainThing" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        category: EntityCategory.ITEM,
      });

      expect(entity.Category).toBe(EntityCategory.ITEM);
    });

    it("rejects changing to a plugin-owned type when the campaign has no declared system", async () => {
      const entity = Entity.create({ ...createDto, type: "PlainThing" });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: null }),
      );

      await expect(
        service.updateEntity({
          id: entity.Id.toString(),
          type: "TestExtended",
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("only fetches the campaign once for a call that changes both type and extensionValues", async () => {
      const entity = extendedEntity({ nickname: "Sneak" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestOther",
        extensionValues: { nickname: "Shadow", menace: 3 },
      });

      expect(campaignRepository.findById).toHaveBeenCalledTimes(1);
    });

    it("accepts a type change that moves category in the same call", async () => {
      const entity = extendedEntity({ nickname: "Sneak" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestPlace",
        category: EntityCategory.LOCATION,
      });

      expect(entity.Type).toBe("TestPlace");
      expect(entity.Category).toBe(EntityCategory.LOCATION);
      expect(entity.ExtensionValues).toEqual({});
    });

    it("leaves values alone when the type is set to what it already was", async () => {
      const entity = extendedEntity({ nickname: "Sneak" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestExtended",
      });

      expect(entity.ExtensionValues).toEqual({ nickname: "Sneak" });
    });

    it("lets an explicit extensionValues win over the carry-over", async () => {
      const entity = extendedEntity({ nickname: "Sneak" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestOther",
        extensionValues: { menace: 3 },
      });

      expect(entity.ExtensionValues).toEqual({ menace: 3 });
    });

    it("drops a shared value the new type's bounds reject instead of failing the change", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestOther",
        extensionValues: { nickname: "Brute", power: 150 },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestExtended",
      });

      expect(entity.Type).toBe("TestExtended");
      expect(entity.ExtensionValues).toEqual({ nickname: "Brute" });
    });

    it("validates the explicit sheet rather than the carry-over when both arrive", async () => {
      const entity = extendedEntity({ nickname: "Sneak" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.updateEntity({
        id: entity.Id.toString(),
        type: "TestStrict",
        extensionValues: { rank: "Captain" },
      });

      expect(entity.Type).toBe("TestStrict");
      expect(entity.ExtensionValues).toEqual({ rank: "Captain" });
    });

    it("still refuses a change into a type whose required field nothing supplies", async () => {
      const entity = extendedEntity({ nickname: "Sneak" });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await expect(
        service.updateEntity({ id: entity.Id.toString(), type: "TestStrict" }),
      ).rejects.toThrow("Field 'rank' is required.");
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe("previewTypeChange", () => {
    it("reports which field values a change would keep and drop", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestOther",
        extensionValues: { nickname: "Sneak", menace: 7 },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const preview = await service.previewTypeChange(
        entity.Id.toString(),
        "TestExtended",
      );

      expect(preview.keptKeys).toEqual(["nickname"]);
      expect(preview.droppedKeys).toEqual(["menace"]);
      // Strictly read-only.
      expect(entity.Type).toBe("TestOther");
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("reports a shared value the new type's bounds reject as dropped", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestOther",
        extensionValues: { nickname: "Brute", power: 150 },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const preview = await service.previewTypeChange(
        entity.Id.toString(),
        "TestExtended",
      );

      expect(preview.keptKeys).toEqual(["nickname"]);
      expect(preview.droppedKeys).toEqual(["power"]);
    });

    it("trims the target type the way updateEntity does", async () => {
      const entity = Entity.create({
        ...createDto,
        type: "TestOther",
        extensionValues: { nickname: "Sneak" },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const preview = await service.previewTypeChange(
        entity.Id.toString(),
        "  TestExtended ",
      );

      expect(preview.keptKeys).toEqual(["nickname"]);
      expect(preview.droppedKeys).toEqual([]);
    });

    it("throws NotFoundError when the entity does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.previewTypeChange("missing", "TestExtended"),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("deleteEntity", () => {
    it("throws NotFoundError when the entity does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.deleteEntity("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("soft-deletes the entity and persists it with its cascade", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.deleteEntity(entity.Id.toString());

      expect(entity.isDeleted()).toBe(true);
      expect(repository.softDeleteWithCascade).toHaveBeenCalledWith(entity);
    });

    // The delete is soft, so none of the schema's ON DELETE CASCADE rules
    // fire — every row referencing the entity stays live and pointing at
    // something that no longer resolves unless it is cleared.
    //
    // Clearing them used to be five sequential writes from this service, with
    // deletedAt stamped first and event participations detached last, so a
    // failure in between left a deleted entity rendering on the timeline with
    // its full sheet. It is now one transaction in the repository; what that
    // transaction actually clears is asserted by
    // PrismaEntityRepository.integration.test.ts, since only a real database
    // can show the rows going away together.
    it("delegates the whole cascade to one call, not five", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await service.deleteEntity(entity.Id.toString());

      expect(repository.softDeleteWithCascade).toHaveBeenCalledTimes(1);
      expect(repository.update).not.toHaveBeenCalled();
      expect(noteLinkRepository.deleteByTargetEntity).not.toHaveBeenCalled();
      expect(relationshipRepository.deleteByEntity).not.toHaveBeenCalled();
      expect(tagRepository.detachAllFromEntity).not.toHaveBeenCalled();
      expect(
        eventRepository.detachParticipantFromAllEvents,
      ).not.toHaveBeenCalled();
    });

    it("does not touch an entity that was already deleted", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.deleteEntity("missing")).rejects.toThrow(
        NotFoundError,
      );

      expect(relationshipRepository.deleteByEntity).not.toHaveBeenCalled();
      expect(tagRepository.detachAllFromEntity).not.toHaveBeenCalled();
      expect(
        eventRepository.detachParticipantFromAllEvents,
      ).not.toHaveBeenCalled();
    });
  });

  describe("getEntity", () => {
    it("throws NotFoundError when the entity does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.getEntity("missing")).rejects.toThrow(NotFoundError);
    });

    it("returns the entity when found", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      await expect(service.getEntity(entity.Id.toString())).resolves.toBe(
        entity,
      );
    });
  });

  describe("setEntityImage", () => {
    it("throws NotFoundError when the entity does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.setEntityImage("missing", "/uploads/missing/a.png"),
      ).rejects.toThrow(NotFoundError);
    });

    it("sets the image and persists the entity", async () => {
      const entity = Entity.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(entity);

      const updated = await service.setEntityImage(
        entity.Id.toString(),
        "/uploads/entity-1/a.png",
      );

      expect(updated.Image).toBe("/uploads/entity-1/a.png");
      expect(repository.update).toHaveBeenCalledWith(entity);
    });
  });

  describe("listVisibleEntities / listVisibleEntityIds", () => {
    const viewer = { userId: "user-1", role: "PLAYER" as const };

    it("asks the repository for a visibility-filtered page", async () => {
      const entities = [Entity.create(createDto)];
      vi.mocked(repository.findVisiblePage).mockResolvedValue(entities);

      await expect(
        service.listVisibleEntities("campaign-1", viewer, {
          afterId: "e-1",
          limit: 10,
        }),
      ).resolves.toBe(entities);
      expect(repository.findVisiblePage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        viewer,
        filter: undefined,
        afterId: "e-1",
        limit: 10,
      });
    });

    it.each([
      { tagIds: Array.from({ length: 101 }, (_, i) => `t-${i}`) },
      { nameContains: "x".repeat(256) },
    ])("refuses an unbounded filter %#", async (filter) => {
      await expect(
        service.listVisibleEntities("campaign-1", viewer, { limit: 5 }, filter),
      ).rejects.toThrow(ValidationError);
      expect(repository.findVisiblePage).not.toHaveBeenCalled();
    });

    it("passes the filter through to the repository unchanged", async () => {
      vi.mocked(repository.findVisiblePage).mockResolvedValue([]);
      const filter = { type: "npc", nameContains: "gob", tagIds: ["tag-1"] };

      await service.listVisibleEntities(
        "campaign-1",
        viewer,
        { limit: 5 },
        filter,
      );

      expect(repository.findVisiblePage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        viewer,
        filter,
        limit: 5,
      });
    });

    it("returns the visible ids as a set", async () => {
      vi.mocked(repository.findVisibleIds).mockResolvedValue(["a", "b", "a"]);

      await expect(
        service.listVisibleEntityIds("campaign-1", viewer),
      ).resolves.toEqual(new Set(["a", "b"]));
      expect(repository.findVisibleIds).toHaveBeenCalledWith(
        "campaign-1",
        viewer,
      );
    });
  });

  describe("updateEntityAsOwner", () => {
    function makeOwnedPc(overrides?: {
      ownerUserId?: string | null;
      isPlayerCharacter?: boolean;
    }) {
      return Entity.create({
        campaignId: "campaign-1",
        type: "TestExtended",
        category: EntityCategory.CHARACTER,
        name: "Alice's PC",
        visibility: EntityVisibility.STORYTELLER,
        isPlayerCharacter: overrides?.isPlayerCharacter ?? true,
        ownerUserId:
          overrides?.ownerUserId === undefined
            ? "user-1"
            : overrides.ownerUserId,
        extensionValues: { nickname: "Sneak" },
      });
    }

    beforeEach(() => {
      // The owner path needs the owner to still be a PLAYER of the campaign.
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({
          campaignId: "campaign-1",
          userId: UserId.fromString("user-1"),
          role: "PLAYER",
        }),
      );
    });

    it("refuses an owner who has been demoted to OBSERVER", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(
        CampaignMember.create({
          campaignId: "campaign-1",
          userId: UserId.fromString("user-1"),
          role: "OBSERVER",
        }),
      );

      await expect(
        service.updateEntityAsOwner(
          { id: entity.Id.toString(), description: "Still mine?" },
          "user-1",
        ),
      ).rejects.toThrow(ForbiddenError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    function mockCampaign(requireSheetApproval: boolean) {
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({
          name: "Table",
          requireSheetApproval,
          systemId: "test-plugin",
        }),
      );
    }

    it("lets the owning player change description and sheet", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(false);

      const updated = await service.updateEntityAsOwner(
        {
          id: entity.Id.toString(),
          description: "A new backstory",
          extensionValues: { nickname: "Shadow" },
        },
        "user-1",
      );

      expect(updated.Description).toBe("A new backstory");
      expect(updated.ExtensionValues).toEqual({ nickname: "Shadow" });
      expect(repository.update).toHaveBeenCalledWith(
        entity,
        expect.objectContaining({ sheet: { kind: "unlocked" } }),
      );
    });

    // Same race updateEntity closes: a Storyteller's patch can answer a createOnly
    // field between this request's load and its write, and the player's
    // whole-sheet save must not overturn it.
    it("re-checks the owner's whole-sheet write against the stored sheet", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(false);

      await service.updateEntityAsOwner(
        { id: entity.Id.toString(), extensionValues: { sealed: false } },
        "user-1",
      );

      const options = vi.mocked(repository.update).mock.calls.at(-1)?.[1];
      expect(options?.validateAgainstStoredSheet).toBeTypeOf("function");
      expect(() =>
        options!.validateAgainstStoredSheet!({ sealed: true }),
      ).toThrow("cannot be changed");
      expect(() => options!.validateAgainstStoredSheet!({})).not.toThrow();
    });

    it("lets the owning player save only the keys they changed", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(false);

      await service.updateEntityAsOwner(
        {
          id: entity.Id.toString(),
          extensionValuesPatch: { nickname: "Shadow" },
        },
        "user-1",
      );

      const options = vi.mocked(repository.update).mock.calls.at(-1)?.[1];
      expect(options?.sheet).toEqual({ kind: "unlocked" });
      expect(options?.extensionValuesPatch?.patch).toEqual({
        nickname: "Shadow",
      });
      // Merged by the repository against the stored row, not replaced here.
      expect(entity.ExtensionValues).toEqual({ nickname: "Sneak" });
      const validate = options!.extensionValuesPatch!.validate;
      expect(() => validate({ nickname: 42 as never }, {})).toThrow(
        ValidationError,
      );
    });

    it("refuses an owner's patch while the campaign requires approval", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(true);

      await expect(
        service.updateEntityAsOwner(
          { id: entity.Id.toString(), extensionValuesPatch: { nickname: "X" } },
          "user-1",
        ),
      ).rejects.toThrow(/sheet change request/);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("refuses an owner's patch alongside a whole-sheet write", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(false);

      await expect(
        service.updateEntityAsOwner(
          {
            id: entity.Id.toString(),
            extensionValues: { nickname: "X" },
            extensionValuesPatch: { nickname: "Y" },
          },
          "user-1",
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("refuses the owner's direct sheet save while their request is pending", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(false);
      findPendingSheetRequest.mockResolvedValue({ isPending: () => true });

      await expect(
        service.updateEntityAsOwner(
          { id: entity.Id.toString(), extensionValues: { nickname: "X" } },
          "user-1",
        ),
      ).rejects.toThrow(/locked/);
    });

    it("rejects a non-owner", async () => {
      vi.mocked(repository.findById).mockResolvedValue(makeOwnedPc());

      await expect(
        service.updateEntityAsOwner(
          { id: "entity-1", description: "hijack" },
          "user-2",
        ),
      ).rejects.toThrow(ForbiddenError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("rejects an entity that is not a Player Character", async () => {
      vi.mocked(repository.findById).mockResolvedValue(
        makeOwnedPc({ isPlayerCharacter: false, ownerUserId: null }),
      );

      await expect(
        service.updateEntityAsOwner(
          { id: "entity-1", description: "nope" },
          "user-1",
        ),
      ).rejects.toThrow(ForbiddenError);
    });

    it("rejects a sheet write while the campaign requires approval", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(true);

      await expect(
        service.updateEntityAsOwner(
          { id: entity.Id.toString(), extensionValues: { nickname: "X" } },
          "user-1",
        ),
      ).rejects.toThrow(/sheet change request/);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("still applies a description-only edit while approval is required", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(true);

      const updated = await service.updateEntityAsOwner(
        { id: entity.Id.toString(), description: "Prose only" },
        "user-1",
      );

      expect(updated.Description).toBe("Prose only");
      expect(repository.update).toHaveBeenCalled();
      // The campaign is only consulted for sheet writes.
      expect(campaignRepository.findById).not.toHaveBeenCalled();
    });

    it("validates the sheet against the plugin schema", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(false);

      await expect(
        service.updateEntityAsOwner(
          {
            id: entity.Id.toString(),
            extensionValues: { nickname: 42 },
          },
          "user-1",
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("rejects a sheet write once the campaign no longer declares the entity's plugin system", async () => {
      const entity = makeOwnedPc();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({
          name: "Table",
          requireSheetApproval: false,
          systemId: null,
        }),
      );

      await expect(
        service.updateEntityAsOwner(
          { id: entity.Id.toString(), extensionValues: { nickname: "X" } },
          "user-1",
        ),
      ).rejects.toThrow(
        "belongs to a different campaign system and isn't available here",
      );
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("enforces createOnly immutability against stored values", async () => {
      const entity = Entity.create({
        campaignId: "campaign-1",
        type: "TestExtended",
        category: EntityCategory.CHARACTER,
        name: "Alice's PC",
        visibility: EntityVisibility.PUBLIC,
        isPlayerCharacter: true,
        ownerUserId: "user-1",
        extensionValues: { sealed: true },
      });
      vi.mocked(repository.findById).mockResolvedValue(entity);
      mockCampaign(false);

      await expect(
        service.updateEntityAsOwner(
          { id: entity.Id.toString(), extensionValues: { sealed: false } },
          "user-1",
        ),
      ).rejects.toThrow(ValidationError);
    });

    it("throws NotFoundError for an unknown entity", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.updateEntityAsOwner({ id: "missing" }, "user-1"),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("category change vs existing map links", () => {
    function serviceWithLinks(markers: unknown[], territories: unknown[]) {
      return new EntityService(
        repository,
        noteLinkRepository,
        campaignMemberRepository,
        pluginRegistry,
        relationshipRepository,
        tagRepository,
        eventRepository,
        campaignRepository,
        { findPendingByEntity: findPendingSheetRequest },
        {
          markers: { findByEntity: vi.fn().mockResolvedValue(markers) },
          territories: { findByEntity: vi.fn().mockResolvedValue(territories) },
        } as never,
      );
    }

    function location() {
      return Entity.create({
        ...createDto,
        type: "town",
        category: EntityCategory.LOCATION,
      });
    }

    it("refuses moving a marker-linked LOCATION to another category", async () => {
      const entity = location();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      const linked = serviceWithLinks([{}], []);

      await expect(
        linked.updateEntity({
          id: entity.Id.toString(),
          category: EntityCategory.CHARACTER,
        }),
      ).rejects.toThrow(/linked to map markers or territories/);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("allows LOCATION -> ORGANIZATION when only territories are linked", async () => {
      const entity = location();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      const linked = serviceWithLinks([], [{}]);

      await linked.updateEntity({
        id: entity.Id.toString(),
        category: EntityCategory.ORGANIZATION,
      });

      expect(entity.Category).toBe(EntityCategory.ORGANIZATION);
    });

    it("refuses LOCATION -> ORGANIZATION when a marker is linked", async () => {
      const entity = location();
      vi.mocked(repository.findById).mockResolvedValue(entity);
      const linked = serviceWithLinks([{}], []);

      await expect(
        linked.updateEntity({
          id: entity.Id.toString(),
          category: EntityCategory.ORGANIZATION,
        }),
      ).rejects.toThrow(ValidationError);
    });
  });
});
