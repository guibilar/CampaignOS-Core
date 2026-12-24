import { describe, expect, it, vi } from "vitest";
import {
  Campaign,
  Entity,
  EntityCategory,
  EntityVisibility,
  ValidationError,
  type CampaignMemberRepository,
  type CampaignRepository,
  type EntityRepository,
  type EventRepository,
  type NoteLinkRepository,
  type RelationshipRepository,
  type TagRepository,
} from "@campaignos/domain";
import { createDefaultRegistry } from "@campaignos/plugin-runtime";
import { EntityService } from "./EntityService";

// Against the plugins that actually ship, not a test double: the regression
// this guards is a shipped plugin's type name colliding with what other
// campaigns type for their own entities. Every system resolves its sheet by
// exact Entity.type, so an unprefixed "NPC" declared by one plugin used to be
// refused everywhere else.
const CORE_ONLY = null;
// A campaign of a system that this build does not have.
const OTHER = "other-system";
const LANTERN = "lanternfall";

function serviceFor(systemId: string | null) {
  const repository = {
    findById: vi.fn(),
    existsByName: vi.fn().mockResolvedValue(false),
    create: vi.fn(),
    update: vi.fn(),
  } as unknown as EntityRepository;
  const campaignRepository = {
    findById: vi
      .fn()
      .mockResolvedValue(Campaign.create({ name: "Table", systemId })),
  } as unknown as CampaignRepository;
  const service = new EntityService(
    repository,
    {} as NoteLinkRepository,
    {} as CampaignMemberRepository,
    createDefaultRegistry(),
    {} as RelationshipRepository,
    {} as TagRepository,
    {} as EventRepository,
    campaignRepository,
    { findPendingByEntity: vi.fn().mockResolvedValue(null) },
  );
  return { service, repository };
}

function createInput(type: string, extensionValues?: Record<string, unknown>) {
  return {
    campaignId: "campaign-1",
    type,
    category: EntityCategory.CHARACTER,
    name: "Goblin",
    visibility: EntityVisibility.PUBLIC,
    ...(extensionValues ? { extensionValues } : {}),
  };
}

describe("shipped plugin entity types", () => {
  it.each([
    ["a core-only campaign", CORE_ONLY],
    ["another system's campaign", OTHER],
  ])("lets %s create its own free-form NPC", async (_label, systemId) => {
    const { service, repository } = serviceFor(systemId);

    const entity = await service.createEntity(createInput("NPC"));

    expect(entity.Type).toBe("NPC");
    expect(repository.create).toHaveBeenCalledWith(entity);
  });

  it("lets another system's campaign retype an entity to a free-form NPC", async () => {
    const { service, repository } = serviceFor(OTHER);
    const existing = Entity.create(createInput("Bandit"));
    vi.mocked(repository.findById).mockResolvedValue(existing);

    const updated = await service.updateEntity({
      id: existing.Id.toString(),
      type: "NPC",
    });

    expect(updated.Type).toBe("NPC");
  });

  it("validates a Lanternfall campaign's Lantern NPC against the Lanternfall sheet", async () => {
    const { service } = serviceFor(LANTERN);

    await expect(
      service.createEntity(createInput("Lantern NPC", { might: "strong" })),
    ).rejects.toThrow(ValidationError);

    const entity = await service.createEntity(
      createInput("Lantern NPC", { might: 6 }),
    );
    expect(entity.Type).toBe("Lantern NPC");
  });

  it("keeps the Lanternfall types out of other systems' campaigns", async () => {
    const { service } = serviceFor(OTHER);

    await expect(
      service.createEntity(createInput("Lantern NPC")),
    ).rejects.toThrow(
      "belongs to a different campaign system and isn't available here",
    );
  });
});
