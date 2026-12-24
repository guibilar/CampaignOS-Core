import { describe, expect, it } from "vitest";
import { Entity } from "./Entity";
import { EntityCategory } from "./EntityCategory";
import { EntityId } from "./EntityId";
import { EntityVisibility } from "./EntityVisibility";

const validProps = {
  campaignId: "campaign-1",
  type: "npc",
  category: EntityCategory.CHARACTER,
  name: "Goblin",
  description: "A sneaky goblin",
  icon: "goblin.png",
  visibility: EntityVisibility.PUBLIC,
};

// A stored row, as the repository hands it back — every column present.
const rehydrateProps = {
  id: EntityId.create(),
  campaignId: validProps.campaignId,
  type: validProps.type,
  category: validProps.category,
  name: validProps.name,
  description: null,
  icon: null,
  image: null as string | null,
  color: null,
  visibility: EntityVisibility.PUBLIC,
  isPlayerCharacter: false,
  hiddenFromGraph: false,
  ownerUserId: null,
  extensionValues: {},
  sheetPublic: false,
  createdAt: new Date("2024-01-01T00:00:00Z"),
  updatedAt: new Date("2024-02-01T00:00:00Z"),
  deletedAt: null,
};

describe("Entity", () => {
  it("creates an entity with defaults", () => {
    const entity = Entity.create(validProps);

    expect(entity.CampaignId).toBe(validProps.campaignId);
    expect(entity.Type).toBe(validProps.type);
    expect(entity.Category).toBe(EntityCategory.CHARACTER);
    expect(entity.Name).toBe(validProps.name);
    expect(entity.Description).toBe(validProps.description);
    expect(entity.Icon).toBe(validProps.icon);
    expect(entity.Visibility).toBe(EntityVisibility.PUBLIC);
    expect(entity.DeletedAt).toBeNull();
    expect(entity.isDeleted()).toBe(false);
  });

  it("defaults description and icon to null when omitted", () => {
    const entity = Entity.create({
      campaignId: "campaign-1",
      type: "npc",
      category: EntityCategory.CHARACTER,
      name: "Goblin",
      visibility: EntityVisibility.PRIVATE,
    });

    expect(entity.Description).toBeNull();
    expect(entity.Icon).toBeNull();
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = EntityId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const entity = Entity.rehydrate({
      id,
      campaignId: validProps.campaignId,
      type: validProps.type,
      category: validProps.category,
      name: validProps.name,
      description: null,
      icon: null,
      image: null,
      color: null,
      visibility: EntityVisibility.STORYTELLER,
      isPlayerCharacter: false,
      hiddenFromGraph: false,
      ownerUserId: null,
      extensionValues: {},
      sheetPublic: false,
      createdAt,
      updatedAt,
      deletedAt: null,
    });

    expect(entity.Id.equals(id)).toBe(true);
    expect(entity.CreatedAt).toBe(createdAt);
    expect(entity.UpdatedAt).toBe(updatedAt);
  });

  it.each(["", "   ", "\u200B", "\u2060\u3164"])(
    "rejects an empty name %j",
    (name) => {
      expect(() => Entity.create({ ...validProps, name })).toThrow(
        "Entity name cannot be empty.",
      );
    },
  );

  it("stores the name with invisible characters stripped and NFC applied", () => {
    const entity = Entity.create({ ...validProps, name: " Jose\u0301\u200B " });

    expect(entity.Name).toBe("Jos\u00E9");
  });

  it("rejects a name longer than 255 characters", () => {
    expect(() =>
      Entity.create({ ...validProps, name: "a".repeat(256) }),
    ).toThrow("Entity name cannot exceed 255 characters.");
  });

  it("rejects a description longer than 1000 characters", () => {
    expect(() =>
      Entity.create({ ...validProps, description: "a".repeat(1001) }),
    ).toThrow("Entity description cannot exceed 1000 characters.");
  });

  it.each(["", "   "])("rejects an empty type %j", (type) => {
    expect(() => Entity.create({ ...validProps, type })).toThrow(
      "Entity type is required.",
    );
  });

  it("rejects a type longer than 100 characters", () => {
    expect(() =>
      Entity.create({ ...validProps, type: "a".repeat(101) }),
    ).toThrow("Entity type is too long.");
  });

  it("rejects an invalid category", () => {
    expect(() =>
      Entity.create({ ...validProps, category: "PLANET" as EntityCategory }),
    ).toThrow("Entity category is invalid.");
  });

  it("trims the name and type on create, as rename and changeType do", () => {
    const entity = Entity.create({
      ...validProps,
      name: " Bob ",
      type: " npc ",
    });

    expect(entity.Name).toBe("Bob");
    expect(entity.Type).toBe("npc");
  });

  it("trims the name on rename", () => {
    const entity = Entity.create(validProps);

    entity.rename("  New Name  ");

    expect(entity.Name).toBe("New Name");
  });

  it("changes description, icon and visibility", () => {
    const entity = Entity.create(validProps);

    entity.changeDescription("New description");
    entity.changeIcon("new-icon.png");
    entity.changeVisibility(EntityVisibility.PRIVATE);

    expect(entity.Description).toBe("New description");
    expect(entity.Icon).toBe("new-icon.png");
    expect(entity.Visibility).toBe(EntityVisibility.PRIVATE);
  });

  it("changes category", () => {
    const entity = Entity.create(validProps);

    entity.changeCategory(EntityCategory.LOCATION);

    expect(entity.Category).toBe(EntityCategory.LOCATION);
  });

  describe("sheetPublic across the CHARACTER boundary", () => {
    it("resets it when an item becomes a character", () => {
      const entity = Entity.create({
        ...validProps,
        category: EntityCategory.ITEM,
        sheetPublic: true,
      });

      entity.changeCategory(EntityCategory.CHARACTER);

      expect(entity.SheetPublic).toBe(false);
    });

    it("resets a latent flag when a character becomes an item", () => {
      const entity = Entity.create({
        ...validProps,
        category: EntityCategory.CHARACTER,
        isPlayerCharacter: false,
        sheetPublic: true,
      });

      entity.changeCategory(EntityCategory.ITEM);

      expect(entity.SheetPublic).toBe(false);
    });

    it("keeps it between two non-CHARACTER categories", () => {
      const entity = Entity.create({
        ...validProps,
        category: EntityCategory.ITEM,
        sheetPublic: true,
      });

      entity.changeCategory(EntityCategory.OTHER);
      expect(entity.SheetPublic).toBe(true);
      entity.changeCategory(EntityCategory.LOCATION);
      expect(entity.SheetPublic).toBe(true);
    });
  });

  it("rejects changing to an invalid category", () => {
    const entity = Entity.create(validProps);

    expect(() => entity.changeCategory("PLANET" as EntityCategory)).toThrow(
      "Entity category is invalid.",
    );
  });

  it("changes type, trimming it", () => {
    const entity = Entity.create(validProps);

    entity.changeType("  Wayfarer  ");

    expect(entity.Type).toBe("Wayfarer");
  });

  it("rejects an empty or overlong type", () => {
    const entity = Entity.create(validProps);

    expect(() => entity.changeType("   ")).toThrow("Entity type is required.");
    expect(() => entity.changeType("x".repeat(101))).toThrow(
      "Entity type is too long.",
    );
    expect(entity.Type).toBe("npc");
  });

  // Reconciling extensionValues against the new type's field schema needs
  // the plugin registry, so it belongs to EntityService, not here — the
  // aggregate deliberately leaves the values alone.
  it("leaves extension values untouched on a type change", () => {
    const entity = Entity.create({
      ...validProps,
      extensionValues: { nickname: "Sneak" },
    });

    entity.changeType("Wayfarer");

    expect(entity.ExtensionValues).toEqual({ nickname: "Sneak" });
  });

  it("defaults isPlayerCharacter to false", () => {
    const entity = Entity.create(validProps);

    expect(entity.IsPlayerCharacter).toBe(false);
  });

  it("creates a Player Character on a CHARACTER-category entity", () => {
    const entity = Entity.create({ ...validProps, isPlayerCharacter: true });

    expect(entity.IsPlayerCharacter).toBe(true);
  });

  it("rejects creating a Player Character on a non-CHARACTER entity", () => {
    expect(() =>
      Entity.create({
        ...validProps,
        category: EntityCategory.LOCATION,
        isPlayerCharacter: true,
      }),
    ).toThrow(
      "Only a CHARACTER-category entity can be marked as a Player Character.",
    );
  });

  it("changes isPlayerCharacter on a CHARACTER-category entity", () => {
    const entity = Entity.create(validProps);

    entity.changeIsPlayerCharacter(true);
    expect(entity.IsPlayerCharacter).toBe(true);

    entity.changeIsPlayerCharacter(false);
    expect(entity.IsPlayerCharacter).toBe(false);
  });

  it("rejects flagging a non-CHARACTER entity as a Player Character", () => {
    const entity = Entity.create({
      ...validProps,
      category: EntityCategory.ITEM,
    });

    expect(() => entity.changeIsPlayerCharacter(true)).toThrow(
      "Only a CHARACTER-category entity can be marked as a Player Character.",
    );
  });

  it("rejects changing category away from CHARACTER while flagged as a Player Character", () => {
    const entity = Entity.create({ ...validProps, isPlayerCharacter: true });

    expect(() => entity.changeCategory(EntityCategory.LOCATION)).toThrow(
      "Only a CHARACTER-category entity can be marked as a Player Character.",
    );
  });

  it("defaults ownerUserId to null", () => {
    const entity = Entity.create(validProps);

    expect(entity.OwnerUserId).toBeNull();
  });

  it("defaults sheetPublic to false", () => {
    const entity = Entity.create(validProps);

    expect(entity.SheetPublic).toBe(false);
  });

  it("toggles sheetPublic on any category, including CHARACTER", () => {
    // Allowed-but-ignored on CHARACTER (canViewEntitySheet never reads it
    // there) — same stance as color on a non-map-linkable category.
    const entity = Entity.create(validProps);

    entity.changeSheetPublic(true);
    expect(entity.SheetPublic).toBe(true);

    entity.changeSheetPublic(false);
    expect(entity.SheetPublic).toBe(false);
  });

  it("links and unlinks an owner on a Player Character", () => {
    const entity = Entity.create({ ...validProps, isPlayerCharacter: true });

    entity.linkOwner("user-1");
    expect(entity.OwnerUserId).toBe("user-1");

    entity.linkOwner(null);
    expect(entity.OwnerUserId).toBeNull();
  });

  it("rejects linking an owner to a non-Player-Character entity", () => {
    const entity = Entity.create(validProps);

    expect(() => entity.linkOwner("user-1")).toThrow(
      "Only a Player Character can have an owning campaign member.",
    );
  });

  it("clears the owner when isPlayerCharacter is turned off", () => {
    const entity = Entity.create({ ...validProps, isPlayerCharacter: true });
    entity.linkOwner("user-1");

    entity.changeIsPlayerCharacter(false);

    expect(entity.OwnerUserId).toBeNull();
  });

  it("creates a Player Character with an owner set", () => {
    const entity = Entity.create({
      ...validProps,
      isPlayerCharacter: true,
      ownerUserId: "user-1",
    });

    expect(entity.OwnerUserId).toBe("user-1");
  });

  it("rejects creating a non-Player-Character entity with an owner set", () => {
    expect(() =>
      Entity.create({ ...validProps, ownerUserId: "user-1" }),
    ).toThrow("Only a Player Character can have an owning campaign member.");
  });

  it("defaults color to null", () => {
    const entity = Entity.create(validProps);

    expect(entity.Color).toBeNull();
  });

  it("creates an entity with a valid color", () => {
    const entity = Entity.create({ ...validProps, color: "#4287f5" });

    expect(entity.Color).toBe("#4287f5");
  });

  it.each(["blue", "#fff", "#4287f5ff", "4287f5"])(
    "rejects an invalid color %j",
    (color) => {
      expect(() => Entity.create({ ...validProps, color })).toThrow(
        "Entity color must be a 6-digit hex code, e.g. #4287f5.",
      );
    },
  );

  it("changes and clears the color", () => {
    const entity = Entity.create({ ...validProps, color: "#4287f5" });

    entity.changeColor("#c2410c");
    expect(entity.Color).toBe("#c2410c");

    entity.changeColor(null);
    expect(entity.Color).toBeNull();
  });

  it("rejects changing to an invalid color", () => {
    const entity = Entity.create(validProps);

    expect(() => entity.changeColor("not-a-color")).toThrow(
      "Entity color must be a 6-digit hex code, e.g. #4287f5.",
    );
  });

  it("accepts a normal image url and clears it", () => {
    const entity = Entity.create(validProps);

    entity.changeImage("/uploads/entity-1/portrait.png");
    expect(entity.Image).toBe("/uploads/entity-1/portrait.png");

    entity.changeImage(null);
    expect(entity.Image).toBeNull();
  });

  it("rejects an image url containing a path-traversal segment", () => {
    const entity = Entity.create(validProps);

    expect(() =>
      entity.changeImage("/uploads/entity-1/../../secret.png"),
    ).toThrow("Entity image URL must not contain '..'.");
  });

  it("rejects an absurdly long image url", () => {
    const entity = Entity.create(validProps);

    expect(() =>
      entity.changeImage(`/uploads/${"a".repeat(2050)}.png`),
    ).toThrow("Entity image URL is too long.");
  });

  // An entity image is rendered in an <img> for every member of the campaign,
  // so an off-site URL here is a beacon: whoever set it learns the IP, UA and
  // viewing time of everyone who opens the explorer or the graph. Only the
  // uploads path the product itself mints is accepted — same rule, and same
  // reasoning, as User.normalizeAvatarUrl.
  it.each([
    "https://attacker.tld/px.gif?c=campaign-1",
    "http://attacker.tld/px.gif",
    "//attacker.tld/px.gif",
    "javascript:alert(1)",
    "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
    "uploads/entity-1/portrait.png",
    "/other/entity-1/portrait.png",
    "/uploads/entity-1/portrait.png?x=1",
  ])("rejects an image url that is not an uploads path (%j)", (image) => {
    const entity = Entity.create(validProps);

    expect(() => entity.changeImage(image)).toThrow(
      "Entity image must be an uploaded image path.",
    );
  });

  // createEntity accepts `image` directly (it's part of CreateEntityInput), so
  // before the constructor validated it this whole guard could be skipped by
  // simply never calling changeImage.
  it("validates the image on create, not only on changeImage", () => {
    expect(() =>
      Entity.create({
        ...validProps,
        image: "https://attacker.tld/px.gif?c=campaign-1",
      }),
    ).toThrow("Entity image must be an uploaded image path.");
  });

  it("accepts an uploads path on create", () => {
    const entity = Entity.create({
      ...validProps,
      image: "/uploads/entity-1/portrait.png",
    });

    expect(entity.Image).toBe("/uploads/entity-1/portrait.png");
  });

  // Rows predating the guard, and rows the scenario cloner writes straight
  // through Prisma (planFileCopy carries a URL it cannot copy through
  // verbatim), provably hold values this rule refuses. Throwing on the READ
  // path would take the entity — and every campaign view that lists it —
  // offline to protect against a URL that is simply dropped instead.
  it("drops, rather than rejects, a stored image the write path would refuse", () => {
    const entity = Entity.rehydrate({
      ...rehydrateProps,
      image: "https://attacker.tld/px.gif?c=campaign-1",
    });

    expect(entity.Image).toBeNull();
  });

  it("keeps a valid stored image on rehydrate", () => {
    const entity = Entity.rehydrate({
      ...rehydrateProps,
      image: "/uploads/entity-1/portrait.png",
    });

    expect(entity.Image).toBe("/uploads/entity-1/portrait.png");
  });

  it("still allows a filename that merely contains two dots", () => {
    const entity = Entity.create(validProps);

    entity.changeImage("/uploads/entity-1/my..portrait.png");
    expect(entity.Image).toBe("/uploads/entity-1/my..portrait.png");
  });

  it("defaults hiddenFromGraph to false for a CHARACTER entity", () => {
    const entity = Entity.create(validProps);

    expect(entity.HiddenFromGraph).toBe(false);
  });

  it("defaults hiddenFromGraph to true for a non-CHARACTER entity", () => {
    const entity = Entity.create({
      ...validProps,
      category: EntityCategory.ITEM,
    });

    expect(entity.HiddenFromGraph).toBe(true);
  });

  it("honours an explicit hiddenFromGraph on create", () => {
    const entity = Entity.create({
      ...validProps,
      category: EntityCategory.ITEM,
      hiddenFromGraph: false,
    });

    expect(entity.HiddenFromGraph).toBe(false);
  });

  it("rejects creating a hidden CHARACTER entity", () => {
    expect(() =>
      Entity.create({ ...validProps, hiddenFromGraph: true }),
    ).toThrow("Character entities always appear in the relationship graph.");
  });

  it("changes hiddenFromGraph on a non-CHARACTER entity", () => {
    const entity = Entity.create({
      ...validProps,
      category: EntityCategory.ITEM,
    });

    entity.changeHiddenFromGraph(false);
    expect(entity.HiddenFromGraph).toBe(false);

    entity.changeHiddenFromGraph(true);
    expect(entity.HiddenFromGraph).toBe(true);
  });

  it("rejects hiding a CHARACTER entity from the graph", () => {
    const entity = Entity.create(validProps);

    expect(() => entity.changeHiddenFromGraph(true)).toThrow(
      "Character entities always appear in the relationship graph.",
    );
  });

  it("un-hides an entity when its category changes to CHARACTER", () => {
    const entity = Entity.create({
      ...validProps,
      category: EntityCategory.ITEM,
    });
    expect(entity.HiddenFromGraph).toBe(true);

    entity.changeCategory(EntityCategory.CHARACTER);

    expect(entity.HiddenFromGraph).toBe(false);
  });

  it("soft-deletes and restores", () => {
    const entity = Entity.create(validProps);

    entity.delete();
    expect(entity.isDeleted()).toBe(true);
    expect(entity.DeletedAt).toBeInstanceOf(Date);

    entity.restore();
    expect(entity.isDeleted()).toBe(false);
    expect(entity.DeletedAt).toBeNull();
  });

  it("deleting twice keeps the original deletedAt", () => {
    const entity = Entity.create(validProps);

    entity.delete();
    const firstDeletedAt = entity.DeletedAt;
    entity.delete();

    expect(entity.DeletedAt).toBe(firstDeletedAt);
  });

  it("defaults extensionValues to an empty object", () => {
    const entity = Entity.create(validProps);

    expect(entity.ExtensionValues).toEqual({});
  });

  it("creates an entity with valid extensionValues", () => {
    const entity = Entity.create({
      ...validProps,
      extensionValues: { str: 65, occupation: "Librarian", isUndead: false },
    });

    expect(entity.ExtensionValues).toEqual({
      str: 65,
      occupation: "Librarian",
      isUndead: false,
    });
  });

  it("rejects a non-plain-object extensionValues", () => {
    expect(() =>
      Entity.create({
        ...validProps,
        extensionValues: ["not", "an", "object"] as never,
      }),
    ).toThrow("Entity extensionValues must be a plain object.");
  });

  it("rejects a nested object value in extensionValues", () => {
    expect(() =>
      Entity.create({
        ...validProps,
        extensionValues: { nested: { foo: "bar" } } as never,
      }),
    ).toThrow(
      "Entity extensionValues.nested must be a string, number, boolean, or null.",
    );
  });

  it("rejects a non-scalar value in extensionValues", () => {
    expect(() =>
      Entity.create({
        ...validProps,
        extensionValues: { list: [1, 2, 3] } as never,
      }),
    ).toThrow(
      "Entity extensionValues.list must be a string, number, boolean, or null.",
    );
  });

  it("rehydrates with a populated extensionValues", () => {
    const entity = Entity.rehydrate({
      id: EntityId.create(),
      campaignId: validProps.campaignId,
      type: "Wayfarer",
      category: EntityCategory.CHARACTER,
      name: validProps.name,
      description: null,
      icon: null,
      image: null,
      color: null,
      visibility: EntityVisibility.PUBLIC,
      isPlayerCharacter: false,
      hiddenFromGraph: false,
      ownerUserId: null,
      extensionValues: { str: 65 },
      sheetPublic: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });

    expect(entity.ExtensionValues).toEqual({ str: 65 });
  });

  it("replaces extensionValues wholesale and bumps updatedAt", () => {
    const entity = Entity.create({
      ...validProps,
      extensionValues: { str: 65, con: 60 },
    });
    const originalUpdatedAt = entity.UpdatedAt;

    entity.setExtensionValues({ occupation: "Librarian" });

    expect(entity.ExtensionValues).toEqual({ occupation: "Librarian" });
    expect(entity.UpdatedAt.getTime()).toBeGreaterThanOrEqual(
      originalUpdatedAt.getTime(),
    );
  });

  it("rejects setExtensionValues with an invalid value", () => {
    const entity = Entity.create(validProps);

    expect(() =>
      entity.setExtensionValues({ nested: { foo: "bar" } } as never),
    ).toThrow(
      "Entity extensionValues.nested must be a string, number, boolean, or null.",
    );
  });
});
