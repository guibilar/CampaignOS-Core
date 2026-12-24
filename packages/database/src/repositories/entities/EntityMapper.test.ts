import { describe, expect, it } from "vitest";
import { Entity, EntityCategory, EntityVisibility } from "@campaignos/domain";
import type { Entity as PrismaEntity } from "../../generated/prisma/client";
import { EntityMapper } from "./EntityMapper";

describe("EntityMapper", () => {
  it("maps a persistence record to a domain entity", () => {
    const record: PrismaEntity = {
      id: "11111111-1111-1111-1111-111111111111",
      campaignId: "22222222-2222-2222-2222-222222222222",
      type: "npc",
      category: "CHARACTER",
      name: "Goblin",
      description: "A sneaky goblin",
      icon: "goblin.png",
      image: "/uploads/entity-1/goblin.jpg",
      color: "#4287f5",
      extensionValues: { str: 65, occupation: "Librarian" },
      sheetPublic: true,
      visibility: "PRIVATE",
      isPlayerCharacter: true,
      hiddenFromGraph: false,
      ownerUserId: "33333333-3333-3333-3333-333333333333",
      createdAt: new Date("2024-01-01T00:00:00Z"),
      updatedAt: new Date("2024-02-01T00:00:00Z"),
      deletedAt: null,
    };

    const entity = EntityMapper.toDomain(record);

    expect(entity.Id.toString()).toBe(record.id);
    expect(entity.CampaignId).toBe(record.campaignId);
    expect(entity.Type).toBe(record.type);
    expect(entity.Category).toBe(EntityCategory.CHARACTER);
    expect(entity.Name).toBe(record.name);
    expect(entity.Description).toBe(record.description);
    expect(entity.Icon).toBe(record.icon);
    expect(entity.Image).toBe(record.image);
    expect(entity.Color).toBe(record.color);
    expect(entity.ExtensionValues).toEqual(record.extensionValues);
    expect(entity.SheetPublic).toBe(true);
    expect(entity.Visibility).toBe(EntityVisibility.PRIVATE);
    expect(entity.IsPlayerCharacter).toBe(true);
    expect(entity.HiddenFromGraph).toBe(false);
    expect(entity.OwnerUserId).toBe(record.ownerUserId);
    expect(entity.CreatedAt).toEqual(record.createdAt);
    expect(entity.UpdatedAt).toEqual(record.updatedAt);
    expect(entity.DeletedAt).toBeNull();
  });

  it("maps a domain entity to a persistence shape", () => {
    const entity = Entity.create({
      campaignId: "22222222-2222-2222-2222-222222222222",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      description: "A sneaky goblin",
      icon: "goblin.png",
      image: "/uploads/entity-1/goblin.jpg",
      visibility: EntityVisibility.PUBLIC,
      extensionValues: { str: 65 },
    });

    const record = EntityMapper.toPersistence(entity);

    expect(record).toEqual({
      id: entity.Id.toString(),
      campaignId: entity.CampaignId,
      type: entity.Type,
      category: entity.Category,
      name: entity.Name,
      description: entity.Description,
      icon: entity.Icon,
      image: entity.Image,
      color: entity.Color,
      extensionValues: entity.ExtensionValues,
      sheetPublic: entity.SheetPublic,
      visibility: entity.Visibility,
      isPlayerCharacter: entity.IsPlayerCharacter,
      hiddenFromGraph: entity.HiddenFromGraph,
      ownerUserId: entity.OwnerUserId,
      createdAt: entity.CreatedAt,
      updatedAt: entity.UpdatedAt,
      deletedAt: entity.DeletedAt,
    });
  });
});
