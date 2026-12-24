import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Entity,
  EntityCategory,
  EntityRepository,
  EntityVisibility,
  NotFoundError,
  Relationship,
  RelationshipEndpoint,
  RelationshipRepository,
  ValidationError,
} from "@campaignos/domain";
import { RelationshipService } from "./RelationshipService";

function makeRepository(): RelationshipRepository {
  return {
    findById: vi.fn(),
    findVisiblePage: vi.fn(),
    existsByEdge: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    softDelete: vi.fn().mockResolvedValue(true),
  };
}

function makeEntityRepository(): EntityRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    existsByName: vi.fn(),
    findByName: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
}

const createDto = {
  campaignId: "campaign-1",
  sourceEntityId: "entity-1",
  targetEntityId: "entity-2",
  type: "ALLY",
};

const sourceEntity = Entity.create({
  campaignId: "campaign-1",
  type: "npc",
  category: EntityCategory.CHARACTER,
  name: "Source",
  visibility: EntityVisibility.PUBLIC,
});
const targetEntity = Entity.create({
  campaignId: "campaign-1",
  type: "npc",
  category: EntityCategory.CHARACTER,
  name: "Target",
  visibility: EntityVisibility.PUBLIC,
});
// A third entity in the same campaign, for the repoint cases below.
const repointTargetEntity = Entity.create({
  campaignId: "campaign-1",
  type: "npc",
  category: EntityCategory.CHARACTER,
  name: "Repoint Target",
  visibility: EntityVisibility.PUBLIC,
});

describe("RelationshipService", () => {
  let repository: RelationshipRepository;
  let entityRepository: EntityRepository;
  let service: RelationshipService;

  beforeEach(() => {
    repository = makeRepository();
    entityRepository = makeEntityRepository();
    vi.mocked(entityRepository.findById).mockImplementation(async (id) => {
      if (id.toString() === "entity-1") return sourceEntity;
      if (id.toString() === "entity-2") return targetEntity;
      if (id.toString() === "entity-3") return repointTargetEntity;
      return null;
    });
    service = new RelationshipService(repository, entityRepository);
  });

  describe("createRelationship", () => {
    it("creates the relationship when no duplicate edge exists", async () => {
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      const relationship = await service.createRelationship(createDto);

      expect(relationship.Type).toBe("ALLY");
      expect(repository.create).toHaveBeenCalledWith(relationship);
    });

    it("rejects a duplicate edge in the campaign", async () => {
      vi.mocked(repository.existsByEdge).mockResolvedValue(true);

      await expect(service.createRelationship(createDto)).rejects.toThrow(
        ValidationError,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects when the source entity belongs to a different campaign", async () => {
      vi.mocked(entityRepository.findById).mockImplementation(async (id) => {
        if (id.toString() === "entity-1")
          return Entity.create({
            campaignId: "other-campaign",
            type: "npc",
            category: EntityCategory.CHARACTER,
            name: "Source",
            visibility: EntityVisibility.PUBLIC,
          });
        if (id.toString() === "entity-2") return targetEntity;
        return null;
      });

      await expect(service.createRelationship(createDto)).rejects.toThrow(
        ValidationError,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("creates with a concealed endpoint", async () => {
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      const relationship = await service.createRelationship({
        ...createDto,
        concealedEndpoint: RelationshipEndpoint.TARGET,
      });

      expect(relationship.ConcealedEndpoint).toBe(RelationshipEndpoint.TARGET);
    });
  });

  describe("updateRelationship", () => {
    it("throws NotFoundError when the relationship does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(
        service.updateRelationship({ id: "missing" }),
      ).rejects.toThrow(NotFoundError);
    });

    it("changes type and description", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        type: "ENEMY",
        description: "Falling out",
      });

      expect(updated.Type).toBe("ENEMY");
      expect(updated.Description).toBe("Falling out");
      expect(repository.update).toHaveBeenCalledWith(relationship);
    });

    it("conceals an endpoint", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        concealedEndpoint: RelationshipEndpoint.SOURCE,
      });

      expect(updated.ConcealedEndpoint).toBe(RelationshipEndpoint.SOURCE);
    });

    it("reveals a previously concealed endpoint by sending null", async () => {
      const relationship = Relationship.create({
        ...createDto,
        concealedEndpoint: RelationshipEndpoint.SOURCE,
      });
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        concealedEndpoint: null,
      });

      expect(updated.ConcealedEndpoint).toBeNull();
    });

    it("leaves concealedEndpoint unchanged when omitted", async () => {
      const relationship = Relationship.create({
        ...createDto,
        concealedEndpoint: RelationshipEndpoint.TARGET,
      });
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        type: "ENEMY",
      });

      expect(updated.ConcealedEndpoint).toBe(RelationshipEndpoint.TARGET);
    });

    it("repoints an endpoint onto another entity in the campaign", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        targetEntityId: "entity-3",
      });

      expect(updated.SourceEntityId).toBe("entity-1");
      expect(updated.TargetEntityId).toBe("entity-3");
      expect(repository.update).toHaveBeenCalledWith(relationship);
    });

    it("keeps everything the repoint wasn't about", async () => {
      const relationship = Relationship.create({
        ...createDto,
        description: "Mutual protection pact",
        concealedEndpoint: RelationshipEndpoint.TARGET,
      });
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        targetEntityId: "entity-3",
      });

      expect(updated.Type).toBe("ALLY");
      expect(updated.Description).toBe("Mutual protection pact");
      expect(updated.ConcealedEndpoint).toBe(RelationshipEndpoint.TARGET);
    });

    it("rejects a repoint onto an entity in a different campaign", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(entityRepository.findById).mockImplementation(async (id) => {
        if (id.toString() === "entity-1") return sourceEntity;
        if (id.toString() === "entity-2") return targetEntity;
        if (id.toString() === "entity-3")
          return Entity.create({
            campaignId: "other-campaign",
            type: "npc",
            category: EntityCategory.CHARACTER,
            name: "Elsewhere",
            visibility: EntityVisibility.PUBLIC,
          });
        return null;
      });

      await expect(
        service.updateRelationship({
          id: relationship.Id.toString(),
          targetEntityId: "entity-3",
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("rejects a repoint onto an entity that does not exist", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      await expect(
        service.updateRelationship({
          id: relationship.Id.toString(),
          targetEntityId: "entity-9",
        }),
      ).rejects.toThrow(NotFoundError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("rejects a repoint that would point the relationship at itself", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      await expect(
        service.updateRelationship({
          id: relationship.Id.toString(),
          targetEntityId: "entity-1",
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("rejects a repoint onto a slot another relationship already holds", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(true);

      await expect(
        service.updateRelationship({
          id: relationship.Id.toString(),
          targetEntityId: "entity-3",
        }),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });

    // The relationship must not count as its own duplicate, or resaving an
    // untouched edge would fail against the row it already occupies.
    it("excludes the relationship being edited from the duplicate check", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      await service.updateRelationship({
        id: relationship.Id.toString(),
        type: "ENEMY",
      });

      expect(repository.existsByEdge).toHaveBeenCalledWith(
        "campaign-1",
        "entity-1",
        "entity-2",
        "ENEMY",
        relationship.Id,
      );
    });

    it("checks the type against the endpoints it is landing on, not the old ones", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      await service.updateRelationship({
        id: relationship.Id.toString(),
        targetEntityId: "entity-3",
        type: "ENEMY",
      });

      expect(repository.existsByEdge).toHaveBeenCalledWith(
        "campaign-1",
        "entity-1",
        "entity-3",
        "ENEMY",
        relationship.Id,
      );
    });

    it("does not look for duplicates when neither endpoint nor type moved", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      await service.updateRelationship({
        id: relationship.Id.toString(),
        description: "Falling out",
      });

      expect(repository.existsByEdge).not.toHaveBeenCalled();
    });

    it("swaps the two endpoints in one call", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        sourceEntityId: "entity-2",
        targetEntityId: "entity-1",
      });

      expect(updated.SourceEntityId).toBe("entity-2");
      expect(updated.TargetEntityId).toBe("entity-1");
    });

    it("moves the concealment with the hidden entity on a swap that sends none", async () => {
      const relationship = Relationship.create({
        ...createDto,
        concealedEndpoint: RelationshipEndpoint.SOURCE,
      });
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        sourceEntityId: "entity-2",
        targetEntityId: "entity-1",
      });

      // entity-1 was the concealed source and is now the target — players
      // must still see it blanked, and entity-2 must not become hidden.
      expect(updated.ConcealedEndpoint).toBe(RelationshipEndpoint.TARGET);
    });

    it("applies a sent concealment to the new positions rather than following the entity", async () => {
      const relationship = Relationship.create({
        ...createDto,
        concealedEndpoint: RelationshipEndpoint.SOURCE,
      });
      vi.mocked(repository.findById).mockResolvedValue(relationship);
      vi.mocked(repository.existsByEdge).mockResolvedValue(false);

      // The ends are reversed and the form says "hide the source" — which is
      // now entity-2. The entity-following move inside repoint() would land
      // on TARGET (entity-1); the explicit value has to win.
      const updated = await service.updateRelationship({
        id: relationship.Id.toString(),
        sourceEntityId: "entity-2",
        targetEntityId: "entity-1",
        concealedEndpoint: RelationshipEndpoint.SOURCE,
      });

      expect(updated.SourceEntityId).toBe("entity-2");
      expect(updated.ConcealedEndpoint).toBe(RelationshipEndpoint.SOURCE);
    });

    it.each([
      "type",
      "sourceEntityId",
      "targetEntityId",
      "visibility",
      "recipientIds",
    ])("refuses an explicit null %s as a ValidationError", async (field) => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      await expect(
        service.updateRelationship({
          id: relationship.Id.toString(),
          [field]: null,
        } as never),
      ).rejects.toThrow(ValidationError);
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe("deleteRelationship", () => {
    it("throws NotFoundError when the relationship does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.deleteRelationship("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("soft-deletes and persists the relationship", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      await service.deleteRelationship(relationship.Id.toString());

      expect(relationship.isDeleted()).toBe(true);
      // Through the delete path, which writes deletedAt and nothing else.
      expect(repository.softDelete).toHaveBeenCalledWith(relationship);
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe("getRelationship", () => {
    it("throws NotFoundError when the relationship does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.getRelationship("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("returns the relationship when found", async () => {
      const relationship = Relationship.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(relationship);

      await expect(
        service.getRelationship(relationship.Id.toString()),
      ).resolves.toBe(relationship);
    });
  });

  describe("listVisibleRelationships", () => {
    const viewer = { userId: "user-1", role: "PLAYER" as const };

    it("asks the repository for a visibility-filtered page", async () => {
      const relationships = [Relationship.create(createDto)];
      vi.mocked(repository.findVisiblePage).mockResolvedValue(relationships);

      await expect(
        service.listVisibleRelationships("campaign-1", viewer, {
          entityId: "entity-1",
          afterId: "r-1",
          limit: 10,
        }),
      ).resolves.toBe(relationships);
      expect(repository.findVisiblePage).toHaveBeenCalledWith({
        campaignId: "campaign-1",
        viewer,
        entityId: "entity-1",
        afterId: "r-1",
        limit: 10,
      });
    });
  });
});
